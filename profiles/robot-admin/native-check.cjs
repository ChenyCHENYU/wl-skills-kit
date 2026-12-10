"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { withFileLock } = require("../../lib/process-lock.js");
const { assertProjectOwnership, isNestedProject, resolveKitScope } = require("../../lib/project/target-scope.cjs");
const { projectVerification } = require("./task-guidance.cjs");

const NATIVE_CHECK_PREFIX = "project-native:";
const PROJECT_INPUTS = [
  "AGENTS.md", "package.json", "bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock",
  ".editorconfig", ".gitignore", ".eslintignore", ".prettierignore", ".oxlintrc.json", "index.html",
  "src", "tests", "e2e", "scripts", "tsconfig", "lang", "patches", "public", "vendor", "envs", "tools", "mcp",
];
const PROJECT_CONFIG = /^(?:tsconfig(?:\.[\w-]+)?\.json|[\w.-]+\.config\.[cm]?[jt]s|\.(?:eslintrc|prettierrc)(?:\.(?:[cm]?js|json|yml|yaml))?)$/u;
const RUN_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/u;
const CHECK_ID = /^[a-z][a-z0-9:-]{0,39}$/u;
const LONG_CHECKS = new Set(["test:e2e", "verify"]);
const PREVIEW_BYTES = 32 * 1024;

function nativeInputRoots(root) {
  const entries = fs.readdirSync(root);
  const inputs = new Set(PROJECT_INPUTS);
  return entries.filter(file => (inputs.has(file) || PROJECT_CONFIG.test(file)) && !isNestedProject(root, path.join(root, file))).sort();
}

function nativeEvidenceFresh(record, root) {
  const previous = record.summary?.nativeCheck?.inputRoots;
  return Array.isArray(previous) && sameRootInventory(previous, root);
}

function sameRootInventory(previous, root) {
  try { return JSON.stringify(previous) === JSON.stringify(nativeInputRoots(root)); }
  catch { return false; }
}

function inputTargets(root, roots, taskTargets) {
  return [...new Set([...roots, ...taskTargets].map(target => {
    const file = assertProjectOwnership(root, target);
    return path.relative(root, file).split(path.sep).join("/") || ".";
  }))].filter(target => target !== "." && !roots.some(parent => target.startsWith(parent + "/")));
}

function assertTask(status) {
  const plan = status.records.findLast(record => record.kind === "task-decision");
  if (!plan) throw new Error("未找到该 runId 的任务，请先执行 wl-skills task。");
  if (["mismatch", "invalid"].includes(status.runtime.status)) throw new Error("Kit 声明与实际运行版本不一致，请先对齐版本。");
  if (status.planStale || plan.packageVersion !== status.packageVersion) throw new Error("当前任务依据已变化，请用同一 runId 重新判定。");
  if (status.executionStatus === "running") throw new Error("同一任务已有正在执行的检查，请等待结果后继续。");
  if (!status.ready || !status.decision.action?.checksAllowed) throw new Error("当前任务尚未就绪或未允许检查，请查看任务回执。");
}

function actualCheck(root, check, status) {
  const planned = status.decision?.projectVerification?.checks?.find(item => item.id === check);
  const current = projectVerification(status.decision, root, status.targets || []).checks.find(item => item.id === check);
  if (!planned || !current) throw new Error(`任务清单没有项目检查 ${check}，请从当前计划中选择。`);
  if (current.availability !== "available") throw new Error(`项目未声明可运行的 Bun 脚本 ${check}。`);
  if (planned.availability !== current.availability || JSON.stringify(planned.argv) !== JSON.stringify(current.argv)) {
    throw new Error("项目检查入口已变化，请用同一 runId 重新判定。");
  }
  verifyBrowserScope(root, check);
  return current;
}

function verifyBrowserScope(root, check) {
  if (process.platform !== "darwin" || process.env.CODEX_SANDBOX !== "seatbelt") return;
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const startsBrowser = /\b(?:playwright\s+test|puppeteer|test:e2e|chromium|chrome)\b/iu.test(scripts[check] || "");
  if (check === "test:e2e" || startsBrowser) {
    throw new Error("当前 Codex 沙箱内不可启动浏览器测试，请通过已授权浏览器环境或普通终端执行项目原有测试。");
  }
}

