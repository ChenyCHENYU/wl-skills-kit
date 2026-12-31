import { stripTypeScriptTypes, createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { compileScenario, scenarioProjectRequirements, verifyScenarioRender } from "../lib/scenario-compiler.js";
import { extractScenario } from "../lib/scenario-extract.js";
import { scenarioFromPageSpec } from "../lib/scenario-fromspec.js";

const base = {
  mode: "FORM_ROUTE", page: "订单", pageId: "ORD010", dir: "src/views/order", tableCid: "order-1",
  serviceShort: "sale", resourceName: "order",
  formSections: [
    { name: "basic", label: "基本信息", fields: [
      { name: "name", label: "名称", required: true, constraints: { maxLength: 5 }, constraintSource: "api-contract:models.createRequest.name" },
      { name: "status", label: "状态", readonly: true, type: "dict", dictCode: "SALE_STATUS" },
      { name: "preview", label: "预览", contractField: false },
    ] },
    { name: "data", label: "业务数据", fields: [
      { name: "amount", label: "数量", type: "number", required: true, defaultValue: 0,
        constraints: { minimum: 0, maximum: 100, fractionDigits: 2 }, constraintSource: "api-contract:models.createRequest.amount" },
      { name: "remark", label: "备注", constraints: { pattern: "^A" }, constraintSource: "api-contract:models.createRequest.remark" },
    ] },
  ],
};

const record = {
  ...base, mode: "RECORD_FORM", query: [{ name: "batch", label: "批次号" }],
  apiConfig: { getByKey: "/prod/get", saveOrUpdate: "/prod/set" },
  features: { responseMapping: { main: "order", details: "lines" } },
  subTables: [{ name: "goods", label: "物料", columns: [{ name: "weight", label: "重量" }] }],
};
function scenario(spec) {
  const { doc, errors } = scenarioFromPageSpec(spec);
  expect(errors).toEqual([]);
  expect(doc.generator).toEqual({ profile: "wl-jh", revision: 5 });
  return doc;
}

const fixture = process.env.WL_KIT_FORM_PROJECT;
const projectRequire = createRequire(resolve(fixture || ".", "package.json"));
const { ref, computed } = projectRequire("vue");
const rules = fixture ? projectRequire("@robot-admin/form-validate") : {
  SPEC_RULES: { required: vi.fn(), numeric: vi.fn(), maxLength: vi.fn() },
  createSpec: vi.fn(), optional: vi.fn(), toElementRules: vi.fn(), validateRecord: () => Promise.resolve(null),
};

// 执行所生成的真实 composable。指定 WL_KIT_FORM_PROJECT 时再复测宿主 Vue 和校验库。
function runtime(spec = base) {
  const { files } = compileScenario(scenario(spec));
  const deps = {
    ref, computed, onScopeDispose: vi.fn(), onActivated: vi.fn(), onDeactivated: vi.fn(), ...rules, validateRecord: vi.fn(rules.validateRecord),
    postAction: vi.fn(), getAction: vi.fn(), putAction: vi.fn(),
    ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
    ElMessageBox: { confirm: vi.fn().mockResolvedValue("confirm") },
    useRouter: () => ({ back: vi.fn() }), BusLogicDataType: {}, defineColumns: value => value,
  };
  const data = stripTypeScriptTypes(files["data.ts"]).replace(/^import [^;]+;/gm, "").replaceAll("export ", "");
  const execute = new Function(...Object.keys(deps), data + "\nreturn { useEditor, formItems };");
  const { useEditor, formItems } = execute(...Object.values(deps));
  return { ...deps, ...useEditor(), useEditor, formItems };
}

const ok = data => ({ code: 2000, data });
const line = (id, name, revision = 0) => ({ id, name, revision, amount: 0, status: "A", extra: "hidden" });
const result = (id, batch) => ok({ order: { ...line(id, "订单"), batch }, lines: [{ weight: id }] });

test.each([base, record])("修订 5 的 $mode 支持往返与历史核验，预设隔离", spec => {
  const doc = scenario(spec);
  const { files } = compileScenario(doc);
  const io = { readFile: n => files[n] };
  const dataContent = files["data.ts"];
  const vueContent = files["index.vue"];
  expect(vueContent).toContain(':items="formItems"');
  expect(dataContent).toContain('SPEC_RULES.numeric({"fractionDigits":2,"min":0,"max":100}');
  expect(dataContent).toContain('rules: toElementRules(ruleMap["name"])');
  const extracted = extractScenario({ dataContent, vueContent, pageSpec: JSON.parse(files["page-spec.json"]) });
  expect(extracted.warnings).toEqual([]);
  expect(verifyScenarioRender(extracted.doc, io).ok).toBe(true);
  const old = { ...doc, generator: { profile: "wl-jh", revision: 2 } };
  expect(verifyScenarioRender(old, io).ok).toBe(false);
  const previous = compileScenario(old);
  expect(verifyScenarioRender(old, { readFile: n => previous.files[n] }).ok).toBe(true);
  expect(scenarioProjectRequirements(old)).toEqual([]);
  expect(compileScenario(doc, { profileId: "robot-admin" }).ok).toBe(false);
});

test("必填筛选、真实校验依赖与不支持的控件按生成前条件报告", () => {
  const doc = scenario(base);
  doc.formSections[0].fields.push(...Array.from({ length: 6 }, (_, i) => ({ name: "field" + i, label: "选填" + i })));
  const { files } = compileScenario(doc);
  expect(files["index.vue"]).toContain(':items="visibleItems"');
  expect(files["index.vue"]).toContain("useFormRequiredOnly(formItems, formRef)");
  const checks = scenarioProjectRequirements(doc);
  expect(checks.find(c => c.candidates.includes("src/hooks/useFormRequiredOnly.ts"))).toBeDefined();
  const check = checks.find(c => c.label === "@robot-admin/form-validate");
  expect(check.inspect("{}")).toContain("3.4.1");
  expect(check.inspect('{"dependencies":{"@robot-admin/form-validate":"3.4.2"}}')).toBeNull();
  const unsupported = { ...base, formSections: [{ name: "base", label: "基本", fields: [{ name: "date", label: "日期", type: "dateRange" }] }] };
  expect(scenarioFromPageSpec(unsupported).errors.join()).toContain("日期");
  expect(compileScenario({ ...doc, pattern: "list" }).ok).toBe(false);
  expect(compileScenario({ ...scenario(record), subTables: [{ editable: true }] }).errors.join()).toContain("可编辑行");
  expect(compileScenario({ ...scenario(record), query: [{ name: "__proto__", label: "主键" }] }).errors.join()).toContain("业务键");
});

test("编辑按实例隔离，过期详情、错误记录、异常与校验失败均不得提交", async () => {
  const sut = runtime();
  const first = Promise.withResolvers();
  sut.getAction.mockReturnValueOnce(first.promise).mockResolvedValueOnce(ok(line(2, "乙")));
  const slow = sut.loadDetail("A/B");
  expect(sut.getAction).toHaveBeenCalledWith("/sale/order/getById/A%2FB", {});
  await sut.loadDetail("2");
  first.resolve(ok(line(1, "甲")));
  await slow;
  expect(sut.form.value).toEqual({ name: "乙", amount: 0, status: "A" });
  expect(sut.useEditor().form.value).toEqual({ amount: 0 });
  sut.validateRecord.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ field: "name", message: "名称不能为空" });
  await sut.handleSave();
  await sut.handleSave();
  expect(sut.ElMessage.warning).toHaveBeenCalledWith("名称不能为空");
  expect(sut.saving.value).toBe(false);
  sut.getAction.mockResolvedValueOnce(ok(line(9, "错误")));
  await sut.loadDetail("3");
  expect(sut.blocked.value).toBe(true);
  await sut.handleSave();
  await sut.loadDetail(["2", "3"]);
  await sut.handleSave();
  expect(sut.putAction).not.toHaveBeenCalled();
  expect(sut.postAction).not.toHaveBeenCalled();
});

