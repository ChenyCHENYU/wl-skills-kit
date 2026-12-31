"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { doctorHost, formatHostDiagnostic } = require("../support/task-observability.cjs");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wl-host-coverage-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root;
}
function write(root, file, content) { const full = path.join(root,file); fs.mkdirSync(path.dirname(full),{recursive:true}); fs.writeFileSync(full,content); }
function gateway(root,key,description = "在已接入项目中处理具体开发任务。", prefix = ".agents") { write(root,`${prefix}/skills/wl-skills-${key}/SKILL.md`,`---\nname: wl-skills-${key}\ndescription: ${description}\n---\nLocal gateway\n`); }
function track(root,key,prefix = ".agents",kind = "file") {
  const relative = `${prefix}/skills/wl-skills-${key}/SKILL.md`;
  const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(root,relative))).digest("hex");
  const file = `.wl-skills/state/${key}/manifest.json`;
  let manifest = {package:`@agile-team/wl-skills-${key}`,version:"1.0.0",files:{}};
  if(fs.existsSync(path.join(root,file))) manifest = JSON.parse(fs.readFileSync(path.join(root,file),"utf8"));
  manifest.files[relative] = {installedHash:hash,kind}; write(root,file,JSON.stringify(manifest));
}
const diagnose = root => doctorHost({projectRoot:root,packageName:"@agile-team/wl-skills-kit",packageVersion:"1.0.0",host:"zcode",skillPaths:[".agents/skills/wl-skills-kit/SKILL.md"]});

test("five-package coverage explains a Kit-only workspace without inheriting child installations",t => {
  const root = fixture(t);
  write(root,".wl-skills-scope.json",JSON.stringify({schemaVersion:1,projectType:"workspace"}));
  gateway(root,"kit");
  for(const key of ["kit","ui","bd","test","design"]) gateway(path.join(root,"child"),key);
  const report = diagnose(root), coverage = report.discoveryCoverage;
  assert.deepEqual(coverage.availableEntries,["kit"]); assert.equal(coverage.packages.length,5);
  assert.equal(coverage.packages.find(item => item.key === "ui").installed,false);
  assert.equal(report.entryReadiness,"not-applicable"); assert.equal(report.hostDiscovery,"unverified");
  assert.equal(coverage.hostConfigurationObserved,false); assert.equal(coverage.recursive,false);
  assert.match(formatHostDiagnostic(report),/不会递归扫描所有子项目/u);
  assert.deepEqual(report.nextActions.map(item => item.code),["select-applicable-project"]);
  assert.equal(fs.existsSync(path.join(root,".wl-skills/state")),false);
});
test("adoption and a valid gateway are independent conditions", t => {
  const root = fixture(t);
  write(root,"package.json",JSON.stringify({devDependencies:{"@agile-team/wl-skills-kit":"1.0.0","@agile-team/wl-skills-ui":"1.0.0"}}));
  gateway(root,"kit");track(root,"kit");
  const report = diagnose(root), coverage = report.discoveryCoverage;
  assert.deepEqual(coverage.installedWithoutEntry,["ui"]);
  assert.equal(coverage.packages.find(item => item.key === "ui").adopted,true);
  assert.equal(report.entryReadiness,"ready","an unused sibling package cannot block this package's readiness");
  assert.ok(coverage.note.includes("不会自动安装"));
});
test("ZCode description length and metadata preview reflect the host parser limits",t => {
  const root = fixture(t);write(root,"package.json",JSON.stringify({devDependencies:{"@agile-team/wl-skills-kit":"1.0.0"}}));
  gateway(root,"kit","中".repeat(1024));track(root,"kit");
  let report = diagnose(root), entry = report.gateways.find(item => item.status === "present");
  assert.equal(entry.frontmatter.descriptionChars,1024);assert.equal(entry.frontmatter.metadataPreview.length,250);
  gateway(root,"kit","中".repeat(1025));report = diagnose(root);
  entry = report.gateways.find(item => item.status === "invalid");
  assert.equal(entry.frontmatter.reason,"description-exceeds-host-limit");assert.equal(report.entryReadiness,"incomplete");
  assert.equal(report.discoveryCoverage.packages.find(item => item.key === "kit").entryStatus,"needs-review");
  assert.equal(report.hostProfile.discoveryRules.hostConfigurationObserved,false);
});
test("coverage preserves modified-entry ownership and isolates other package metadata errors",t => {
  const root = fixture(t);gateway(root,"kit");gateway(root,"ui");
  write(root,".wl-skills/state/kit/manifest.json",JSON.stringify({version:"1.0.0",package:"@agile-team/wl-skills-kit",files:{".agents/skills/wl-skills-kit/SKILL.md":"0".repeat(32)}}));
  write(root,".wl-skills/state/ui/manifest.json","{");
  const report = diagnose(root), coverage = report.discoveryCoverage;
  assert.equal(report.gateways.find(item => item.path.startsWith(".agents")).status,"modified");
  assert.equal(coverage.packages.find(item => item.key === "kit").entryStatus,"needs-review");
  assert.equal(coverage.packages.find(item => item.key === "ui").entryStatus,"needs-review");
  assert.deepEqual(coverage.availableEntries,["kit","ui"],"valid metadata can be discovered even though modified ownership prevents readiness");
  assert.deepEqual(coverage.readyEntries,[]);
  assert.deepEqual(coverage.needsReview,["kit","ui"]);
  assert.equal(coverage.hostDiscovery,"unverified");
});

