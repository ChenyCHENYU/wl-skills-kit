"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { artifactDigests, checkMcpCatalog } = require("./pack-integrity-check.cjs");

const KIT_PRESETS = ["wl-jh", "robot-admin"];
const KIT = "@agile-team/wl-skills-kit";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }

function writeFixture(root, relative, content) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function checkMcp(installed, root, env, inventory) {
  const tool = "wls_route";
  const messages = [
    { id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "kit-preset-smoke", version: "1" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    { id: 3, method: "tools/call", params: { name: tool, arguments: { task: "检查页面规范" } } },
  ];
  const result = spawnSync(process.execPath, [path.join(installed, "mcp/server.js")], {
    cwd: root, env: { ...env, WL_PROJECT_ROOT: root }, encoding: "utf8", timeout: 10000,
    input: messages.map(message => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n") + "\n",
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const replies = new Map(result.stdout.trim().split("\n").map(line => { const row = JSON.parse(line); return [row.id, row.result]; }));
  const { serverInfo } = replies.get(1);
  const { tools } = replies.get(2);
  const route = replies.get(3);
  checkMcpCatalog(tools, inventory.mcpTools);
  assert.ok(route?.content?.some(item => item.text.includes(`本次工具=${tool}`)), "预设 MCP 路由没有真实回执");
  return { name: serverInfo.name, version: serverInfo.version, tools: tools.length, route: tool };
}

function kitFixtureCli(installed, root, env) {
  return (args, expected = 0) => {
    const run = spawnSync(process.execPath, [path.join(installed, "bin/wl-skills.js"), ...args], {
      cwd: root, env: { ...env, WL_PROJECT_ROOT: root }, encoding: "utf8", timeout: 30000,
    });
    assert.equal(run.status, expected, run.error?.message || run.stderr || run.stdout);
    return args.includes("--json") ? JSON.parse(run.stdout) : run.stdout;
  };
}

function seedKitRobotContracts(root) {
  writeFixture(root, "src/api/items.ts", `import { getData } from '@robot-admin/request-core'
interface Query { page: number; pageSize: number; keyword?: string }
interface Item { id: string; name: string }
type Response = { data: { list: Item[]; total: number } }
export const getItemListApi = (params: Query, signal?: AbortSignal): Promise<Response> =>
  getData('/items', { params, signal })\n`);
  writeFixture(root, "src/composables/useLatestRequest.ts", `export const useLatestRequest = () => {
  const run = <T>(request: (signal: AbortSignal) => Promise<T>) => request(new AbortController().signal)
  return { loading: { value: false }, run }
}\n`);
  const globals = ["onMounted", "reactive", "ref", "shallowRef", "useLatestRequest", "NAlert", "NButton", "NCard", "NSpace", "NInput"];
  writeFixture(root, "src/types/auto-imports.d.ts", `export {}\ndeclare global {\n${globals.map(name => `  const ${name}: unknown`).join("\n")}\n}\n`);
  writeFixture(root, "src/types/components.d.ts", "export {}\ndeclare module 'vue' {\n  export interface GlobalComponents {\n    C_Icon: unknown\n    C_Table: unknown\n  }\n}\n");
}

function kitFixtureScenario(profile, root) {
  if (profile === "robot-admin") {
    seedKitRobotContracts(root);
    return readJson(path.join(root, ".wl-skills/profiles/robot-admin/templates/list.scenario.example.json"));
  }
  return { kind: "wl-scenario", schemaVersion: 1, pattern: "list", renderTrack: "codegen",
    page: "用户查询", pageId: "WL_USERS", dir: "src/views/users", serviceShort: "sys", resourceName: "users",
    tableCid: "sys-users", columns: [{ name: "username", label: "用户名" }] };
}

function checkKitGeneratedPage(root, run, profile) {
  const scenario = kitFixtureScenario(profile, root);
  const args = ["--input", "smoke-scenario.json", "--json"];
  writeFixture(root, "smoke-scenario.json", JSON.stringify(scenario));
  assert.equal(run(["scenario", "render", "--confirm", ...args]).ok, true);
  assert.equal(run(["scenario", "verify", "--page", scenario.dir, ...args]).ok, true);
  const check = profile === "robot-admin" ? "ROBOT-PAGE-NAME" : "W1";
  const source = `${scenario.dir}/index.vue`;
  if (profile === "wl-jh") writeFixture(root, `${scenario.dir}/api.md`, "# Users\n用于用户列表预设冒烟验证的分页查询。\n");
  const positive = run(["validate-page", scenario.dir, "--json"]);
  assert.equal(positive.ok, true, JSON.stringify(positive.issues));
  assert.ok(positive.summary.checkedFiles.includes(source), "预设检查未覆盖实际场景页面");
  const page = fs.readFileSync(path.join(root, source), "utf8");
  if (profile === "robot-admin") {
    writeFixture(root, source, page.replace(/defineOptions\(\{ name: '[^']+' \}\)\n/u, ""));
  } else {
    writeFixture(root, source, page.replace("用户查询", "本地产物修改"));
  }
  const negative = run(["validate-page", scenario.dir, "--strict", "--json"], 1);
  assert.ok(negative.issues?.some(issue => issue.rule === check), JSON.stringify(negative.issues));
  return { checkedFile: source, negativeRule: check, scenarioVerification: "passed" };
}

function verifyKitPresets(installed, scratch, env) {
  return KIT_PRESETS.map(profile => {
    const root = path.join(scratch, profile);
    writeFixture(root, "package.json", JSON.stringify({ name: `smoke-${profile}`, private: true,
      dependencies: { vue: "^3.5.0", "@agile-team/wl-skills-kit": "*" } }));
    writeFixture(root, "AGENTS.md", "# Preset release fixture\n");
    const run = kitFixtureCli(installed, root, env);
    run(["init", "--kit-profile", profile, "--integration", "expanded", "--hosts", "codex", "--no-mcp"]);
    const { constraints, inventory } = run(["protocol", "describe", "--project", root, "--json"]);
    assert.equal(constraints.effectiveMode, profile);
    const hasPlatformTool = profile === "wl-jh";
    assert.equal(inventory.mcpTools.some(tool => tool.name === "wls_menu_query"), hasPlatformTool);
    const mcp = checkMcp(installed, root, env, inventory);
    return { profile, mcp, ...checkKitGeneratedPage(root, run, profile) };
  });
}

function verifySwitch(workspace, run) {
  const hookPath = ".husky/pre-commit";
  const userHook = "#!/usr/bin/env sh\nprintf '%s\\n' 'project hook'\n";
  const robotTemplate = ".wl-skills/profiles/robot-admin/templates/list.scenario.example.json";
  const flags = ["--integration", "expanded", "--hosts", "codex", "--no-mcp"];
  const has = relative => fs.existsSync(path.join(workspace, relative));
  const hook = () => fs.readFileSync(path.join(workspace, hookPath), "utf8");
  const git = spawnSync("git", ["init", "-q"], { cwd: workspace, encoding: "utf8", timeout: 10000 });
  assert.equal(git.status, 0, git.error?.message || git.stderr);
  writeFixture(workspace, hookPath, userHook);
  run(["init", "--kit-profile", "wl-jh", ...flags]);
  assert.ok(has("eslint.config.cjs") && hook().includes("wl-skills-hook-v2"));
  assert.equal(has(robotTemplate), false);

  const first = recordWlValidation(workspace, run);
  const robotEslint = "export default []\n";
  writeFixture(workspace, "eslint.config.ts", robotEslint);
  run(["update", "--kit-profile", "robot-admin", ...flags]);
  assert.equal(hook(), userHook);
  assert.equal(has("eslint.config.cjs"), false);
  assert.equal(has(robotTemplate), true);
  const scenario = kitFixtureScenario("robot-admin", workspace);
  writeFixture(workspace, "robot-scenario.json", JSON.stringify(scenario));
  const robot = ["--input", "robot-scenario.json", "--json"];
  assert.equal(run(["scenario", "render", "--confirm", ...robot]).ok, true);
  verifyReplan(run, first.runId, scenario.dir);

  run(["update", "--kit-profile", "wl-jh", ...flags]);
  assert.ok(hook().includes("wl-skills-hook-v2") && hook().startsWith(userHook));
  assert.equal(has(robotTemplate) || has("eslint.config.cjs"), false);
  assert.equal(fs.readFileSync(path.join(workspace, "eslint.config.ts"), "utf8"), robotEslint);
  assert.equal(run(["scenario", "verify", "--page", scenario.dir, ...robot]).ok, true);
  verifyScenarioBoundary(workspace, run, first.page);
  return { profiles: ["wl-jh", "robot-admin", "wl-jh"], userInfrastructure: "preserved",
    priorReceipts: "history-only", scenarioBoundary: "enforced", historicalScenarioVerification: "passed" };
}

function recordWlValidation(root, run) {
  const scenario = kitFixtureScenario("wl-jh", root);
  const spec = { ...scenario, dir: "src/views/wl-users" };
  const page = spec.dir;
  const runId = "release-preset-switch";
  writeFixture(root, "wl-scenario.json", JSON.stringify(spec));
  assert.equal(run(["scenario", "render", "--confirm", "--input", "wl-scenario.json", "--json"]).ok, true);
  writeFixture(root, `${page}/api.md`, "# 用户查询\n用于预设切换验收。\n");
  run(["task", "检查页面规范", "--target", page, "--run-id", runId, "--json"]);
  assert.equal(run(["validate-page", page, "--run-id", runId, "--json"]).ok, true);
  const status = run(["status", "--run-id", runId, "--json"]);
  assert.ok(status.tools.some(record => record.kind === "tool-finished"), "当前计划缺少实际校验回执");
  return { page, runId };
}

function verifyReplan(run, runId, target) {
  run(["task", "检查页面规范", "--target", target, "--run-id", runId, "--json"]);
  const status = run(["status", "--run-id", runId, "--json"]);
  assert.equal(status.kitProfile.id, "robot-admin");
  assert.equal(status.planStale, false);
  assert.deepEqual(status.tools, [], "华新预设的执行结果混入 RobotAdmin 当前计划");
  assert.ok(status.records.some(record => record.kind === "tool-finished"), "切换后的回执应保留历史");
}

function verifyScenarioBoundary(root, run, page) {
  const specFile = `${page}/page-spec.json`;
  const spec = readJson(path.join(root, specFile));
  writeFixture(root, specFile, JSON.stringify({ ...spec, scenarioRef: "../../../robot-scenario.json" }));
  const foreign = run(["validate-page", page, "--strict", "--json"], 1);
  assert.ok(foreign.issues.some(issue => issue.rule === "W1" && issue.text.includes("当前项目预设为 wl-jh")), JSON.stringify(foreign.issues));

  const nested = "src/nested";
  writeFixture(root, `${nested}/package.json`, JSON.stringify({ name: "nested-robot", wlSkills: { kit: { profile: "robot-admin" } } }));
  writeFixture(root, `${nested}/scenario.json`, "not an accessible scenario");
  writeFixture(root, specFile, JSON.stringify({ ...spec, scenarioRef: "../../nested/scenario.json" }));
  const outside = run(["validate-page", page, "--strict", "--json"], 1);
  assert.ok(outside.issues.some(issue => issue.rule === "W1" && issue.text.includes("另一个项目边界")), JSON.stringify(outside.issues));
  assert.ok(!outside.summary.checkedFiles.includes(`${nested}/scenario.json`), "嵌套项目资料混入本项目的校验回执");
}

function smokeArchive(artifact) {
  const { sha256 } = artifactDigests(fs.readFileSync(artifact));
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "wl-kit-release-presets-"));
  try {
    const installed = path.join(scratch, "node_modules", KIT);
    fs.mkdirSync(installed, { recursive: true });
    const extract = spawnSync("tar", ["-xzf", artifact, "--strip-components", "1", "-C", installed], { encoding: "utf8", timeout: 30000 });
    assert.equal(extract.status, 0, extract.error?.message || extract.stderr);
    const pkg = readJson(path.join(installed, "package.json"));
    assert.equal(pkg.name, KIT);
    const env = { ...process.env, NODE_PATH: path.resolve(__dirname, "../node_modules") };
    const results = verifyKitPresets(installed, path.join(scratch, "fixtures"), env);
    const switchRoot = path.join(scratch, "switch");
    writeFixture(switchRoot, "package.json", JSON.stringify({ name: "preset-switch-smoke", private: true, dependencies: { vue: "*", [KIT]: "*" } }));
    writeFixture(switchRoot, "AGENTS.md", "# Preset migration fixture\n");
    const isolation = verifySwitch(switchRoot, kitFixtureCli(installed, switchRoot, env));
    return { sha256, version: pkg.version, results, isolation };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function releaseCandidate(directory) {
  const file = path.join(directory, "candidate.json");
  const receipt = readJson(file);
  assert.equal(receipt.package, KIT);
  assert.equal(path.basename(receipt.artifact), receipt.artifact);
  const { artifact: artifactName } = receipt;
  const artifact = path.join(directory, artifactName);
  assert.equal(artifactDigests(fs.readFileSync(artifact)).sha256, receipt.sha256);
  return { file, receipt, artifact };
}

function assertKitPresetEvidence(receipt) {
  const { kitPresets } = receipt;
  assert.equal(kitPresets?.sha256, receipt.sha256, "Kit 预设结果未绑定同一发布物");
  assert.equal(kitPresets.version, receipt.version);
  assert.deepEqual(kitPresets.results.map(result => result.profile), KIT_PRESETS, "Kit 发布回执缺少预设验收");
  for (const result of kitPresets.results) {
    assert.equal(result.scenarioVerification, "passed");
    assert.equal(result.mcp?.version, receipt.version);
    assert.ok(result.checkedFile && result.negativeRule && result.mcp.route === "wls_route", "Kit 预设回执缺少检查证据");
  }
  assert.deepEqual(kitPresets.isolation, { profiles: ["wl-jh", "robot-admin", "wl-jh"], userInfrastructure: "preserved",
    priorReceipts: "history-only", scenarioBoundary: "enforced", historicalScenarioVerification: "passed" }, "Kit 发布回执缺少双向切换及隔离验证");
}

function main(action, location) {
  assert.ok(location && ["smoke", "record", "check"].includes(action), "用法：node scripts/verify-kit-presets.cjs smoke <tgz> | record/check <release-directory>");
  if (action === "smoke") return smokeArchive(path.resolve(location));
  const { file, receipt, artifact } = releaseCandidate(path.resolve(location));
  if (action === "record") receipt.kitPresets = smokeArchive(artifact);
  assertKitPresetEvidence(receipt);
  if (action === "record") fs.writeFileSync(file, JSON.stringify(receipt, null, 2) + "\n");
  return receipt.kitPresets;
}

if (require.main === module) {
  try { console.log(JSON.stringify(main(...process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