test("异步校验开始即防双击，业务失败恢复输入，新增主键 0 回读失败只重查，下一次只更新", async () => {
  const sut = runtime();
  const valid = Promise.withResolvers();
  const save = Promise.withResolvers();
  sut.form.value = { name: "甲", amount: 0, status: "B", id: 77, revision: 9, preview: "local", extra: 1 };
  sut.validateRecord.mockReturnValueOnce(valid.promise);
  sut.postAction.mockReturnValueOnce(save.promise).mockResolvedValueOnce(ok({ id: 0 }));
  const pending = sut.handleSave();
  await sut.handleSave();
  expect(sut.validateRecord).toHaveBeenCalledOnce();
  valid.resolve(null);
  await Promise.resolve();
  await sut.handleSave();
  expect(sut.postAction).toHaveBeenCalledExactlyOnceWith("/sale/order/save", { name: "甲", amount: 0 });
  save.resolve(ok(false));
  await pending;
  expect(sut.form.value.name).toBe("甲");
  expect(sut.blocked.value).toBe(false);
  sut.getAction.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(ok(line(0, "甲")));
  await sut.handleSave();
  await sut.handleSave();
  expect(sut.getAction).toHaveBeenCalledExactlyOnceWith("/sale/order/getById/0", {});
  expect(sut.postAction).toHaveBeenCalledTimes(2);
  expect(sut.putAction).not.toHaveBeenCalled();
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
  expect(sut.canRefresh.value).toBe(true);
  await sut.refresh();
  sut.form.value = { name: "乙", amount: 0, revision: 8, id: 99 };
  sut.putAction.mockResolvedValueOnce(ok(true));
  sut.getAction.mockResolvedValueOnce(ok(line(0, "乙", 1)));
  await sut.handleSave();
  expect(sut.putAction).toHaveBeenCalledExactlyOnceWith("/sale/order/updateById", { name: "乙", amount: 0, revision: 0, id: 0 });
  expect(sut.ElMessage.success).toHaveBeenCalledOnce();
});