test("a foreign same-name native gateway remains discoverable but cannot prove package readiness", t => {
  const root = fixture(t);
  write(root,"package.json",JSON.stringify({devDependencies:{"@agile-team/wl-skills-kit":"1.0.0"}}));
  gateway(root,"kit","用户自己的入口", ".qoder");
  const relative = ".qoder/skills/wl-skills-kit/SKILL.md";
  const original = fs.readFileSync(path.join(root,relative),"utf8");
  const options = {projectRoot:root,packageName:"@agile-team/wl-skills-kit",packageVersion:"1.0.0",host:"qoder",skillPaths:[relative]};
  const report = doctorHost(options);
  assert.equal(report.gateways[0].ownership.status,"untracked");
  assert.equal(report.gateways[0].status,"untracked");
  assert.equal(report.entryReadiness,"incomplete");
  assert.deepEqual(report.discoveryCoverage.availableEntries,["kit"]);
  assert.deepEqual(report.discoveryCoverage.readyEntries,[]);
  assert.deepEqual(report.discoveryCoverage.needsReview,["kit"]);
  assert.ok(report.nextActions.some(action => action.code === "review-host-gateway"));
  assert.ok(!report.nextActions.some(action => action.code === "repair-host-assets"));
  assert.equal(fs.readFileSync(path.join(root,relative),"utf8"), original);
  track(root,"kit",".qoder","reference");
  const referenced = doctorHost(options);
  assert.equal(referenced.gateways[0].ownership.status,"reference");
  assert.equal(referenced.entryReadiness,"ready");
  assert.equal(referenced.hostDiscovery,"unverified");
});
test("an untracked alternative gateway blocks readiness even with one verified path", t => {
  const root = fixture(t);
  write(root,"package.json",JSON.stringify({devDependencies:{"@agile-team/wl-skills-kit":"1.0.0"}}));
  gateway(root,"kit");track(root,"kit");gateway(root,"kit","其他自有指令", ".zcode");
  const report = diagnose(root);
  assert.equal(report.entryReadiness,"incomplete");
  assert.deepEqual(report.discoveryCoverage.readyEntries,[]);
  assert.deepEqual(report.discoveryCoverage.needsReview,["kit"]);
});

test("aggregate diagnostics show local projects without activating, inheriting or following links", t => {
  const root = fixture(t);
  const deps = JSON.stringify({dependencies:{vue:"3.5.0","@agile-team/wl-skills-kit":"1.0.0"}});
  write(root,"frontend/package.json",deps);
  write(root,"unrelated/sub/package.json",deps);
  write(root,"node_modules/ignored/package.json",deps);
  write(root,"mobile/package.json",JSON.stringify({dependencies:{vue:"3.5.0","@dcloudio/uni-app":"3.0.1","@agile-team/wl-skills-kit":"1.0.0"}}));
  fs.symlinkSync(path.join(root,"frontend"),path.join(root,"linked"));
  const before = fs.readdirSync(root, { recursive:true });
  const report = diagnose(root);
  assert.deepEqual(report.childProjects.projects.map(project => project.directory),["frontend"]);
  assert.equal(report.childProjects.projects[0].packages[0].connection,"unverified");
  assert.equal(report.entryReadiness,"not-applicable");
  assert.match(formatHostDiagnostic(report),/frontend/);
  assert.deepEqual(fs.readdirSync(root,{ recursive:true }),before);
});

