import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import tools from "../lib/flow-template/tools.js";
import integration from "../lib/task-integration.js";
import registry from "../mcp/registry.js";

const repository = path.resolve(import.meta.dirname, "..");
const roots = [];

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-approval-flow-"));
  roots.push(root);
  return root;
}

function writeJson(root, file, value) {
  fs.writeFileSync(path.join(root, file), JSON.stringify(value));
}

function cli(root, ...args) {
  return spawnSync(process.execPath, [path.join(repository, "bin/wl-skills.js"), ...args], {
    cwd: root, encoding: "utf8", timeout: 15000, env: { ...process.env, WL_PROJECT_ROOT: "", WL_TASK_RUN_ID: "" },
  });
}

function mcp(root, method, params) {
  const request = { jsonrpc: "2.0", id: 51, method, params };
  const execution = spawnSync(process.execPath, [path.join(repository, "mcp/server.js")], {
    cwd: root, env: { ...process.env, WL_PROJECT_ROOT: root, WL_TASK_RUN_ID: "" }, encoding: "utf8",
    input: `${JSON.stringify(request)}\n`, timeout: 15000,
  });
  expect(execution.status, execution.stderr).toBe(0);
  return execution.stdout.trim().split("\n").map(line => JSON.parse(line)).find(line => line.id === 51);
}

afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