test.each([undefined, ok(null), ok(true), ok({}), ok({ id: [] })])("新增返回异常或丢失编号不会重发 POST %j", async response => {
  const sut = runtime();
  sut.postAction.mockResolvedValueOnce(response);
  sut.form.value.name = "甲";
  await sut.handleSave();
  await sut.handleSave();
  expect(sut.busy.value).toBe(false);
  expect(sut.canRefresh.value).toBe(false);
  expect(sut.recovery.value).toContain("返回列表");
  expect(sut.form.value.name).toBe("甲");
  expect(sut.postAction).toHaveBeenCalledOnce();
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
});

test("实绩保存绑定最后查询的主键，取消和重试不会串单，超时只可重查", async () => {
  const sut = runtime(record);
  const slow = Promise.withResolvers();
  sut.getAction.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(result(2, "B"));
  sut.queryParam.value.batch = "A";
  const first = sut.select();
  sut.queryParam.value.batch = "B";
  await sut.select();
  slow.resolve(result(1, "A"));
  await first;
  expect(sut.bottomTableData.value).toEqual([{ weight: 2 }]);
  sut.queryParam.value.batch = "C";
  await sut.handleSave();
  expect(sut.ElMessageBox.confirm).not.toHaveBeenCalled();
  sut.queryParam.value.batch = "B";
  sut.ElMessageBox.confirm.mockRejectedValueOnce("cancel");
  await sut.handleSave();
  expect(sut.postAction).not.toHaveBeenCalled();
  sut.postAction.mockRejectedValueOnce(new Error("timeout"));
  await sut.handleSave();
  await sut.handleSave();
  expect(sut.postAction).toHaveBeenCalledExactlyOnceWith("/prod/set", { name: "订单", amount: 0, id: 2, batch: "B", revision: 0 });
  expect(sut.busy.value).toBe(false);
  expect(sut.canRefresh.value).toBe(true);
  const updated = result(2, "B");
  updated.data.order.revision = 1;
  sut.getAction.mockResolvedValueOnce(updated);
  await sut.refresh();
  expect(sut.blocked.value).toBe(false);
  sut.reset();
  expect(sut.bottomTableData.value).toEqual([]);
  expect(sut.blocked.value).toBe(true);
});

if (fixture) test("项目真实校验库处理必填、零值、数字精度、格式与立即重试", async () => {
  const sut = runtime();
  await sut.handleSave();
  expect(sut.ElMessage.warning.mock.calls.at(-1)[0]).toContain("名称");
  sut.form.value = { name: "甲", amount: 1.125 };
  await sut.handleSave();
  expect(sut.ElMessage.warning.mock.calls.at(-1)[0]).toContain("数量");
  sut.form.value = { name: "甲", amount: 0, remark: "B" };
  await sut.handleSave();
  expect(sut.ElMessage.warning.mock.calls.at(-1)[0]).toContain("备注");
  expect(sut.postAction).not.toHaveBeenCalled();
  sut.form.value.remark = "A";
  sut.postAction.mockResolvedValueOnce(ok(3));
  sut.getAction.mockResolvedValueOnce(ok({ ...line(3, "甲"), remark: "A" }));
  await sut.handleSave();
  expect(sut.ElMessage.success).toHaveBeenCalledOnce();
});

