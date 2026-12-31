"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const suite = require("../support/workspace-root.cjs");
const { MAX_BYTES, summarize } = require("../support/status-summary.cjs");

function fixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-personal-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "无 npm 工程");
  fs.mkdirSync(cwd);
  const run = (key, ...args) => {
    const bin = { kit: "wl-skills", ui: "wl-ui" }[key] || "wl-skills-" + key;
    const result = spawnSync(process.execPath, [path.join(suite, "wl-skills-" + key, "bin", bin + ".js"), "workspace", ...args, "--json"],
      { cwd, env: { ...process.env, HOME: home, USERPROFILE: home, WL_PROJECT_ROOT: cwd }, timeout: 40000, encoding: "utf8", maxBuffer: 8388608 });
    if (result.error) throw result.error;
    return { code: result.status, data: result.stdout ? JSON.parse(result.stdout) : null, error: result.stderr };
  };
  return { home, cwd, run };
}

for (const key of ["design", "kit", "ui", "bd", "test"]) {
  test(key + " personal workspaces issue real plans without touching the invoking directory", t => {
    const { cwd, run } = fixture(t);
    const open = run(key, "--hosts", "codex,gemini");
    assert.equal(open.code, 0, open.error);
    const { root, hosts, example } = open.data;
    assert.ok(hosts.every(row => row.gateway && row.connection === "unverified"));
    assert.ok(hosts.every(row => row.mcp === (key === "design" ? "not-provided" : "configured")));
    assert.equal(fs.existsSync(path.join(root, "package.json")), false);
    const task = run(key, "task", example.split(" ").slice(1).join(" "), "--run-id", "personal-plan");
    assert.equal(task.code, 0, task.error);
    const status = run(key, "status", "personal-plan");
    assert.equal(status.code, 0, status.error);
    const { result } = status.data;
    assert.equal(result.runId, "personal-plan");
    assert.equal(result.validationStatus, "unverified");
    assert.equal(result.detail, "summary");
    assert.ok(result.history.recent.some(item => item.eventId));
    assert.equal(result.history.checks, 0);
    assert.deepEqual(fs.readdirSync(cwd), []);
  });
}

test("a Maven source check uses temporary evidence, and links or disabled targets do not become projects", t => {
  const { cwd, run } = fixture(t);
  const file = path.join(cwd, "OrderMapper.xml");
  fs.writeFileSync(path.join(cwd, "pom.xml"), "<project/>");
  const source = '<mapper namespace="app.OrderMapper">\n<select id="find" resultType="string">\nSELECT a AS prodTaskNo, b AS prodTaskNo FROM plan WHERE COMPANY_ID = #{companyId}\n</select>\n</mapper>';
  fs.writeFileSync(file, source);
  const checked = run("bd", "check", ".");
  assert.equal(checked.code, 1, checked.error);
  assert.equal(checked.data.status.validationStatus, "failed");
  assert.match(checked.data.output, /B26/);
  assert.equal(fs.existsSync(checked.data.status.integration.projectRoot), false);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ["OrderMapper.xml", "pom.xml"]);
  assert.equal(fs.readFileSync(file, "utf8"), source);
  assert.notEqual(run("bd", "--dir", ".").code, 0);
  fs.symlinkSync(file, path.join(cwd, "linked.java"));
  assert.notEqual(run("bd", "check", "linked.java").code, 0);
  fs.writeFileSync(path.join(cwd, ".wl-skills-scope.json"), '{"schemaVersion":1,"projectType":"backend","packages":{"bd":false}}');
  assert.notEqual(run("bd", "check", file).code, 0);
});

test("independent Test audit keeps warnings visible and rejects unrelated notes", t => {
  const { cwd, run } = fixture(t);
  fs.writeFileSync(path.join(cwd, "buy.spec.ts"), "import {test,expect} from '@playwright/test';\ntest('should display',async({page})=>{await expect(page.locator('table')).toBeVisible();});\n");
  const result = run("test", "check", "buy.spec.ts");
  assert.equal(result.code, 0, result.error);
  assert.match(result.data.status.summary, /2 项警告/);
  assert.equal(result.data.status.history.attention.items.filter(check => check.severity === "warning").length, 2);
  fs.writeFileSync(path.join(cwd, "note.md"), "普通说明");
  assert.notEqual(run("test", "check", "note.md").code, 0);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ["buy.spec.ts", "note.md"]);
});