function terminate(child, signal, detached) {
  if (!child.pid) return;
  try {
    if (detached) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch (error) {
    if (error.code !== "ESRCH") child.kill(signal);
  }
}

function processOutcome({ error, timedOut, code, signal, stdoutBytes, stderrBytes }) {
  const base = { exitCode: code, signal, stdoutBytes, stderrBytes };
  if (timedOut) return { ...base, outcome: "timed-out", errorCode: "NATIVE_CHECK_TIMEOUT", message: "项目检查执行超时，未取得有效结果。" };
  if (error) return { ...base, exitCode: null, outcome: "not-started", errorCode: error.code || "NATIVE_CHECK_SPAWN",
    message: "未能启动 Bun，请确认 Bun 已安装且可从当前终端调用。" };
  if (signal || code === null) return { ...base, outcome: "signaled", errorCode: "NATIVE_CHECK_INTERRUPTED",
    message: "项目检查被中断，未取得有效结果。" };
  return { ...base, outcome: "exited", message: code === 0 ? "项目脚本执行通过。" : `项目脚本以非零退出码 ${code} 结束。` };
}

function captureOutput(child, output) {
  const counts = { stdoutBytes: 0, stderrBytes: 0 };
  let remaining = PREVIEW_BYTES;
  for (const stream of ["stdout", "stderr"]) {
    child[stream].on("data", bytes => {
      counts[`${stream}Bytes`] += bytes.length;
      if (!output || remaining === 0) return;
      const preview = bytes.subarray(0, remaining);
      remaining -= preview.length;
      output({ stream, bytes: preview });
    });
  }
  return counts;
}

function runBun(root, [program, ...args], timeoutMs, output) {
  const detached = process.platform !== "win32";
  // Consume output and record its size without storing arbitrary project logs or credentials.
  return new Promise(resolve => {
    const child = spawn(program, args, { cwd: root, detached, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const counts = captureOutput(child, output);
    let timedOut = false, error, killTimer, interrupted;
    const requestStop = signal => {
      terminate(child, signal, detached);
      killTimer ??= setTimeout(() => terminate(child, "SIGKILL", detached), 1000);
    };
    const onInterrupt = () => { interrupted = "SIGINT"; requestStop(interrupted); };
    const onTerminate = () => { interrupted = "SIGTERM"; requestStop(interrupted); };
    process.once("SIGINT", onInterrupt);
    process.once("SIGTERM", onTerminate);
    child.once("error", failure => { error = failure; });
    const timer = setTimeout(() => {
      timedOut = true;
      requestStop("SIGTERM");
    }, timeoutMs);
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      process.off("SIGINT", onInterrupt);
      process.off("SIGTERM", onTerminate);
      resolve(processOutcome({ error, timedOut, code, signal: interrupted || signal, ...counts }));
    });
  });
}

function finishNativeCheck(core, handle, check, detail) {
  const { outcome, exitCode, errorCode, message, inputRootsChanged } = detail;
  const status = outcome === "exited" && !inputRootsChanged ? exitCode === 0 ? "passed" : "failed" : "unverified";
  return core.finishExecution(handle, {
    exitCode: outcome === "exited" ? exitCode : 1, validationStatus: status, errorCode,
    summary: { nativeCheck: detail },
    checks: [{ id: NATIVE_CHECK_PREFIX + check, status, reason: message }],
  });
}

function nativeCheckResult(receipt, detail) {
  const status = receipt.changedDuringCheck || detail.inputRootsChanged ? "stale" : receipt.validationStatus;
  const message = status === "stale" ? "执行期间项目输入已变化，请以当前文件重新检查。"
    : status === "partial" ? "命令已执行，项目输入快照未完整覆盖，本次验收仍待验证。" : detail.message;
  return { ...detail, ok: status === "passed", status, message, runId: receipt.runId,
    receiptId: receipt.eventId, receiptPath: receipt.recordPath };
}

async function runNativeCheck({ projectRoot, runId, check, onStart, output }) {
  if (typeof runId !== "string" || !RUN_ID.test(runId)) throw new Error("需要明确提供有效的 --run-id。");
  if (typeof check !== "string" || !CHECK_ID.test(check)) throw new Error("需要通过 --check 选择一项已列入任务计划的检查。");
  const { core, taskOptions, runTaskAction } = require("../../lib/task-integration.js");
  const root = fs.realpathSync(projectRoot);
  const scope = resolveKitScope({ projectRoot: root });
  const options = taskOptions(root, { runId, tool: NATIVE_CHECK_PREFIX + check, readOnlyVerification: true });
  if (scope.scope.status !== "applicable" || options.profile.id !== "robot-admin") {
    throw new Error("verify-project 适用于已绑定 RobotAdmin 预设的项目。");
  }
  // Several native checks can update the same generated declarations/cache.
  return withFileLock(`robot-native:${root}`, () => executeNativeCheck({ core, runTaskAction, root, runId, check, options, onStart, output }), { waitMs: 1500 });
}

async function executeNativeCheck({ core, runTaskAction, root, runId, check, options, onStart, output }) {
  const status = runTaskAction("status", { projectRoot: root, runId });
  assertTask(status);
  const { argv } = actualCheck(root, check, status);
  const inputRoots = nativeInputRoots(root);
  options.targets = inputTargets(root, inputRoots, status.targets || []);
  options.ruleFiles.push(__filename);
  onStart?.(argv);
  const handle = core.beginExecution(options);
  const result = await runBun(root, argv, LONG_CHECKS.has(check) ? 600000 : 300000, output)
    .catch(error => processOutcome({ error, code: null, signal: null, stdoutBytes: 0, stderrBytes: 0 }));
  const detail = { id: check, argv, inputRoots, inputRootsChanged: !sameRootInventory(inputRoots, root), ...result };
  const receipt = finishNativeCheck(core, handle, check, detail);
  return nativeCheckResult(receipt, detail);
}

module.exports = { NATIVE_CHECK_PREFIX, nativeEvidenceFresh, runNativeCheck };