test("提交中禁止重新读取，回读落后时保留草稿且仅能 GET 复验", async () => {
  const sut = runtime();
  const pending = Promise.withResolvers();
  sut.getAction.mockResolvedValueOnce(ok(line(1, "甲"))).mockResolvedValueOnce(ok(line(1, "甲"))).mockResolvedValueOnce(ok(line(1, "乙", 1)));
  sut.putAction.mockReturnValueOnce(pending.promise);
  await sut.loadDetail("1");
  sut.form.value.name = "乙";
  const save = sut.handleSave();
  await vi.waitFor(() => expect(sut.putAction).toHaveBeenCalledOnce());
  await sut.refresh();
  await sut.loadDetail("2");
  expect(sut.getAction).toHaveBeenCalledOnce();
  pending.resolve(ok(true));
  await save;
  expect(sut.form.value.name).toBe("乙");
  expect(sut.recovery.value).toContain("不一致");
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
  await sut.handleSave();
  await sut.refresh();
  expect(sut.getAction).toHaveBeenCalledTimes(3);
  expect(sut.putAction).toHaveBeenCalledOnce();
  expect(sut.blocked.value).toBe(false);
});

test("卸载后异步校验不得再写入，迟到的保存响应不能触发查询和成功提示", async () => {
  const first = runtime();
  const validation = Promise.withResolvers();
  first.validateRecord.mockReturnValueOnce(validation.promise);
  const validating = first.handleSave();
  first.onScopeDispose.mock.calls[0][0]();
  validation.resolve(null);
  await validating;
  expect(first.postAction).not.toHaveBeenCalled();

  const second = runtime();
  const request = Promise.withResolvers();
  second.form.value.name = "甲";
  second.postAction.mockReturnValueOnce(request.promise);
  const saving = second.handleSave();
  await vi.waitFor(() => expect(second.postAction).toHaveBeenCalledOnce());
  second.onScopeDispose.mock.calls[0][0]();
  request.resolve(ok(1));
  await saving;
  expect(second.getAction).not.toHaveBeenCalled();
  expect(second.ElMessage.success).not.toHaveBeenCalled();
});

const contracted = { ...base, features: { writeResult: { rejectedCodes: [42201], conflictCodes: ["STALE"] } } };

test.each([{ rejectedCodes: [2000] }, { rejectedCodes: [12], conflictCodes: ["12"] }, { conflictCodes: [""] }, { rejectCodes: [5000] }])(
  "回执分类配置冲突或写错字段时明确定位 %j", writeResult => {
    const spec = { ...base, features: { writeResult } };
    expect(scenarioFromPageSpec(spec).errors.join()).toContain("features.writeResult");
  });

test("只有已声明的业务拒绝码及明确的 false 才能修改后重试，校验与拦截器异常分开处理", async () => {
  const sut = runtime(contracted);
  sut.form.value.name = "甲";
  sut.postAction.mockRejectedValueOnce(Object.assign(new Error("拒绝"), { data: { code: "42201" } }))
    .mockResolvedValueOnce(ok(false)).mockResolvedValueOnce({ code: 5000 });
  await sut.handleSave();
  expect(sut.blocked.value).toBe(false);
  expect(sut.form.value.name).toBe("甲");
  await sut.handleSave();
  expect(sut.blocked.value).toBe(false);
  await sut.handleSave();
  expect(sut.blocked.value).toBe(true);
  await sut.loadDetail(undefined);
  await sut.handleSave();
  expect(sut.postAction).toHaveBeenCalledTimes(3);
  expect(sut.form.value.name).toBe("甲");
});

test.each([null, -1, 2.5, "bad", " ", false])("详情 revision 无效必须阻止带错版本提交 %j", async revision => {
  const sut = runtime();
  sut.getAction.mockResolvedValueOnce(ok(line(1, "甲", revision)));
  await sut.loadDetail(1);
  expect(sut.blocked.value).toBe(true);
  await sut.handleSave();
  expect(sut.putAction).not.toHaveBeenCalled();
});

