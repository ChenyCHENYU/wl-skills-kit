import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createFlowService, PROFILE } = require("../mcp/tools/flow-template-service");
const { generateTemplate, parseChart } = require("../lib/flow-template/model");
const dirs = [];
const config = { profile: PROFILE, environment: "sit", baseUrl: "https://stub.invalid", appNo: "stub-app", allowWrites: true,
  allowDelete: true, allowRpcRegister: true, rpcIdentity: { companyId: "stub-company", userNo: "stub-actor", timeZone: "UTC" } };
const sample = () => generateTemplate({ code: "SYNTHETIC", name: "模拟审批", steps: [{ key: "review", name: "审核", approver: { mode: "users", users: ["stub-operator"] } }] }).payload;
const ok = data => ({ code: 2000, data });
const reply = response => response.structuredContent;

afterEach(() => dirs.splice(0).forEach(directory => rmSync(directory, { recursive: true, force: true })));

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "wl-flow-service-test-"));
  dirs.push(root);
  const state = { exports: null, params: [], rpc: [], writes: [], hit: [], instanceNum: 0, suppressActive: false, transportFail: false };
  const head = () => state.exports?.flowTemplate;
  const reads = {
    "/flow/flowTemplate/getById": () => ({ flowTemplate: { ...head() }, templateParams: state.params, carbonCopyPersons: [], paramType: null, defaultParam: {} }),
    "/flow/flowTemplate/exportJson": () => state.exports,
    "/flow/flowApi/getAllMap": () => ({ chartInfo: state.exports?.flowTemplateChart[0] }),
    "/flow/flowTemplate/list": () => ({ total: head() ? 1 : 0, records: head() ? [{ ...head(), instanceNum: state.instanceNum }] : [] }),
    "/flow/flowRpc/list": () => ({ total: state.rpc.length, records: state.rpc }),
  };
  const mutate = {
    "/flow/flowRpc/save": body => state.rpc.push(structuredClone(body.flowRpc)),
    "/flow/flowTemplate/importJson": body => { state.exports = structuredClone(body); },
    "/flow/flowTemplate/update": body => { state.params = structuredClone(body.paramTemplates); },
    "/flow/flowTemplate/active": () => { if (!state.suppressActive) head().intIsActive = 1; },
    "/flow/flowTemplate/inactive": () => { head().intIsActive = 0; },
    "/flow/flowTemplate/delete": () => { state.exports = null; },
    "/flow/flowTemplate/saveBo": body => {
      state.exports = structuredClone({ ...state.exports,
        flowTemplate: body.info, flowTemplateChart: [body.chart],
        flowTemplateSeq: body.seqs.map(item => item.seq),
        flowTemplateUserTaskListen: body.userTasks.flatMap(item => item.listens.map(listen => listen.listen)),
      });
    },
  };
  async function request(call) {
    const endpoint = new URL(call.route, config.baseUrl).pathname;
    state.hit.push(call);
    if (call.write) {
      state.writes.push(call);
      if (state.transportFail) throw new Error("mock-write-result-lost");
      mutate[endpoint](call.body);
      return ok(null);
    }
    if (!head() && ["/flow/flowTemplate/getById", "/flow/flowTemplate/exportJson"].includes(endpoint)) return { code: 4004 };
    return ok(structuredClone(reads[endpoint]()));
  }
  const service = (scope, planStore) => createFlowService({ root, request, scope: { ...config, ...scope }, planStore });
  const run = input => service().run(input).then(reply);
  async function confirmed(input, extra = {}) {
    const plan = await run(input);
    expect(plan.state, JSON.stringify(plan)).toBe("ready");
    return run({ ...input, ...extra, planHash: plan.planHash, confirmApply: true });
  }
  return { state, service, run, confirmed };
}

async function imported(fixtureInstance) {
  const payload = sample();
  expect((await fixtureInstance.confirmed({ operation: "import", payload })).state).toBe("verified");
  return payload.flowTemplate.id;
}

