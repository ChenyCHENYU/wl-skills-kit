"use strict";

// Exercise each standalone CLI in its own project. This proves the installed
// entry and launch configuration, never loading by a live AI session.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const workspace = require("../../support/workspace-root.cjs");
const { compactHostIntegration, resolveHostProfile, hostProfiles } = require("../../support/host-profiles.cjs");
const format = require("../../support/mcp-config-format.cjs");
const tasks = {
  kit: ["wls_task", "task", "校验前端页面规范", "convention-audit"],
  ui: ["wl_ui_task", "task", "检查表单和日期选择器样式，定位弹层右侧空白", "element/el-form"],
  bd: ["wls_be_task", "input", "检查 MyBatis Mapper 重复列，执行后端校验", "convention-audit-be"],
  test: ["wls_test_task", "input", "为订单接口生成只读回归用例，先别执行", "test-case-generator"],
};

function fixture(t, key) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-agent-host-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(workspace, "wl-skills-" + key);
  const pkg = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8"));
  const link = path.join(root, "node_modules", pkg.name);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(source, link, process.platform === "win32" ? "junction" : "dir");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    name: "one-host", private: true, devDependencies: { [pkg.name]: pkg.version }
  }));
  const bin = path.join(link, Object.values(pkg.bin)[0]);
  const invoke = (...args) => execFileSync(process.execPath, [bin, ...args], {
    cwd: root, encoding: "utf8", stdio: "pipe", timeout: 30000, maxBuffer: 8 * 1024 * 1024,
  });
  return { root, name: pkg.name, invoke };
}

function initialize(key, host, invoke) {
  const args = ["init", "--hosts", host];
  if (key === "ui") args.push("--skills-only", "--profile", "native-element");
  if (key === "bd") {
    args.push("--json");
    const { planHash } = JSON.parse(invoke(...args));
    assert.match(planHash, /^[a-f0-9]{64}$/);
    args.push("--confirm", "--plan-hash", planHash);
  }
  invoke(...args);
}

function launchConfig(root, config, profile) {
  if (config.manual) return config.manual;
  const [file] = config.files;
  const doc = format.document(fs.readFileSync(path.join(root, file), "utf8"), config.format, file);
  const entry = format.lookup(doc, [...profile.mcpLayout.container, config.serverKey]);
  if (!Array.isArray(entry.command)) return entry;
  const [command, ...args] = entry.command;
  return { command, args, env: entry.environment };
}

// Only launch the expected local WL binary, never an arbitrary project command.
async function verifyMcp(launch, key, root) {
  const expected = path.join(root, "node_modules", "@agile-team", "wl-skills-" + key, "mcp", key === "test" ? "index.js" : "server.js");
  assert.equal(launch.command, "node");
  assert.deepEqual(launch.args, [expected]);
  assert.deepEqual({ ...launch.env }, { WL_PROJECT_ROOT: root });
  assert.equal(launch.cwd || root, root);
  const proc = spawn(process.execPath, launch.args, {
    cwd: root, stdio: ["pipe", "pipe", "ignore"],
    env: { ...launch.env, HOME: root, PATH: path.dirname(process.execPath), npm_config_offline: "true" }
  });
  const done = once(proc, "close");
  const timer = setTimeout(() => proc.kill("SIGKILL"), 12000);
  const reader = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const send = (id, method, params) => proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
  const readReply = async (id, method) => {
    const line = await reader.next();
    assert.ok(!line.done, "No reply to " + method);
    const response = JSON.parse(line.value);
    if (response.id === undefined) return readReply(id, method);
    assert.equal(response.id, id);
    assert.equal(response.error, undefined, response.error?.message);
    return response.result;
  };
  const call = (id, method, params) => {
    send(id, method, params);
    return readReply(id, method);
  };
  try {
    await call(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "wl-standalone-test", version: "1" } });
    send(undefined, "notifications/initialized", {});
    const { tools } = await call(2, "tools/list", {});
    const [name, input, prompt, skill] = tasks[key];
    assert.ok(tools.some(tool => tool.name === name));
    const result = await call(3, "tools/call", { name, arguments: { [input]: prompt } });
    assert.ok(!result.isError, result.content[0].text.slice(0, 320));
    const record = result.structuredContent;
    assert.ok(record.runId);
    assert.equal(record.notice?.decision ?? record.decision?.status, "matched", result.content[0].text.slice(0, 620));
    assert.ok((record.notice?.skills ?? record.decision?.selectedSkills).includes(skill));
    assert.equal(record.executionStatus, "not-executed");
    assert.equal(record.validationStatus, "unverified");
    return { tool: name, skill, tools: tools.length, runId: record.runId };
  } finally {
    proc.stdin.end();
    await done;
    clearTimeout(timer);
  }
}

function verifyDesign(invoke) {
  const plan = JSON.parse(invoke("task", "设计采购数据表", "--json"));
  assert.equal(plan.notice.decision, "matched");
  assert.ok(plan.notice.skills.includes("data.database"));
  assert.equal(plan.executionStatus, "not-executed");
  assert.equal(plan.validationStatus, "unverified");
  return { tool: "design CLI task", skill: "data.database", runId: plan.runId };
}

for (const key of ["design", "kit", "ui", "bd", "test"]) {
  for (const host of hostProfiles) test(key + " on " + host, async t => {
    const { root, name, invoke } = fixture(t, key);
    const profile = resolveHostProfile(host, name);
    const expected = compactHostIntegration(host).gatewayRoot + "/wl-skills-" + key + "/SKILL.md";
    initialize(key, host, invoke);
    const report = JSON.parse(invoke("doctor-host", "--host", host, "--json"));
    assert.equal(report.hostId, host);
    assert.equal(report.entryReadiness, "ready", report.summary);
    assert.equal(report.gateway.path, expected);
    assert.equal(report.gateway.ownership.status, "verified");
    assert.equal(report.instructionReadiness, profile.entryFiles.length ? "ready" : "optional");
    const config = report.mcpConfiguration;
    const status = key === "design" ? "not-provided" : profile.mcpLayout ? "configured" : "unsupported-manual";
    assert.equal(config.status, status, JSON.stringify(config));
    if (status === "configured") assert.equal(config.requested, true);
    if (status === "unsupported-manual") assert.equal(config.manual.env.WL_PROJECT_ROOT, root);
    assert.equal(report.hostDiscovery, "unverified");
    assert.equal(report.mcpConnection, "unverified");
    const layout = fs.readdirSync(root).filter(file => file.startsWith(".") && !file.startsWith(".wl-"));
    const allowed = new Set([expected, ...profile.entryFiles, ...config.files].map(file => file.split("/")[0]));
    assert.deepEqual(layout.filter(file => !allowed.has(file)), [], "unexpected editor files");
    const result = key === "design" ? verifyDesign(invoke) : await verifyMcp(launchConfig(root, config, profile), key, root);
    const replay = JSON.parse(invoke("status", "--run-id", result.runId, "--json"));
    assert.equal(replay.runId, result.runId);
    assert.equal(replay.packageName, name);
    assert.equal(replay.executionStatus, "not-executed");
    assert.equal(replay.validationStatus, "unverified");
    assert.ok(replay.notice.skills.includes(result.skill));
    t.diagnostic(JSON.stringify({ key, host, ...result, config: status, replay: replay.validationStatus }));
  });
}