test.each([2, 3, 5])("同值回读仍须核对版本进展和精确回执，复查禁止重写 revision=%i", async revision => {
  const sut = runtime();
  sut.getAction.mockResolvedValueOnce(ok(line(2, "甲", 3)))
    .mockResolvedValueOnce(ok(line(2, "乙", revision))).mockResolvedValueOnce(ok(line(2, "乙", 4)));
  await sut.loadDetail("2");
  sut.form.value.name = "乙";
  sut.putAction.mockResolvedValueOnce(ok({ id: 2, revision: 4 }));
  await sut.handleSave();
  expect(sut.recovery.value).toContain("版本");
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
  await sut.handleSave();
  expect(sut.putAction).toHaveBeenCalledOnce();
  await sut.refresh();
  expect(sut.blocked.value).toBe(false);
  await sut.handleSave();
  expect(sut.putAction).toHaveBeenCalledOnce();
});

test("显式版本冲突需主动确认载入新版本，不得偷偷把草稿套到别人的版本", async () => {
  const sut = runtime(contracted);
  sut.getAction.mockResolvedValueOnce(ok(line(2, "甲", 3))).mockResolvedValueOnce(ok(line(2, "丙", 4)));
  sut.putAction.mockResolvedValueOnce({ code: "STALE" });
  await sut.loadDetail("2");
  sut.form.value.name = "乙";
  await sut.handleSave();
  expect(sut.recovery.value).toContain("冲突");
  await sut.handleSave();
  expect(sut.putAction).toHaveBeenCalledOnce();
  sut.ElMessageBox.confirm.mockRejectedValueOnce("cancel");
  await sut.refresh();
  expect(sut.form.value.name).toBe("乙");
  expect(sut.getAction).toHaveBeenCalledOnce();
  await sut.refresh();
  expect(sut.form.value.name).toBe("丙");
  expect(sut.blocked.value).toBe(false);
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
});

test("查询键与草稿在异步校验和确认中改变必须重校验，不能按旧主键提交", async () => {
  const sut = runtime(record);
  sut.queryParam.value = { batch: "A" };
  sut.getAction.mockResolvedValueOnce(result(1, "A"));
  await sut.select();
  const prompt = Promise.withResolvers();
  sut.ElMessageBox.confirm.mockReturnValueOnce(prompt.promise);
  const save = sut.handleSave();
  await vi.waitFor(() => expect(sut.ElMessageBox.confirm).toHaveBeenCalledOnce());
  sut.queryParam.value.batch = "B";
  prompt.resolve("confirm");
  await save;
  expect(sut.postAction).not.toHaveBeenCalled();
  sut.queryParam.value.batch = "A";
  const second = sut.handleSave();
  sut.form.value.name = "新输入";
  await second;
  expect(sut.postAction).not.toHaveBeenCalled();
  expect(sut.form.value.name).toBe("新输入");
});

test("超时后同业务键查询和重置不得清空待核对状态，回读匹配仅说明当前值相同", async () => {
  const sut = runtime(record);
  sut.queryParam.value = { batch: "A" };
  const old = result(1, "A");
  const current = result(1, "A");
  Object.assign(current.data.order, { revision: 1, name: "乙" });
  sut.getAction.mockResolvedValueOnce(old).mockResolvedValueOnce(old).mockResolvedValueOnce(current);
  await sut.select();
  sut.form.value.name = "乙";
  sut.postAction.mockRejectedValueOnce(new Error("timeout"));
  await sut.handleSave();
  await sut.select();
  sut.reset();
  expect(sut.form.value.name).toBe("乙");
  expect(sut.blocked.value).toBe(true);
  await sut.refresh();
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
  expect(sut.ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining("未收到"));
  expect(sut.blocked.value).toBe(false);
  await sut.handleSave();
  expect(sut.postAction).toHaveBeenCalledOnce();
});

test("提交后用户又修改的控件值保留为下次草稿，底层请求改写载荷也污染不了快照", async () => {
  const sut = runtime();
  sut.getAction.mockResolvedValueOnce(ok(line(2, "甲", 3))).mockResolvedValueOnce(ok(line(2, "乙", 4)));
  await sut.loadDetail("2");
  sut.form.value.name = "乙";
  sut.putAction.mockImplementationOnce(async (_, payload) => {
    payload.name = "改写";
    sut.form.value.name = "新草稿";
    return ok({ id: 2, revision: 4 });
  });
  await sut.handleSave();
  expect(sut.form.value.name).toBe("新草稿");
  expect(sut.blocked.value).toBe(false);
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
});

