"use strict";

// Only source files are staged. No pom, npm scripts, test runners, URLs,
// project credentials or executable configuration are loaded in this mode.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const scope = require("./project-scope.cjs");
const excluded = new Set(["build", "node_modules", "vendor", "target", "out", "dist", "coverage", "test-results", "test-reports"]);
const rules = {
  bd: { matches: /(?:\.java|Mapper\.xml)$/i, task: "审查后端代码规范", command: target => ["validate", target, "--json"] },
  test: { matches: /\.(?:(?:test|spec)\.[cm]?[jt]s|jmx|md)$/i, task: "审计测试代码，检查弱断言", command: target => ["audit", target, "--json"] }
};

function mobileFolder(dir) {
  return fs.existsSync(path.join(dir, "pages.json")) && fs.existsSync(path.join(dir, "manifest.json"));
}

// An explicit file/subdirectory can be a loose input under an aggregate
// workspace. Its parent is never adopted, initialized or recursively audited.
function verifySourceBoundary(input, dir, pkg) {
  const top = path.parse(input).root;
  const boundary = scope.nearestRoot(input, top);
  for (let current = dir; current !== top; current = path.dirname(current)) {
    if (mobileFolder(current)) throw new Error("本工具不检查移动端工程。");
    if (current === boundary) break;
  }
  const root = boundary || dir;
  const decision = scope.resolveScope({ projectRoot: root, packageName: pkg.name }).scope;
  if (decision.status === "applicable" || decision.reason === "package-not-adopted-in-target-project") return;
  if (decision.reason === "aggregate-workspace-is-not-project" && root !== input) return;
  throw new Error("请选择适用的单个工程、源码目录或文件。" + scope.excludedDecision(decision).reason);
}

function allowedSource(source, pkg) {
  const stat = fs.lstatSync(source);
  if (!stat.isDirectory() && !stat.isFile()) throw new Error("只接受普通文件或目录，不跟随链接。");
  const input = fs.realpathSync(source);
  if (input === path.parse(input).root || input === os.homedir()) throw new Error("请指定具体文件或源码目录。");
  verifySourceBoundary(input, stat.isDirectory() ? input : path.dirname(input), pkg);
  return stat.isDirectory();
}

function collect(source, state, depth = 0) {
  if (depth > 40 || ++state.visited > 50000) throw new Error("目录过大，请指定模块或单个文件。");
  const stat = fs.lstatSync(source);
  if (stat.isFile() && state.pattern.test(source)) {
    state.bytes += stat.size;
    if (state.bytes > 64 * 1024 * 1024 || state.files.length >= 3000) throw new Error("超过独立检查范围，请按模块分别检查。");
    state.files.push(source);
  } else if (stat.isDirectory()) {
    collectDirectory(source, state, depth);
  } else if (stat.isSymbolicLink()) state.skipped++;
}

function collectDirectory(source, state, depth) {
  if (depth && (scope.boundary(source) || mobileFolder(source))) { state.skipped++; return; }
  for (const file of fs.readdirSync(source).sort()) {
    if (!file.startsWith(".") && !excluded.has(file)) collect(path.join(source, file), state, depth + 1);
  }
}

function fingerprint(files, base, destination) {
  const hash = crypto.createHash("sha256");
  for (const file of files) {
    const name = path.relative(base, file);
    if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) throw new Error("源文件路径已变化，请重新检查。");
    const content = fs.readFileSync(file);
    hash.update(JSON.stringify([name, content.length])).update(content);
    if (destination) {
      const output = path.join(destination, name);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, content, { flag: "wx", mode: 0o600 });
    }
  }
  return hash.digest("hex");
}

function select(source, rule) {
  const state = { pattern: rule.matches, files: [], visited: 0, bytes: 0, skipped: 0 };
  collect(source, state);
  if (!state.files.length) throw new Error("未找到适用源码。请指定 Java、Mapper.xml 或测试脚本。");
  return state;
}