test("one preview repairs a partially configured project without overwriting a foreign service", t => {
  const { home, run } = fixture(t);
  const dir = path.join(home, "shared");
  for (const key of ["bd", "test"]) {
    const opened = run(key, "--dir", dir);
    assert.equal(opened.code, 0, opened.error);
  }
  const config = path.join(dir, ".wl-skills/config.json");
  fs.writeFileSync(config, '{"schemaVersion":1,"mcp":false,"hosts":["codex"]}');
  const service = path.join(dir, ".codex/config.toml");
  const custom = '[mcp_servers.team]\ncommand="team"\n';
  fs.writeFileSync(service, custom);
  const normal = run("test", "sync", "--project", dir);
  assert.equal(normal.data.saved, false);
  assert.ok(normal.data.packages.every(p => p.action === "excluded"));
  const sync = (...args) => run("test", "sync", "--project", dir, "--mcp", ...args);
  assert.notEqual(sync("--confirm", "--plan-hash", normal.data.planHash).code, 0);
  const before = sync().data;
  assert.equal(before.saved, false);
  assert.equal(before.packages.filter(p => p.action === "update").length, 2);
  assert.equal(fs.readFileSync(service, "utf8"), custom);
  fs.appendFileSync(service, "# edited\n");
  assert.notEqual(sync("--confirm", "--plan-hash", before.planHash).code, 0);
  const updated = sync("--confirm", "--plan-hash", sync().data.planHash);
  assert.equal(updated.code, 0, updated.error);
  assert.equal(updated.data.results.length, 2);
  assert.equal(updated.data.saved, false);
  const saved = JSON.parse(fs.readFileSync(config));
  assert.equal(saved.packages.bd.mcp, true);
  assert.equal(saved.packages.test.mcp, true);
  assert.ok(updated.data.packages.every(p => p.action === "configured"));
  assert.ok(fs.readFileSync(service, "utf8").includes(custom));
  assert.ok(sync().data.packages.every(p => p.action !== "update"));
});

test("large summaries retain outcome and trace IDs but cannot authorize a truncated scope", () => {
  const integration = { runId: "test", ready: true, allowedExecutors: ["audit"], targets: ["x".repeat(MAX_BYTES)] };
  const records = Array.from({ length: 50 }, (_, i) => ({ eventId: String(i), checks: [{ id: "T2", status: "failed" }] }));
  const summary = summarize({ integration, records, validationStatus: "failed", runId: "test" });
  assert.ok(Buffer.byteLength(JSON.stringify(summary)) < MAX_BYTES);
  assert.equal(summary.integration.ready, false);
  assert.equal(summary.validationStatus, "failed");
  assert.equal(summary.history.counts.failed, 50);
  assert.ok(summary.history.attention.omitted > 0);
  assert.equal(summary.fullRequest.runId, "test");
  assert.equal(summary.history.recent[0].eventId, "49");
});


test("loose material under a workspace is distinct from scanning the aggregate, a disabled package or mobile descendants", t => {
  const { cwd, run } = fixture(t);
  fs.writeFileSync(path.join(cwd, ".wl-skills-scope.json"), '{"schemaVersion":1,"projectType":"workspace"}');
  const dir = path.join(cwd, "资料");
  fs.mkdirSync(dir);
  const file = path.join(dir, "订单.md");
  fs.writeFileSync(file, "测试用例 TC-001 提交申请");
  assert.equal(run("test", "check", ".").data, null);
  for (const target of [dir, file]) {
    const result = run("test", "check", target);
    assert.equal(result.data?.status?.validationStatus, "failed", result.error);
    assert.match(result.data.output, /T10/);
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), "{}");
  fs.writeFileSync(path.join(dir, "pages.json"), "{}");
  assert.equal(run("test", "check", file).data, null);
  assert.deepEqual(fs.readdirSync(cwd).sort(), [".wl-skills-scope.json", "资料"]);
});

test("a host change remains local through sibling refresh, relocation and confirmed repair", t => {
  const { home, run } = fixture(t);
  const dir = path.join(home, "before"), moved = path.join(home, "after");
  const open = (key, ...flags) => {
    const result = run(key, "--dir", dir, ...flags);
    assert.equal(result.code, 0, result.error);
    return result.data.hosts.map(h => h.host);
  };
  assert.deepEqual(open("ui"), ["codex"]);
  assert.deepEqual(open("kit"), ["codex"]);
  assert.deepEqual(open("kit", "--hosts", "trae"), ["trae"]);
  assert.deepEqual(open("ui", "--refresh"), ["codex"]);
  assert.deepEqual(open("kit"), ["trae"]);
  const files = [".codex/config.toml", ".trae/mcp.json"];
  const read = (root, file) => fs.readFileSync(path.join(root, file), "utf8");
  assert.match(read(dir, files[0]), /wl-skills-ui/);
  assert.doesNotMatch(read(dir, files[0]), /wl-skills-kit/);
  assert.match(read(dir, files[1]), /wl-skills-kit/);
  fs.renameSync(dir, moved);
  const sync = (...flags) => run("kit", "sync", "--project", moved, ...flags);
  const plan = sync();
  assert.equal(plan.code, 0, plan.error);
  assert.equal(plan.data.packages.length, 2);
  for (const item of plan.data.packages) {
    assert.equal(item.hosts[0].mcp, "managed-project-relocated");
    assert.equal(item.action, "update");
  }
  for (const name of files) assert.ok(read(moved, name).includes(dir));
  const fixed = sync("--confirm", "--plan-hash", plan.data.planHash);
  assert.equal(fixed.code, 0, fixed.error);
  assert.ok(fixed.data.packages.every(p => p.action === "configured"));
  for (const name of files) assert.ok(read(moved, name).includes(moved) && !read(moved, name).includes(dir));
});
