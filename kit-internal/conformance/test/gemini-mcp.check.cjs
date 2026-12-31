"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { planMcpConfiguration, inspectMcpConfiguration } = require("../support/mcp-config.cjs");
const { document } = require("../support/mcp-config-format.cjs");

const relative = ".gemini/settings.json";
function fixture(t, suffix = "") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wl-gemini-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const projectRoot = path.join(root, "user project" + suffix), file = path.join(projectRoot, relative);
  fs.mkdirSync(projectRoot);
  const read = () => fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  const write = text => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text));
  };
  const settings = () => document(read(), "jsonc", relative);
  const pkg = (key = "kit") => ({ projectRoot, packageName: "@agile-team/wl-skills-" + key });
  const plan = (key, options = {}) => planMcpConfiguration({ ...pkg(key), hosts: ["gemini-cli"], ...options });
  const inspect = (key, previous) => inspectMcpConfiguration({ ...pkg(key), host: "gemini", previous });
  const apply = (key, options) => {
    const changes = plan(key, options);
    assert.deepEqual(changes.conflicts, []);
    assert.deepEqual(changes.diagnostics, []);
    assert.deepEqual(changes.files.map(item => item.path), [relative]);
    const item = changes.files[0];
    if (item.action === "write") write(item.content);
    if (item.action === "remove") fs.unlinkSync(file);
    return changes.records;
  };
  const runtime = () => {
    const dir = path.join(projectRoot, "node_modules", pkg().packageName);
    fs.mkdirSync(path.join(dir, "mcp"), { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: pkg().packageName }));
    fs.writeFileSync(path.join(dir, "mcp/server.js"), 'throw Error("never start a server in diagnostics")');
  };
  return { projectRoot, file, read, write, settings, plan, inspect, apply, runtime };
}

test("Gemini MCP defaults on, respects opt-out, uses only a project stdio entry and never grants trust", t => {
  const app = fixture(t);
  assert.deepEqual(app.plan("kit", { enabled: false }).files, []);
  assert.deepEqual(fs.readdirSync(app.projectRoot), []);
  assert.equal(app.inspect().status, "missing");
  const previous = app.apply();
  assert.deepEqual(previous[relative].hostIds, ["gemini"]);
  assert.deepEqual(app.settings(), { mcpServers: { "wl-skills": {
    command: "node", args: [path.join(app.projectRoot, "node_modules/@agile-team/wl-skills-kit/mcp/server.js")],
    env: { WL_PROJECT_ROOT: app.projectRoot },
  } } });
  assert.equal(app.plan("kit", { previous }).files[0].action, "none");
  assert.equal(app.inspect().status, "runtime-missing");
  app.runtime();
  assert.equal(app.inspect().status, "configured");
  assert.equal(app.inspect().connection, "unverified");
  assert.equal(app.inspect().hostDiscovery, "unverified");
  assert.deepEqual(app.apply("kit", { previous, remove: true }), {});
  assert.equal(app.read(), null);
});

test("three packages share Gemini settings and remove only their own server, in either order", t => {
  const original = '{\r\n // project policy\r\n "mcp":{"excluded":["legacy"]},"security":{"folderTrust":{"enabled":true}},\r\n "mcpServers":{"my-service":{"command":"my-command","trust":false}}\r\n}\r\n';
  for (const order of [["kit", "ui", "bd"], ["bd", "ui", "kit"]]) {
    const app = fixture(t);
    app.write(original);
    const records = Object.fromEntries(["kit", "ui", "bd"].map(key => [key, app.apply(key)]));
    const remaining = ["my-service", "wl-skills", "wl-skills-ui", "wl-skills-bd"];
    assert.deepEqual(Object.keys(app.settings().mcpServers), remaining);
    for (const key of order) {
      app.apply(key, { previous: records[key], remove: true });
      remaining.splice(remaining.indexOf(records[key][relative].serverKey), 1);
      assert.deepEqual(Object.keys(app.settings().mcpServers), remaining);
      assert.ok(app.read().includes("// project policy\r\n"));
    }
    assert.equal(app.read(), original);
  }
});

test("removing the first owner early leaves no live Gemini servers and preserves an empty user container", t => {
  for (const original of [null, '{"mcpServers":{}}']) {
    const app = fixture(t);
    if (original) app.write(original);
    const kit = app.apply("kit"), ui = app.apply("ui");
    app.apply("kit", { previous: kit, remove: true });
    assert.deepEqual(Object.keys(app.settings().mcpServers), ["wl-skills-ui"]);
    app.apply("ui", { previous: ui, remove: true });
    // The final package never owned a pre-existing container.
    if (original || app.read() !== null) assert.deepEqual(app.settings(), { mcpServers: {} });
  }
});