describe("flow template service simulated platform", () => {
  it("imports on confirmation, rejects duplicates, reads list/detail/export/map, and writes no probes", async () => {
    const f = fixture();
    const id = await imported(f);
    expect((await f.run({ operation: "import", payload: sample() })).state).toBe("blocked");
    const results = await Promise.all(["list", "detail", "export"].map(mode => f.run({ operation: "query", mode, tempId: id })));
    expect(results.every(result => result.ok)).toBe(true);
    expect((await f.run({ operation: "query", mode: "map", tempId: id })).state).toBe("blocked");
    expect((await f.confirmed({ operation: "activate", action: "enable", tempId: id })).state).toBe("verified");
    expect((await f.run({ operation: "query", mode: "map", tempId: id })).ok).toBe(true);
    const before = f.state.writes.length;
    expect((await f.run({ operation: "probe", probes: ["list", "detail", "export", "map", "rpc-query"], tempId: id })).count).toBe(5);
    expect((await f.run({ operation: "probe", probes: ["POST /flow/mutate"] })).state).toBe("blocked");
    expect(f.state.writes).toHaveLength(before);
  });

  it("confirms explicit parameter removals and verifies entire replacement", async () => {
    const f = fixture();
    const tempId = await imported(f);
    const change = { operation: "update-params", tempId, params: [{ code: "label", name: "名称", type: 1, logicValue: "before" }] };
    expect((await f.confirmed(change)).state).toBe("verified");
    const reviewed = await f.run({ ...change, params: [{ ...change.params[0], logicValue: "after" }] });
    expect(reviewed.diff).toMatchObject({
      changed: ["label"], before: { rows: [{ code: "label", logicValue: "before" }] },
      after: { rows: [{ code: "label", logicValue: "after" }] },
    });
    expect(f.state.params[0].logicValue).toBe("before");
    expect((await f.confirmed({ ...change, params: [] })).state).toBe("stale-plan");
    expect(f.state.params).toHaveLength(1);
    expect((await f.confirmed({ ...change, params: [] }, { confirmFullReplace: true })).state).toBe("verified");
    expect(f.state.params).toHaveLength(0);
  });

  it("saves both label locations and patches listeners once", async () => {
    const f = fixture();
    const tempId = await imported(f);
    const edge = f.state.exports.flowTemplateSeq[0].id;
    const label = { operation: "canvas-save", tempId, patch: "edge_labels", labels: { [edge]: "确认路径" } };
    const labelResult = await f.confirmed(label);
    expect(labelResult.state).toBe("verified");
    expect(labelResult.verification.readback.rows).toEqual([{ edgeId: edge, label: "确认路径" }]);
    expect(f.state.exports.flowTemplateSeq[0].strName).toBe("确认路径");
    expect(parseChart(f.state.exports).cells.find(item => item.id === edge).labels).toHaveLength(1);
    const listen = { operation: "canvas-save", tempId, patch: "drop_recall_listens", rpcPath: "POST;/stub/flow/callback" };
    const listenResult = await f.confirmed(listen);
    expect(listenResult.state).toBe("verified");
    expect(listenResult.verification.readback.rows).toEqual([
      { taskId: expect.any(String), type: 4, callback: "POST;/stub/flow/callback" },
      { taskId: expect.any(String), type: 6, callback: "POST;/stub/flow/callback" },
    ]);
    expect((await f.run(listen)).state).toBe("unchanged");
    expect(f.state.exports.flowTemplateUserTaskListen).toHaveLength(2);
  });

  it("keeps bounded identity and graph evidence for oversized exports and pages", async () => {
    const f = fixture();
    const tempId = await imported(f);
    const input = { operation: "query", mode: "export", tempId };
    const small = await f.run(input);
    expect(small.data.flowTemplate.id).toBe(tempId);
    expect(small.data.summary).toMatchObject({ template: { id: tempId, sn: "SYNTHETIC" }, chartCellCount: 5, edgeCount: 2, nodes: { count: 3, omitted: 0 } });
    f.state.exports.flowTemplate.description = "大".repeat(20000);
    f.state.exports.flowTemplateUserTask.push(...Array.from({ length: 15 }, (_, id) => ({ id: `extra-${id}`, strName: "待核节点", taskType: 2 })));
    const large = await f.run(input);
    expect(large.data).toMatchObject({ truncated: true, summary: { template: { id: tempId, sn: "SYNTHETIC" }, chartCellCount: 5, nodes: { count: 18, omitted: 6 } } });
    expect(large.data.summary.nodes.rows).toHaveLength(12);
    expect(large.data.flowTemplate).toBeUndefined();
    const page = await f.run({ operation: "query", mode: "list", size: 1 });
    expect(page).toMatchObject({ count: 1, items: [{ id: tempId, sn: "SYNTHETIC" }], data: { total: 1, size: 1, reduced: true } });
    expect(f.state.writes).toHaveLength(1);
  });

  it("only deletes a verified inactive template with zero instances and checks list afterwards", async () => {
    const f = fixture();
    const tempId = await imported(f);
    f.state.instanceNum = null;
    expect((await f.run({ operation: "delete", tempId })).state).toBe("blocked");
    f.state.instanceNum = 2;
    expect((await f.run({ operation: "delete", tempId })).state).toBe("blocked");
    f.state.instanceNum = 0;
    const result = await f.confirmed({ operation: "delete", tempId });
    expect(result.state).toBe("verified");
    expect(f.state.exports).toBe(null);
  });

  it("registers synthetic RPC, verifies identity, and blocks duplicate paths", async () => {
    const f = fixture();
    const change = { operation: "rpc-register", code: "SYNTHETIC_RPC", name: "模拟 RPC", path: "lb://demo-service/approver" };
    const result = await f.confirmed(change);
    expect(result.state, JSON.stringify(result)).toBe("verified");
    expect(result.verification.endpointRuntime).toBe("unverified");
    expect((await f.run({ operation: "rpc-query", keyword: "SYNTHETIC" })).count).toBe(1);
    expect((await f.run({ ...change, code: "OTHER" })).state).toBe("blocked");
  });

  it("rejects concurrent state drift, cross-operation, cancellation and plan replay", async () => {
    const f = fixture();
    const tempId = await imported(f);
    const change = { operation: "activate", action: "enable", tempId };
    const pending = await f.run(change);
    expect((await f.run({ operation: "plan-status", action: "list" })).count).toBe(2);
    const approved = { ...change, planHash: pending.planHash, confirmApply: true };
    expect(reply(await f.service({ environment: "dev" }).run(approved)).state).toBe("stale-plan");
    expect((await f.run({ ...approved, operation: "delete" })).state).toBe("stale-plan");
    f.state.exports.flowTemplate.strName = "并发变更";
    expect((await f.run(approved)).state).toBe("stale-plan");
    expect((await f.run({ operation: "plan-status", action: "cancel", planHash: pending.planHash })).status).toBe("cancelled");
    const next = await f.run(change);
    const repeated = { ...approved, planHash: next.planHash };
    const results = await Promise.all([f.run(repeated), f.run(repeated)]);
    expect(results.map(result => result.state).sort()).toEqual(["stale-plan", "verified"]);
    expect(f.state.writes).toHaveLength(2);
  });

  it("reports inconsistent readback and lost write response without retrying", async () => {
    const f = fixture();
    const tempId = await imported(f);
    const activate = { operation: "activate", action: "enable", tempId };
    f.state.suppressActive = true;
    const failedReadback = await f.confirmed(activate);
    expect(failedReadback.state).toBe("partial");
    expect(failedReadback.verification).toMatchObject({ checked: true, passed: false, expected: 1, actual: 0 });
    f.state.transportFail = true;
    const plan = await f.run(activate);
    const before = f.state.writes.length;
    const approved = { ...activate, planHash: plan.planHash, confirmApply: true };
    expect((await f.run(approved)).state).toBe("write-unknown");
    expect((await f.run(approved)).state).toBe("stale-plan");
    expect(f.state.writes).toHaveLength(before + 1);
  });

  it.each([
    { failSave: "running", lostResponse: false, outcome: "blocked", writeApplied: false, sends: 0 },
    { failSave: "verified", lostResponse: false, outcome: "receipt-unavailable", writeApplied: true, sends: 1 },
    { failSave: "write-unknown", lostResponse: true, outcome: "write-unknown", writeApplied: null, sends: 1 },
  ])("preserves the observed remote outcome when local save fails at $failSave", async ({ failSave, lostResponse, outcome, writeApplied, sends }) => {
    const f = fixture();
    const tempId = await imported(f);
    const storage = new Map();
    const save = record => {
      if (record.status === failSave) throw new Error("mock-local-disk-failure");
      storage.set(record.planHash, structuredClone(record));
    };
    const service = f.service({}, { read: id => structuredClone(storage.get(id)), create: save, save });
    const request = { operation: "activate", action: "enable", tempId };
    const plan = reply(await service.run(request));
    f.state.transportFail = lostResponse;
    const approved = { ...request, planHash: plan.planHash, confirmApply: true };
    const applied = reply(await service.run(approved));
    expect(applied).toMatchObject({ state: outcome, writeApplied, receiptSaved: false });
    if (writeApplied === true) expect(applied.verification).toMatchObject({ checked: true, passed: true });
    if (sends) expect(reply(await service.run(approved)).state).toBe("stale-plan");
    expect(f.state.writes).toHaveLength(1 + sends);
  });

  it("allows read-only previews and treats legacy GET activation as a write", async () => {
    const f = fixture();
    const tempId = await imported(f);
    const change = { operation: "activate", action: "enable", tempId };
    const readOnly = f.service({ allowWrites: false });
    const readOnlyPlan = reply(await readOnly.run(change));
    expect(readOnlyPlan).toMatchObject({ state: "ready", writeEnabled: false });
    expect(reply(await readOnly.run({ ...change, planHash: readOnlyPlan.planHash, confirmApply: true })).state).toBe("blocked");
    const legacy = f.service({ activationMethod: "GET" });
    const legacyPlan = reply(await legacy.run(change));
    expect(reply(await legacy.run({ ...change, planHash: legacyPlan.planHash, confirmApply: true })).state).toBe("verified");
    expect(f.state.writes.at(-1)).toMatchObject({ method: "GET", write: true });
    expect((await f.confirmed({ ...change, action: "disable" })).state).toBe("verified");
    expect(f.state.exports.flowTemplate.intIsActive).toBe(0);
  });
});