describe("approval flow CLI and MCP", () => {
  it("generates, validates through stdio and reads the same run in an adopted project", () => {
    const root = project();
    expect(cli(root, "init", "--kit-profile", "wl-jh").status).toBe(0);
    const runId = "approval-demo";
    writeJson(root, "generate.json", { spec: { code: "APPROVAL_DEMO", name: "验收用审批", pattern: "single", steps: [
      { key: "review", name: "审核", approver: { mode: "users", users: ["000001"] } },
    ] } });
    const run = cli(root, "flow", "generate", "--input", "generate.json", "--run-id", runId);
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const generated = JSON.parse(run.stdout);
    expect(generated).toMatchObject({ ok: true, state: "generated", execution: { runId } });
    writeJson(root, "template.json", generated.payload);
    const checked = mcp(root, "tools/call", { name: "wls_flow_validate", arguments: { payloadPath: "template.json", runId } });
    expect(checked.result.structuredContent).toMatchObject({ ok: true, state: "verified" });
    expect(checked.result._meta.wlExecution).toMatchObject({ runId, validationStatus: "passed" });
    const status = cli(root, "status", "--run-id", runId, "--json");
    expect(status.status, status.stderr).toBe(0);
    const records = JSON.parse(status.stdout).tools;
    expect(records.map(tool => tool.tool)).toEqual(expect.arrayContaining(["wls_flow_generate", "wls_flow_validate"]));
    expect(records.find(tool => tool.tool === "wls_flow_generate").checkedFiles).toEqual([expect.objectContaining({ path: "generate.json" })]);
  });

  it("publishes the six approval flow tools and rejects remote operations without project configuration", () => {
    const root = project();
    expect(cli(root, "init", "--kit-profile", "wl-jh").status).toBe(0);
    const listed = mcp(root, "tools/list").result.tools.filter(tool => tool.name.startsWith("wls_flow_"));
    expect(listed.map(tool => tool.name).sort()).toEqual(["wls_flow_change", "wls_flow_diff", "wls_flow_generate", "wls_flow_plan", "wls_flow_query", "wls_flow_validate"]);
    expect(listed.find(tool => tool.name === "wls_flow_change")._meta.wl.businessReadOnly).toBe(false);
    const query = listed.find(tool => tool.name === "wls_flow_query");
    expect(query.inputSchema.properties).toMatchObject({ page: { maximum: 1000 }, size: { maximum: 20 }, mode: { enum: ["list", "detail", "export", "map"] } });
    expect(query.inputSchema.properties.probes.items.enum).toContain("rpc-query");
    const result = mcp(root, "tools/call", { name: "wls_flow_query", arguments: { operation: "query", mode: "list" } });
    expect(result.result.isError).toBe(true);
  });

  it("shows approval flow help and preserves the missing-connection cause in CLI JSON", () => {
    const root = project();
    const help = cli(root, "flow", "--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/计划管理：plan-status/);
    expect(help.stdout).toContain("canvas-save");
    expect(fs.readdirSync(root)).toEqual([]);
    writeJson(root, "query.json", { mode: "list" });
    const result = cli(root, "flow", "query", "--input", "query.json");
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ state: "blocked", message: expect.stringContaining("kit-sync.local.json") });
  });

  it("invalidates earlier flow evidence when its project connection changes", () => {
    const root = project();
    const config = ".wl-skills/config/kit-sync.local.json";
    fs.mkdirSync(path.dirname(path.join(root, config)), { recursive: true });
    writeJson(root, config, { environment: "dev" });
    const desc = registry.HANDLERS.wls_flow_query;
    const runId = "flow-evidence-connection";
    const execution = integration.beginMcpTool(desc, { operation: "query", runId }, { root });
    const receipt = integration.finishMcpTool(execution, desc, { structuredContent: { ok: true, state: "completed", count: 0, items: [] } });
    const record = JSON.parse(fs.readFileSync(path.join(root, receipt.receiptPath), "utf8"));
    expect(record.ruleSnapshot.targets.some(file => file.endsWith("flow-template-service.js"))).toBe(true);
    expect(record.configSnapshot.files).toContainEqual(expect.objectContaining({ path: config }));
    const status = () => JSON.parse(cli(root, "status", "--run-id", runId, "--json").stdout);
    expect(status().stale).toBe(false);
    writeJson(root, config, { environment: "sit" });
    expect(status().stale).toBe(true);
  });

  it("keeps successful remote readback in task evidence when the local flow plan archive failed", () => {
    const root = project();
    expect(cli(root, "init", "--kit-profile", "wl-jh").status).toBe(0);
    const desc = registry.HANDLERS.wls_flow_change;
    const planHash = "a".repeat(64);
    const execution = integration.beginMcpTool(desc, { operation: "activate", confirmApply: true, planHash, runId: "flow-receipt-partial" }, { root });
    const receipt = integration.finishMcpTool(execution, desc, { isError: true, structuredContent: {
      ok: false, state: "receipt-unavailable", mode: "apply", planHash, writeApplied: true, receiptSaved: false,
      verification: { checked: true, passed: true },
    } });
    expect(receipt).toMatchObject({ executionStatus: "failed", backend: { apply: "passed", postverify: "passed" } });
  });

  it("rejects write authorization in request JSON, conflicting flags and path escapes", () => {
    const root = project();
    writeJson(root, "request.json", { confirmApply: true });
    for (const args of [[], ["--confirm"], ["--dry-run", "--confirm", "--plan-hash", "a".repeat(64)]]) {
      const result = cli(root, "flow", "import", "--input", "request.json", ...args);
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, state: "blocked" });
    }
    const outside = project();
    writeJson(outside, "foreign.json", {});
    fs.symlinkSync(path.join(outside, "foreign.json"), path.join(root, "link.json"));
    expect(() => tools.readFlowInput({ payloadPath: "link.json" }, "payload", { root })).toThrow(/路径越界/);
    expect(() => tools.readFlowInput({ payloadPath: "link.json", payload: {} }, "payload", { root })).toThrow(/只能提供一个/);
  });

  it("reports exact JSON Pointer paths and caps the displayed diff without hiding the change count", () => {
    const changed = tools.compareFlowJson({ "a/b": { "key~1": "old" } }, { "a/b": { "key~1": "new" } });
    expect(changed.differences).toEqual([{ path: "/a~1b/key~01", type: "replace", before: "old", after: "new" }]);
    const many = tools.compareFlowJson([], Array.from({ length: 120 }, (_, index) => index));
    expect(many).toMatchObject({ count: 120, truncated: true });
    expect(many.differences).toHaveLength(100);
  });
});
