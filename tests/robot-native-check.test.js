import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const { runTaskAction } = require("../lib/task-integration.js");
const { runNativeCheck, nativeEvidenceFresh } = require("../profiles/robot-admin/native-check.cjs");
const roots = [];
const runId = "native-check";

function write(root, relative, contents, options) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents, options);
}

function fixture(profile = "robot-admin") {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "robot-native-check-"));
  roots.push(base);
  const projectRoot = path.join(fs.realpathSync(base), "project");
  write(projectRoot, "package.json", JSON.stringify({
    name: "robot-native-check-fixture", dependencies: { vue: "^3", "@agile-team/wl-skills-kit": "*" },
    scripts: { lint: "unused by the fixture shim", typecheck: "unused by the fixture shim", test: "bun test --max-concurrency=1", deploy: "unused" },
    wlSkills: { kit: { profile } },
  }));
  write(projectRoot, "AGENTS.md", "# 项目约定\n");
  write(projectRoot, "src/views/demo/index.vue", "<template><main /></template>\n");
  write(projectRoot, "tests/latest-request.test.ts", "export {}\n");
  write(projectRoot, "bun.lock", "{\"lockfileVersion\":1}\n");
  return { base: fs.realpathSync(base), projectRoot, runId };
}

function plan(input, task = "检查 RobotAdmin 页面规范与请求状态") {
  return runTaskAction("task", { ...input, task, targets: ["src/views/demo/index.vue"] });
}

