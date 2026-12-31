import { describe, expect, it } from "vitest";

const {
  buildBo, generateTemplate, normalizeParams, parseChart, patchDropRecallListens,
  patchEdgeLabels, validateImportPayload,
} = require("../lib/flow-template/model");

const qa = {key: "qa", name: "质量审批", approver: {mode: "users", users: ["EXAMPLE_USER"]}};
const single = () => generateTemplate({code: "DEMO_APPROVE", name: "示例审批", steps: [qa]}).payload;
const approveNode = (payload) => payload.flowTemplateUserTask.find((row) => row.taskType.key === 2);
const text = {key: 3, value: "文本", logicType: "enums"};

describe("approval flow model", () => {
  it("generates deterministic import/chart identities with separate parameters and an inactive template", () => {
    const spec = {code: "DEMO_APPROVE", name: "示例审批", steps: [qa], params: [{code: "itemId", name: "单据编号", type: text}]};
    const first = generateTemplate(spec);
    expect(generateTemplate(spec)).toEqual(first);
    expect(generateTemplate({...spec, seed: "new-scenario"}).payload.flowTemplate.id).not.toBe(first.payload.flowTemplate.id);
    expect(first.payload.flowTemplate.intIsActive).toBe(0);
    expect(first.payload.flowParamTemplate).toBeNull();
    expect(Object.keys(first.payload)).toHaveLength(17);
    expect(first.params[0].tempId).toBe(first.payload.flowTemplate.id);
    expect(validateImportPayload(first.payload)).toMatchObject({ok: true, summary: {nodes: 3, seqs: 2, chartCells: 5}});
  });

  it.each([
    [{mode: "users", users: ["EXAMPLE_USER"]}, 1],
    [{mode: "rpc", rpcId: "900000000001"}, 2],
    [{mode: "api", rpcId: "GET;/sample/findReviewer"}, 3],
    [{mode: "group", groupCode: "qa_group", groupName: "质量部门"}, 4],
    [{mode: "position", positionId: "position_qa"}, 5],
  ])("generates approver mode %j in both chart and relation rows", (approver, number) => {
    const {payload} = generateTemplate({code: "DEMO_MODES", name: "审批来源", steps: [{...qa, approver}]});
    const task = approveNode(payload);
    const person = payload.flowTemplateUserTaskPersons.find((row) => row.taskId === task.id);
    const chart = parseChart(payload).cells.find((row) => row.id === task.id);
    expect(person.approverType.key).toBe(number);
    expect(chart.data.newConfig.persons.approverType).toBe(number);
    expect(validateImportPayload(payload).ok).toBe(true);
    if ([2, 3, 5].includes(number)) expect(chart.data.newConfig.persons.rpcApprovers.listen.type).toBe(5);
  });

  it("expresses sequential and conditional routing with an explicit fallback and parameter contract", () => {
    const spec = {code: "DEMO_BRANCH", name: "质量与仓储", steps: [qa, {...qa, key: "warehouse", name: "仓储审批"}],
      defaultRefuseInterfaceId: "POST;/sample/fail", params: [{code: "priority", name: "优先级", type: text}]};
    const sequential = generateTemplate({...spec, pattern: "sequential"});
    expect(validateImportPayload(sequential.payload).summary).toMatchObject({nodes: 4, seqs: 3});
    const routes = [{to: "qa", label: "优先", condition: {paramCode: "priority", operatorCode: "EQUALS", targetValue: "A"}},
      {to: "warehouse", label: "其他", default: true}];
    const conditional = generateTemplate({...spec, pattern: "conditional", routes});
    expect(conditional.payload.flowTemplateSeq.filter((row) => row.defaultSeq)).toHaveLength(1);
    expect(conditional.payload.flowTemplateSeqCondition).toHaveLength(1);
    expect(buildBo(conditional.payload).bo.seqs.filter((row) => row.conditions.length)).toHaveLength(1);
    expect(() => generateTemplate({...spec, pattern: "conditional", routes, params: []})).toThrow("尚未定义的模板参数");
    expect(() => generateTemplate({...spec, pattern: "sequential", defaultRefuseInterfaceId: null})).toThrow("驳回兜底");
  });

  it("routes conditional alternatives through an explicit common final approver", () => {
    const spec = {code: "DEMO_JOIN", name: "分支合并", pattern: "conditional", join: "final",
      defaultRefuseInterfaceId: "POST;/sample/fail",
      steps: [qa, {...qa, key: "final", name: "最终审批"}],
      routes: [{to: "qa", label: "优先", condition: {paramCode: "priority", operatorCode: "EQUALS", targetValue: "A"}},
        {to: "final", label: "其他", default: true}],
      params: [{code: "priority", name: "优先级", type: text}]};
    const {payload} = generateTemplate(spec);
    const final = payload.flowTemplateUserTask.find((step) => step.strName === "最终审批");
    const incoming = payload.flowTemplateSeq.filter((seq) => seq.targetId === final.id);
    expect(incoming).toHaveLength(2);
    expect(incoming.find((seq) => seq.defaultSeq).priority).toBe(1);
    expect(validateImportPayload(payload).ok).toBe(true);
  });

  it.each([
    ["缺少编码", (p) => { delete p.flowTemplate.strSn; }, /模板头/],
    ["错误节类型", (p) => { p.flowTemplateUserTaskListen = {}; }, /必须为数组/],
    ["损坏画布", (p) => { p.flowTemplateChart[0].chartJson = "{bad"; }, /无法解析/],
    ["重复节点", (p) => { p.flowTemplateUserTask.push(p.flowTemplateUserTask[0]); }, /id 重复/],
    ["外来节点", (p) => { p.flowTemplateUserTask[0].tempId = "other"; }, /不属于当前模板/],
    ["缺少开始节点", (p) => { p.flowTemplateUserTask.shift(); }, /一个开始节点/],
    ["孤儿边", (p) => { p.flowTemplateSeq[0].targetId = "other"; }, /起止节点无效/],
    ["能力归属缺失", (p) => { p.flowTemplateBatchScope.push({id: "example", taskId: "other", tempId: p.flowTemplate.id}); }, /无对应关系行/],
  ])("rejects %s and leaves the input unchanged", (_name, mutate, expected) => {
    const payload = single();
    mutate(payload);
    const previous = structuredClone(payload);
    expect(validateImportPayload(payload)).toMatchObject({ok: false});
    expect(validateImportPayload(payload).errors.join("\n")).toMatch(expected);
    expect(payload).toEqual(previous);
  });

  it("fills only missing compatibility sections when explicitly asked", () => {
    const payload = single();
    delete payload.flowTemplateHierarchyConfig;
    const filled = validateImportPayload(payload, {autoFillHuaxin: true});
    expect(filled).toMatchObject({ok: true, autoFilled: ["flowTemplateHierarchyConfig"]});
    expect(validateImportPayload(payload).ok).toBe(false);
    expect(payload).not.toHaveProperty("flowTemplateHierarchyConfig");
    payload.flowTemplateHierarchyConfig = null;
    expect(validateImportPayload(payload, {autoFillHuaxin: true}).ok).toBe(false);
  });

  it("preserves ordered roles, permissions, batch scope, and node auth in the BO without hierarchy rows", () => {
    const payload = single();
    const taskId = approveNode(payload).id, tempId = payload.flowTemplate.id;
    payload.flowTemplateApprovalPosition.push({id: "position_A", taskId, tempId, orderNo: 1});
    payload.flowTemplateRoleFieldPermission.push({id: "field_A", taskId, tempId, field: "description"});
    payload.flowTemplateBatchScope.push({id: "batch_A", taskId, tempId, scope: 1});
    payload.flowTemplateUserTaskAuth.push({id: "auth_A", taskId, tempId, authType: 1});
    const {bo} = buildBo(payload);
    const record = bo.userTasks.find((row) => row.userTask.id === taskId);
    expect(record.auths[0].id).toBe("auth_A");
    expect(record.capabilityDraft).toMatchObject({orderedPositions: [{id: "position_A"}],
      roleFieldPermissions: [{id: "field_A"}], batchScope: {id: "batch_A"}});
    expect(bo.capabilityDrafts[0]).toEqual(record.capabilityDraft);
    payload.flowTemplateUserTaskAuth[0].taskId = "not-found";
    expect(() => buildBo(payload)).toThrow("无对应关系行");
  });

  it("supports nullable export relation identity through validated foreign keys, preserving strict import checks", () => {
    const payload = single();
    payload.flowTemplateUserTaskPersons[0].tempId = null;
    expect(validateImportPayload(payload).ok).toBe(false);
    expect(buildBo(payload).bo.userTasks[0].persons.tempId).toBeNull();
    payload.flowTemplateUserTaskPersons[0].tempId = "other";
    expect(() => buildBo(payload)).toThrow("不属于当前模板");
  });

  it("synchronizes all three label locations and declines conflicting names", () => {
    const payload = single();
    const {id} = payload.flowTemplateSeq[0];
    const {payload: next, fixed} = patchEdgeLabels(payload, {[id]: "送审"});
    const edge = parseChart(next).cells.find((row) => row.id === id);
    expect(fixed).toEqual([id]);
    expect(next.flowTemplateSeq[0].strName).toBe("送审");
    expect(edge.newConfig.seq.strName).toBe("送审");
    expect(edge.data.newConfig.seq.strName).toBe("送审");
    expect(edge.labels[0].attrs.text.text).toBe("送审");
    expect(payload.flowTemplateSeq[0].strName).toBe("");
    expect(patchEdgeLabels(next, {[id]: "送审"}).skipped).toEqual([id]);
    expect(() => patchEdgeLabels(next, {[id]: "别名"})).toThrow("已有不同标签");
  });

  it("adds and reads back only missing withdraw/drop listeners using enum keys", () => {
    const payload = single();
    const {id} = approveNode(payload);
    const rpc = "POST;/sample/withdraw";
    const first = patchDropRecallListens(payload, rpc, [id]);
    const second = patchDropRecallListens(first.payload, rpc, [id]);
    expect(first.added).toEqual([{taskId: id, type: 4}, {taskId: id, type: 6}]);
    expect(second.existed).toEqual(first.added);
    expect(second.added).toEqual([]);
    expect(second.payload).toEqual(first.payload);
    expect(validateImportPayload(first.payload).ok).toBe(true);
    expect(() => patchDropRecallListens(first.payload, "POST;/different/path", [id])).toThrow("已有不同");
    expect(payload.flowTemplateUserTaskListen).toHaveLength(0);
  });

  it("retains fields during parameter normalization and rejects repeated or foreign rows", () => {
    const row = {code: "item", name: "单据", type: text, field: {javaField: "id", dbField: "ID", cname: "单据编号"}};
    expect(normalizeParams([row], "local_01")).toMatchObject([{...row, sortIndex: 1, tempId: "local_01"}]);
    expect(() => normalizeParams([row, row], "local_01")).toThrow("重复");
    expect(() => normalizeParams([{...row, tempId: "other"}], "local_01")).toThrow("不属于");
  });
});