test("Gemini project server policy is respected on install, update and doctor without editing user lists", t => {
  const app = fixture(t);
  app.runtime();
  const previous = app.apply();
  const { mcpServers } = app.settings();
  for (const [mcp, status] of [
    [{ allowed: [] }, "disabled"],
    [{ allowed: ["other"] }, "disabled"],
    [{ excluded: [" WL-SKILLS "] }, "disabled"],
    [{ allowed: ["wl-skills"], excluded: ["wl-skills"] }, "disabled"],
    [{ allowed: "wl-skills" }, "invalid"],
    [{ excluded: [12] }, "invalid"],
    [{ excluded: ["$TEAM_SERVER"] }, "ambiguous"],
    [false, "invalid"],
  ]) {
    for (const installed of [false, true]) {
      app.write({ mcp, mcpServers: installed ? mcpServers : {} });
      const before = app.read(), prior = installed ? previous : {};
      const result = app.plan("kit", { previous: prior });
      assert.equal(result.files[0].action, "preserve");
      assert.equal(result.files[0].content, before);
      assert.deepEqual(result.records, prior);
      assert.equal(app.inspect().status, status);
      assert.match(app.inspect().reason, /mcp/);
    }
  }
  app.write({ mcp: { allowed: ["  WL-SKILLS  "], excluded: ["wl-skills-ui"] }, mcpServers });
  assert.equal(app.inspect("ui").status, "disabled");
  assert.equal(app.inspect().status, "configured");
  assert.equal(app.plan("kit", { previous }).files[0].action, "none");
  app.apply("kit", { previous, remove: true });
  assert.deepEqual(app.settings().mcp.excluded, ["wl-skills-ui"]);
});

test("conflicting Gemini transports, normalized names and custom permissions never pass as the expected launch", t => {
  const app = fixture(t);
  app.runtime();
  const previous = app.apply();
  const launch = app.settings().mcpServers["wl-skills"];
  for (const [servers, status] of [
    [{ "wl-skills": { ...launch, httpUrl: "https://example.invalid" } }, "different-launch"],
    [{ "wl-skills": { ...launch, trust: true } }, "ambiguous"],
    [{ "wl-skills": { ...launch, includeTools: ["custom"] } }, "ambiguous"],
    [{ "wl-skills": launch, " WL-SKILLS ": { command: "other" } }, "ambiguous"],
    [{ "WL-SKILLS": { command: "custom" } }, "ambiguous"],
  ]) {
    app.write({ mcpServers: servers });
    assert.equal(app.inspect().status, status);
    assert.equal(app.plan("kit", { previous }).files[0].action, "preserve");
    assert.equal(app.plan().files[0].action, "preserve");
  }
  app.write({ mcpServers: { "wl-skills": { ...launch, trust: true } } });
  assert.equal(app.plan("kit", { previous, remove: true }).files[0].action, "preserve");
  app.write({ mcpServers: { "wl-skills": launch } });
  const reference = app.apply();
  assert.equal(reference[relative].owned, false);
  app.apply("kit", { previous: reference, remove: true });
  assert.deepEqual(app.settings().mcpServers["wl-skills"], launch);
});

test("diagnostics for duplicate settings expose positions without echoing other server names", t => {
  const app = fixture(t);
  app.write('{"mcpServers":{"unrelatedPrivateServer":{},"unrelatedPrivateServer":{}}}');
  const problem = app.inspect();
  assert.equal(problem.status, "invalid");
  assert.match(problem.reason, /duplicate JSON key at offset \d+/);
  assert.doesNotMatch(problem.reason, /unrelatedPrivateServer/);
});

test("Gemini settings allow comments but reject trailing commas and duplicate keys without rewriting", t => {
  const app = fixture(t);
  for (const text of ['{ "mcpServers": {}, }', '{"mcp":{"allowed":["wl-skills",]}}', '{"mcpServers":{},"mcpServers":{}}']) {
    app.write(text);
    assert.equal(app.inspect().status, "invalid");
    assert.equal(app.plan().files[0].action, "preserve");
    assert.equal(app.read(), text);
  }
  assert.deepEqual(document('{"mcpServers": {},}', "jsonc", ".mcp.json"), { mcpServers: {} });
});

test("Gemini environment expansion cannot silently change the requested project root", t => {
  const app = fixture(t, "-$TEAM_PATH");
  assert.equal(app.plan().files[0].action, "preserve");
  assert.equal(app.read(), null);
});