test("KeepAlive 失活时作废未发出的保存，激活后忽略旧会话回执", async () => {
  const sut = runtime();
  sut.form.value.name = "甲";
  const validate = Promise.withResolvers();
  sut.validateRecord.mockReturnValueOnce(validate.promise);
  const save = sut.handleSave();
  sut.onDeactivated.mock.calls[0][0]();
  sut.onActivated.mock.calls[0][0]();
  validate.resolve(null);
  await save;
  expect(sut.postAction).not.toHaveBeenCalled();
  const sent = Promise.withResolvers();
  sut.postAction.mockReturnValueOnce(sent.promise);
  const next = sut.handleSave();
  await vi.waitFor(() => expect(sut.postAction).toHaveBeenCalledOnce());
  sut.onDeactivated.mock.calls[0][0]();
  sut.onActivated.mock.calls[0][0]();
  sent.resolve(ok(1));
  await next;
  expect(sut.getAction).not.toHaveBeenCalled();
  expect(sut.blocked.value).toBe(true);
});

test("切回缓存页时尚未完成的 PUT 不能被手工重查越过，旧回执不会启动额外读取", async () => {
  const sut = runtime();
  sut.getAction.mockResolvedValueOnce(ok(line(2, "甲", "0"))).mockResolvedValueOnce(ok(line(2, "乙", "1")));
  await sut.loadDetail("2");
  const pending = Promise.withResolvers();
  sut.putAction.mockReturnValueOnce(pending.promise);
  sut.form.value.name = "乙";
  const task = sut.handleSave();
  await vi.waitFor(() => expect(sut.putAction).toHaveBeenCalledOnce());
  sut.onDeactivated.mock.calls[0][0]();
  sut.onActivated.mock.calls[0][0]();
  await sut.refresh();
  await sut.handleSave();
  expect(sut.getAction).toHaveBeenCalledOnce();
  expect(sut.putAction).toHaveBeenCalledOnce();
  pending.resolve(ok(true));
  await task;
  expect(sut.getAction).toHaveBeenCalledOnce();
  await sut.refresh();
  expect(sut.getAction).toHaveBeenCalledTimes(2);
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
  expect(sut.blocked.value).toBe(false);
});

test("未声明版本号的接口可直接校验内容，实绩写入新编号时必须核对回执身份", async () => {
  const sut = runtime(record);
  sut.queryParam.value = { batch: "A" };
  const read = id => ok({ order: { batch: "A", id, name: "乙", amount: 0 }, lines: [] });
  sut.getAction.mockResolvedValueOnce(ok({ order: { batch: "A", name: "甲", amount: 0 } }))
    .mockResolvedValueOnce(read(8)).mockResolvedValueOnce(read(7));
  await sut.select();
  sut.form.value.name = "乙";
  sut.postAction.mockResolvedValueOnce(ok({ id: 7 }));
  await sut.handleSave();
  expect(sut.blocked.value).toBe(true);
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
  await sut.refresh();
  expect(sut.blocked.value).toBe(false);
  await sut.handleSave();
  expect(sut.postAction).toHaveBeenCalledOnce();
});

test("旧记录已带版本但 PUT 未返回版本，回读仍需递增，无需固定加一", async () => {
  const sut = runtime();
  sut.getAction.mockResolvedValueOnce(ok(line(2, "甲", "3"))).mockResolvedValueOnce(ok(line(2, "乙", 3)))
    .mockResolvedValueOnce(ok(line(2, "乙", "15")));
  await sut.loadDetail("2");
  sut.form.value.name = "乙";
  sut.putAction.mockResolvedValueOnce(ok(true));
  await sut.handleSave();
  expect(sut.blocked.value).toBe(true);
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
  await sut.refresh();
  expect(sut.blocked.value).toBe(false);
  await sut.handleSave();
  expect(sut.putAction).toHaveBeenCalledOnce();
});

test.each([0, -1, 2, "1", null])("单条保存影响行数异常不报成功，也不立即重发 %j", async affectedRows => {
  const sut = runtime();
  sut.getAction.mockResolvedValueOnce(ok(line(1, "甲", 1))).mockResolvedValueOnce(ok(line(1, "乙", 2)));
  await sut.loadDetail(1);
  sut.form.value.name = "乙";
  sut.putAction.mockResolvedValueOnce(ok({ affectedRows }));
  await sut.handleSave();
  expect(sut.blocked.value).toBe(true);
  expect(sut.form.value.name).toBe("乙");
  await sut.handleSave();
  await sut.refresh();
  expect(sut.putAction).toHaveBeenCalledTimes(1);
  expect(sut.ElMessage.success).not.toHaveBeenCalled();
});