test("Gemini skill discovery is independent from optional GEMINI.md and blocked or duplicate skills remain visible", t => {
  const root = fixture(t), name = "@agile-team/wl-skills-kit";
  write(root,"package.json",JSON.stringify({devDependencies:{[name]:"1.0.0"}, wlSkills:{hosts:["gemini","codex"],mcp:true,mcpHosts:["codex"]}}));
  gateway(root,"kit");track(root,"kit");
  const shared = ".agents/skills/wl-skills-kit/SKILL.md";
  const inspect = (host = "gemini") => doctorHost({projectRoot:root,packageName:name,packageVersion:"1.0.0",host,skillPaths:[shared],gatewayPath:shared});
  const before = inspect();
  assert.equal(before.entryReadiness,"ready");
  assert.equal(before.instructionReadiness,"optional");
  assert.equal(before.hostDiscovery,"unverified");
  assert.equal(before.mcpConfiguration.status,"not-requested");
  assert.ok(before.nextActions.some(a => a.code === "mcp-out-of-scope"));
  assert.ok(!before.nextActions.some(a => a.code === "sync-instruction-entries"));
  assert.equal(inspect("gemini-3").gateway,null);
  assert.equal(inspect("claude").gateway.status,"missing");
  gateway(root,"kit",undefined,".claude");track(root,"kit",".claude");
  assert.match(inspect("claude").gateway.path,/^\.claude\//);
  const settings = ".gemini/settings.json";
  for(const config of ['{"skills":{"disabled":["wl-skills-kit"]}}','{"skills":{"enabled":false}}','{"skills":{"enabled":true,}}','{"skills":{"disabled":"bad"}}']){
    write(root,settings,config);
    const report = inspect();
    assert.equal(report.entryReadiness,"incomplete");
    assert.ok(report.discoveryCoverage.needsReview.includes("kit"));
    assert.ok(!report.discoveryCoverage.readyEntries.includes("kit"));
    assert.match(report.nextActions[0].code,/project-skill-disabled|review-skill-settings/);
    assert.equal(fs.readFileSync(path.join(root,settings),"utf8"),config);
    assert.equal(inspect("codex").entryReadiness,"ready");
  }
  write(root,settings,'{ /* team */ "skills":{"disabled":["wl-skills-ui"]}}');
  assert.equal(inspect().entryReadiness,"ready");
  gateway(root,"kit",undefined,".gemini");
  assert.ok(inspect().nextActions.some(a => a.code === "duplicate-host-gateway"));
  assert.equal(inspect().gateway.path,shared);
  assert.equal(fs.existsSync(path.join(root,"GEMINI.md")),false);
});

test("TRAE reports native shadowing of a shared skill without copying or changing either gateway", t => {
  const root = fixture(t), name = "@agile-team/wl-skills-kit";
  write(root, "package.json", JSON.stringify({ devDependencies: { [name]: "1.0.0" }, wlSkills: { hosts: ["trae"] } }));
  gateway(root, "kit"); track(root, "kit");
  const shared = ".agents/skills/wl-skills-kit/SKILL.md";
  const inspect = () => doctorHost({ projectRoot: root, packageName: name, packageVersion: "1.0.0", host: "trae-cn", skillPaths: [shared] });
  const before = inspect();
  assert.equal(before.gateway.path, shared);
  assert.equal(before.mcpConfiguration.status, "missing");
  assert.deepEqual(before.mcpConfiguration.files, [".trae/mcp.json"]);
  gateway(root, "kit", "人工维护的自定义同名技能", ".trae");
  const userFile = ".trae/skills/wl-skills-kit/SKILL.md";
  const original = fs.readFileSync(path.join(root, userFile), "utf8");
  const report = inspect();
  assert.equal(report.gateway.path, userFile);
  assert.equal(report.entryReadiness, "incomplete");
  assert.ok(report.nextActions.some(action => action.code === "duplicate-host-gateway" && action.message.includes("TRAE")));
  assert.equal(report.hostDiscovery, "unverified");
  assert.equal(fs.readFileSync(path.join(root, userFile), "utf8"), original);
  assert.equal(fs.existsSync(path.join(root, ".trae/rules")), false);
});

test("WorkBuddy and generic skills use distinct sources and manual MCP honors project opt-out", t => {
  const folder = fixture(t), root = fs.realpathSync(folder), name = "@agile-team/wl-skills-kit";
  const config = mcp => write(root, "package.json", JSON.stringify({ devDependencies: { [name]: "1.0.0" }, wlSkills: { hosts: ["workbuddy", "generic"], mcp } }));
  const inspect = host => doctorHost({ projectRoot: root, packageName: name, packageVersion: "1.0.0", host, skillPaths: ["AGENTS.md"] });
  config(true);
  write(root, "AGENTS.md", "<!-- wl-skills-kit:begin -->\nKit task\n<!-- wl-skills-kit:end -->");
  gateway(root, "kit"); track(root, "kit");
  assert.equal(inspect("generic").entryReadiness, "ready");
  assert.equal(inspect("workbuddy").entryReadiness, "incomplete");
  gateway(root, "kit", undefined, ".codebuddy"); track(root, "kit", ".codebuddy");
  assert.equal(inspect("workbuddy").mcpConfiguration.manual, undefined);
  write(root, "node_modules/" + name + "/package.json", JSON.stringify({ name, version: "1.0.0" }));
  const server = "node_modules/" + name + "/mcp/server.js";
  write(root, server, "throw new Error('doctor must never execute a project server')");
  for (const host of ["workbuddy-desktop", "generic"]) {
    const report = inspect(host);
    assert.equal(report.entryReadiness, "ready");
    assert.equal(report.mcpConfiguration.status, "unsupported-manual");
    assert.equal(report.mcpConnection, "unverified");
    assert.deepEqual(report.mcpConfiguration.manual, { command: "node", args: [path.join(root, server)], env: { WL_PROJECT_ROOT: root } });
    assert.ok(report.nextActions.some(a => a.code === "configure-host-mcp-manually"));
    assert.match(formatHostDiagnostic(report), /手动配置示例/u);
  }
  config(false);
  const disabled = inspect("workbuddy");
  assert.equal(disabled.mcpConfiguration.manual, undefined);
  assert.ok(!disabled.nextActions.some(a => a.code === "configure-host-mcp-manually"));
  assert.equal(fs.existsSync(path.join(root, ".codebuddy/mcp.json")), false);
  assert.equal(fs.existsSync(path.join(root, ".mcp.json")), false);
});