function shimBun(input, body) {
  const bin = path.join(input.base, "bin");
  write(bin, "bun", `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync("actual-argv.json", JSON.stringify(process.argv.slice(2)));
${body}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", [bin, path.dirname(process.execPath)].join(path.delimiter));
}

afterEach(() => {
  vi.unstubAllEnvs();
  roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true }));
});

it("requires an existing ready RobotAdmin run and a check in its native plan", async () => {
  const input = fixture();
  await expect(runNativeCheck({ ...input, check: "lint" })).rejects.toThrow(/未找到该 runId/);
  await expect(runNativeCheck({ ...input, runId: "../foreign", check: "lint" })).rejects.toThrow(/run-id/);
  plan(input);
  await expect(runNativeCheck({ ...input, check: "deploy" })).rejects.toThrow(/任务清单没有项目检查/);
  await expect(runNativeCheck({ ...input, check: "lint --all" })).rejects.toThrow(/--check/);
  write(input.projectRoot, "AGENTS.md", "# 变了\n");
  await expect(runNativeCheck({ ...input, check: "lint" })).rejects.toThrow(/重新判定/);
  await expect(runNativeCheck({ ...fixture("wl-jh"), check: "lint" })).rejects.toThrow(/RobotAdmin/);
  expect(fs.existsSync(path.join(input.projectRoot, "actual-argv.json"))).toBe(false);
});

it.skipIf(process.platform === "win32")("records the real process result and uses only the planned arguments", async () => {
  const input = fixture();
  plan(input);
  shimBun(input, 'console.log("arbitrary child output"); console.error("x".repeat(40000));');
  const onStart = vi.fn();
  const output = vi.fn();
  const result = await runNativeCheck({ ...input, check: "test", onStart, output });
  const actual = JSON.parse(fs.readFileSync(path.join(input.projectRoot, "actual-argv.json"), "utf8"));
  expect(actual).toEqual(["run", "test", "tests/latest-request.test.ts"]);
  expect(onStart).toHaveBeenCalledWith(["bun", ...actual]);
  expect(result).toMatchObject({ ok: true, status: "passed", id: "test", exitCode: 0, stdoutBytes: 23, stderrBytes: 40001 });
  expect(output.mock.calls.reduce((sum, [item]) => sum + item.bytes.length, 0)).toBe(32 * 1024);
  expect(JSON.stringify(result)).not.toContain("arbitrary child output");
  const receipt = JSON.parse(fs.readFileSync(path.join(input.projectRoot, result.receiptPath), "utf8"));
  expect(receipt).toMatchObject({ tool: "project-native:test", checkedFiles: [], validationStatus: "passed" });
  expect(receipt.inputSnapshot.files.map(file => file.path)).toContain("tests/latest-request.test.ts");
  expect(nativeEvidenceFresh(receipt, input.projectRoot)).toBe(true);
  expect(runTaskAction("status", input).deliveryProgress.stages.find(stage => stage.id === "project-native")).toMatchObject({
    status: "partial", pendingChecks: ["lint", "typecheck"],
    checks: expect.arrayContaining([expect.objectContaining({ id: "test", status: "passed", receiptId: result.receiptId })]),
  });
  write(input.projectRoot, "bun.lockb", "\n");
  expect(nativeEvidenceFresh(receipt, input.projectRoot)).toBe(false);
  expect(runTaskAction("status", input).deliveryProgress.status).toBe("stale");
});

it.skipIf(process.platform === "win32")("retains failure exit codes and marks a change during the actual command stale", async () => {
  const input = fixture();
  plan(input);
  shimBun(input, "process.exit(7);");
  await expect(runNativeCheck({ ...input, check: "lint" })).resolves.toMatchObject({ ok: false, status: "failed", exitCode: 7 });
  shimBun(input, 'fs.appendFileSync("src/views/demo/index.vue", "\\n<!-- changed -->");');
  const result = await runNativeCheck({ ...input, check: "lint" });
  expect(result).toMatchObject({ ok: false, status: "stale", exitCode: 0 });
  const status = runTaskAction("status", input);
  expect(status.tools.find(record => record.tool === "project-native:lint")).toMatchObject({
    executionStatus: "completed", validationStatus: "partial", changedDuringCheck: true,
  });
});

it.skipIf(process.platform === "win32")("keeps native receipts fresh after independent nested changes and stales them after owned changes", async () => {
  const input = fixture();
  const nested = "src/embedded/other-project";
  write(input.projectRoot, `${nested}/package.json`, JSON.stringify({ name: "independent-project" }));
  write(input.projectRoot, `${nested}/index.vue`, "<template><main /></template>\n");
  write(input.projectRoot, "scripts/package.json", JSON.stringify({ name: "independent-scripts" }));
  write(input.projectRoot, "scripts/entry.ts", "export {}\n");
  const planned = plan(input);
  shimBun(input, "process.exit(0);");
  const result = await runNativeCheck({ ...input, check: "lint" });
  expect(result).toMatchObject({ ok: true, status: "passed" });
  const receipt = JSON.parse(fs.readFileSync(path.join(input.projectRoot, result.receiptPath), "utf8"));
  expect(receipt.evidenceBoundary).toMatchObject({ planEventId: planned.eventId, scope: expect.any(String) });
  expect(receipt.inputSnapshot.files.map(file => file.path)).toContain("src/views/demo/index.vue");
  expect(receipt.inputSnapshot.files.some(file => file.path.startsWith(nested))).toBe(false);
  expect(receipt.summary.nativeCheck.inputRoots).not.toContain("scripts");
  write(input.projectRoot, `${nested}/index.vue`, "<template><article /></template>\n");
  write(input.projectRoot, `${nested}/new.ts`, "export {}\n");
  write(input.projectRoot, "scripts/entry.ts", "export const enabled = true;\n");
  const read = () => runTaskAction("status", input);
  expect(read().stale).toBe(false);
  expect(read().deliveryProgress.stages.find(stage => stage.id === "project-native").checks).toContainEqual(
    expect.objectContaining({ id: "lint", status: "passed", receiptId: result.receiptId }),
  );
  write(input.projectRoot, "src/views/demo/index.vue", "<template><article /></template>\n");
  expect(read().stale).toBe(true);
});

it.skipIf(process.platform === "win32")("records the actual optional typecheck implementation and invocation only when requested", () => {
  const input = fixture();
  write(input.projectRoot, "tsconfig.json", JSON.stringify({ files: [] }));
  write(input.projectRoot, "node_modules/.bin/vue-tsc", `#!/usr/bin/env node
if (!process.argv.includes("--version")) require("node:fs").writeFileSync("typecheck-argv.json", JSON.stringify(process.argv.slice(2)));
`, { mode: 0o755 });
  const bin = require.resolve("../bin/wl-skills.js");
  const validate = (...args) => {
    const result = spawnSync(process.execPath, [bin, "validate", "src/views/demo/index.vue", "--json", ...args],
      { cwd: input.projectRoot, encoding: "utf8" });
    const payload = JSON.parse(result.stdout);
    return JSON.parse(fs.readFileSync(path.join(input.projectRoot, payload.receiptPath), "utf8"));
  };
  const checker = require.resolve("../lib/typescript-check.cjs");
  const checkerEvidencePath = "node_modules/@agile-team/wl-skills-kit/lib/typescript-check.cjs";
  const without = validate();
  expect(without.ruleSnapshot.targets).not.toContain(checker);
  expect(fs.existsSync(path.join(input.projectRoot, "typecheck-argv.json"))).toBe(false);
  const withTypecheck = validate("--typecheck");
  expect(withTypecheck.checks).toContainEqual(expect.objectContaining({ id: "typecheck", status: "passed" }));
  expect(withTypecheck.ruleSnapshot.targets).toContain(checker);
  expect(withTypecheck.ruleSnapshot.targets).not.toContain(require.resolve("../lib/ast-rules.js"));
  expect(withTypecheck.ruleSnapshot.files).toContainEqual(expect.objectContaining({
    path: checkerEvidencePath, sha256: createHash("sha256").update(fs.readFileSync(checker)).digest("hex"),
  }));
  expect(JSON.parse(fs.readFileSync(path.join(input.projectRoot, "typecheck-argv.json"), "utf8"))).toEqual(
    ["--build", "--force", "--noEmit", "--pretty", "false"],
  );
});

it("records Bun launch failure as unverified instead of a passing or failed project check", async () => {
  const input = fixture();
  plan(input);
  vi.stubEnv("PATH", input.base);
  await expect(runNativeCheck({ ...input, check: "lint" })).resolves.toMatchObject({
    ok: false, status: "unverified", exitCode: null, errorCode: "ENOENT", outcome: "not-started",
  });
});

it.skipIf(process.platform === "win32")("the CLI runs exactly one requested project check and returns JSON separately from script output", () => {
  const input = fixture();
  plan(input);
  shimBun(input, 'console.log("child ran");');
  const bin = require.resolve("../bin/wl-skills.js");
  const cli = (...args) => spawnSync(process.execPath, [bin, "verify-project", "--run-id", input.runId, ...args, "--json"],
    { cwd: input.projectRoot, encoding: "utf8" });
  const blocked = cli("--check", "lint", "--check", "typecheck");
  expect(blocked.status).toBe(1);
  expect(JSON.parse(blocked.stdout)).toMatchObject({ status: "blocked" });
  expect(fs.existsSync(path.join(input.projectRoot, "actual-argv.json"))).toBe(false);
  const accepted = cli("--check", "typecheck");
  expect(accepted.status, accepted.stderr).toBe(0);
  expect(JSON.parse(accepted.stdout)).toMatchObject({ status: "passed", argv: ["bun", "run", "typecheck"], exitCode: 0 });
  expect(accepted.stdout).not.toContain("child ran");
});

it("selects a session reference only for relevant RobotAdmin edits, without adding it to ordinary list work", () => {
  const input = fixture();
  const task = "检查编辑表单提交失败后草稿保留、重试和回填";
  const result = plan(input, task);
  expect(result.decision.selectedSkills).toContain("convention-audit");
  expect(result.requiredFiles.some(file => file.endsWith("/useVerifiedEdit.ts"))).toBe(true);
  expect(result.notice.nextActions.some(item => item.code === "robot-edit-session")).toBe(true);
  expect(result.projectVerification.checks.find(check => check.id === "test").argv).toEqual(["bun", "run", "test"]);
  expect(plan(input, "修复保存确认丢失后重复提交").projectVerification.editor.template).toMatch(/useVerifiedEdit/);
  for (const other of [plan(input, "检查表格行标识"), plan(fixture("wl-jh"), task)]) {
    expect(other.requiredFiles.some(file => file.endsWith("/useVerifiedEdit.ts"))).toBe(false);
  }
});