function stage({ input, pkg, key, runtime }, root, api) {
  const dir = allowedSource(input, pkg);
  const source = fs.realpathSync(input);
  const selection = select(source, rules[key]);
  const base = dir ? source : path.dirname(source);
  const digest = fingerprint(selection.files, base, path.join(root, "input"));
  api.linkPackage(root, runtime, pkg, false);
  fs.writeFileSync(path.join(root, ".wl-skills-scope.json"), JSON.stringify({ schemaVersion: 1, projectType: key === "bd" ? "backend" : "testing", packages: { [key]: true } }));
  return { source, digest, count: selection.files.length, skipped: selection.skipped, target: dir ? "input" : "input/" + path.basename(source),
    fresh: () => fingerprint(select(source, rules[key]).files, base) === digest };
}

function execute(opts, api, root) {
  const { key, values } = opts;
  const staged = stage(opts, root, api);
  const { target } = staged;
  const rule = rules[key];
  const plan = api.request(root, key, { operation: "task", targets: [target], task: rule.task, runId: values["run-id"] || process.env.WL_TASK_RUN_ID });
  if (!plan.integration?.action?.checksAllowed || plan.integration.scope?.status !== "applicable") throw new Error(plan.notice?.summary || "未获得适用的检查计划");
  const { runId } = plan;
  const result = api.invoke(root, api.launch(root, key), [...rule.command(target), "--run-id", runId]);
  const status = api.request(root, key, { operation: "status", runId, detail: "summary" });
  return report(root, staged, result, status);
}

function humanOutput(result) {
  if (result.stdout.startsWith("{")) {
    const data = JSON.parse(result.stdout);
    const issues = (data.issues || []).slice(0, 8).map(issue => [issue.rule, issue.file + " 第 " + issue.line + " 行", issue.message].join(" · "));
    return ["按 BD 默认规则发现 " + data.stats.total + " 项。未载入项目专属策略，请结合实际租户与框架约定核对。", ...issues].join("\n");
  }
  const messages = result.stdout.split("\n").filter(line => !/报告已写入|回执=/.test(line));
  return messages.join("\n").trim();
}

function report(root, staged, result, status) {
  const { source, count, digest, skipped } = staged;
  const { runId, validationStatus, executionStatus } = status;
  const stale = !staged.fresh();
  const complete = status.executionStatus === "completed" && status.validationStatus === "passed";
  const exitCode = result.status || (complete && !stale && !skipped ? 0 : 2);
  const label = stale ? "期间源文件已变化，结果过期" : skipped ? "部分范围，跳过链接或子项目 " + skipped : "仅静态检查所选源码";
  const output = (result.stdout + result.stderr).replaceAll(root + path.sep, "").trim();
  const text = [source + " · " + count + " 个文件 · " + label, "执行 " + executionStatus + " · 校验 " + validationStatus + " · " + runId,
    humanOutput(result).slice(0, 3500), "待核对 " + (status.pendingChecks.items.join("、") || "无"),
    "临时副本和回执已清理。--json 可保存本次检查详情，未编译或执行项目。"].join("\n");
  delete status.fullRequest;
  delete status.nextActions;
  return { source, count, digest, skipped, stale, exitCode, runId, status, output, text, scope: "temporary-source-snapshot" };
}

function check(opts, api) {
  if (!Object.hasOwn(rules, opts.key)) throw new Error("独立源码检查支持 BD、Test。其他包请在工作目录使用原生校验命令。");
  if (opts.args.length !== 1 || !opts.args[0].trim()) throw new Error("请提供一个文件或目录。");
  if (Object.keys(opts.values).some(name => !["run-id", "json"].includes(name))) throw new Error("check 只接受路径、--run-id 和 --json");
  const input = path.resolve(opts.args[0]);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-check-")));
  try { return execute({ ...opts, input }, api, root); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

module.exports = { check };
