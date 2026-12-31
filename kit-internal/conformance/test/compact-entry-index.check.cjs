"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const sources = require("../support/workspace-root.cjs");

const packages = {
  design: ["wl-skills-design", /需求.*原型.*流程图/],
  kit: ["wl-skills", /代码检查.*页面开发/],
  ui: ["wl-ui", /表单.*弹窗.*双滚动条/],
  bd: ["wl-skills-bd", /SQL.*装配.*保存后不同步/],
  test: ["wl-skills-test", /用例.*回归.*压测/],
};

function install(project, name, hosts) {
  const cli = path.join(sources, "wl-skills-" + name, "bin", packages[name][0] + ".js");
  const args = [cli, "init", "--hosts", hosts];
  if (name === "ui") args.push("--skills-only", "--profile", "native-element");
  if (name === "bd") args.push("--json");
  const run = () => {
    const result = spawnSync(process.execPath, args, { cwd: project, encoding: "utf8", timeout: 60000 });
    assert.equal(result.status, 0, name + " " + (result.stderr || result.stdout || result.error));
    return result.stdout;
  };
  const preview = run();
  if (name === "bd") {
    const { planHash } = JSON.parse(preview);
    assert.ok(planHash);
    args.push("--confirm", "--plan-hash", planHash);
    run();
  }
}

for (const [hosts, root] of [
  ["codex", ".agents"],
  ["workbuddy", ".codebuddy"],
  ["claude,kiro,qoder,workbuddy,codex", ".agents"],
]) test("each concise instruction links its actual gateway for " + hosts, t => {
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-index-")));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const sentinel = "# Local instructions\r\nKeep this.\r\n";
  const agents = path.join(project, "AGENTS.md");
  fs.writeFileSync(agents, sentinel);
  fs.writeFileSync(path.join(project, "package.json"), '{"private":true}');
  for (const name of Object.keys(packages)) install(project, name, hosts);
  const body = fs.readFileSync(agents, "utf8");
  assert.ok(body.startsWith(sentinel));
  const added = Buffer.byteLength(body.slice(sentinel.length));
  t.diagnostic(`five packages added ${added} bytes to AGENTS.md`);
  assert.ok(added <= 2240);
  for (const [name, [, triggers]] of Object.entries(packages)) {
    const skill = "wl-skills-" + name;
    const marker = "<!-- " + skill + ":begin -->";
    assert.equal(body.split(marker).length, 2);
    const index = body.split(marker)[1].split("<!-- " + skill + ":end -->")[0];
    assert.match(index, triggers);
    assert.match(index, /route.*task.*notice.*runId.*status/);
    assert.doesNotMatch(index, /每次任务|每次代码|npx|node_modules/);
    const paths = [["AGENTS.md", root]];
    if (hosts.includes("claude")) paths.push(
      ["CLAUDE.md", ".claude"],
      [`.kiro/steering/${skill}.md`, ".kiro"],
      [`.qoder/rules/${skill}.md`, ".qoder"],
    );
    for (const [file, directory] of paths) {
      const gateway = `${directory}/skills/${skill}/SKILL.md`;
      assert.ok(fs.readFileSync(path.join(project, file), "utf8").includes(gateway), file + " missing " + gateway);
      const detail = fs.readFileSync(path.join(project, gateway), "utf8");
      assert.ok(detail.includes("name: " + skill));
      assert.match(detail, /--run-id/);
    }
  }
});
