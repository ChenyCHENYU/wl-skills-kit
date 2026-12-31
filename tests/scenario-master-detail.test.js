import { stripTypeScriptTypes } from "node:module";
import { expect, test, vi } from "vitest";
import { compileScenario, scenarioGenerationGaps, verifyScenarioRender } from "../lib/scenario-compiler.js";
import { extractScenario } from "../lib/scenario-extract.js";
import { validateSpecContractAlignment } from "../lib/page-spec.js";
import { scenarioFromPageSpec } from "../lib/scenario-fromspec.js";

const relation = { masterField: "orderNo", detailParam: "orderKey", method: "post", trigger: "click" };
const spec = {
  mode: "MASTER_DETAIL", page: "订单", pageId: "ORDER", dir: "src/views/orders",
  tableCid: "order-page", columns: [{ name: "code", label: "编号" }],
  apiConfig: { list: "/orders/query", bottomList: "/orders/lines" },
  subTables: [{ name: "lines", label: "明细", columns: [{ name: "lineNo", label: "行号" }] }],
};

function scenario(linkage) {
  const subTables = linkage ? [{ ...spec.subTables[0], linkage }] : spec.subTables;
  const { doc, errors } = scenarioFromPageSpec({ ...spec, subTables });
  expect(errors).toEqual([]);
  expect(doc.generator).toEqual({ profile: "wl-jh", revision: 4 });
  return doc;
}

function table() {
  return { loading: vi.fn(), closeLoading: vi.fn(), clearSelection: vi.fn() };
}

// 直接运行生成的 data.ts 和 Vue setup，替换外部请求与组件，不在业务项目写页面或跑接口。
function runtime(linkage) {
  const { files } = compileScenario(scenario(linkage));
  const requests = [];
  const getAction = vi.fn();
  const postAction = vi.fn();
  const ElMessage = { error: vi.fn(), warning: vi.fn() };
  class Hook {
    constructor({ page }) {
      this.page = { value: page };
    }
    tableRef = { value: table() };
    summaryRow = {};
    list = { value: [] };
    queryParam = { value: {} };
    create() { return this; }
    resolveData = vi.fn();
    _select() {
      const next = Promise.withResolvers();
      requests.push(next);
      return next.promise;
    }
  }
  const data = stripTypeScriptTypes(files["data.ts"]).replace(/import[^;]+;/g, "").replaceAll("export ", "");
  const setup = files["index.vue"].split('<script setup lang="ts">')[1].split("</script>")[0].replace(/import[^;]+;/g, "");
  let mount;
  const execute = new Function("AbstractPageQueryHook", "RequestMethod", "ElMessage", "getAction", "postAction", "onMounted",
    data + "\n" + setup + "\nreturn { Page, BottomPage, search, select, loadDetail };");
  const page = execute(Hook, { post: "post" }, ElMessage, getAction, postAction, fn => { mount = fn; });
  return { ...page, mount, requests, getAction, postAction, ElMessage };
}

const result = id => ({ data: { records: [{ id }], total: id, summary: { count: id } } });

test("连续主查询后，从表、主表、分页和汇总均属于最后一次查询", async () => {
  const { Page, BottomPage, mount, search, requests, getAction, loadDetail } = runtime();
  const old = mount();
  expect(requests).toHaveLength(1);
  Page.page.value.current = 5;
  const latest = search();
  expect(Page.page.value.current).toBe(1);
  requests[1].resolve(result(2));
  await latest;
  getAction.mockResolvedValueOnce({ data: ["订单二明细"] });
  await loadDetail(Page.list.value[0]);
  expect(getAction).toHaveBeenCalledWith("/orders/lines", { mainId: 2 });
  requests[0].resolve(result(1));
  await old;
  expect(Page.list.value).toEqual([{ id: 2 }]);
  expect(Page.page.value.total).toBe(2);
  expect(Page.summaryRow.value.count).toBe(2);
  expect(Page.resolveData).toHaveBeenCalledOnce();
  expect(Page.tableRef.value.closeLoading).toHaveBeenCalledOnce();
  expect(BottomPage.list.value).toEqual(["订单二明细"]);
});

test("主表翻页会作废旧明细，失败后可重试，旧行点击和过期失败不干扰新请求", async () => {
  const { Page, BottomPage, mount, select, requests, getAction, loadDetail, ElMessage } = runtime();
  const start = mount();
  requests[0].resolve(result(1));
  await start;
  const slow = Promise.withResolvers();
  getAction.mockReturnValueOnce(slow.promise);
  const first = loadDetail({ id: 1 });
  Page.page.value.current = 2;
  const old = select();
  const latest = select();
  requests[1].reject(new Error("过期"));
  await old;
  expect(Page.tableRef.value.closeLoading).toHaveBeenCalledOnce();
  await loadDetail({ id: 1 });
  expect(getAction).toHaveBeenCalledOnce();
  slow.resolve({ data: ["不应回填"] });
  await first;
  expect(BottomPage.list.value).toEqual([]);
  expect(BottomPage.queryParam.value).not.toHaveProperty("mainId");
  requests[2].reject(new Error("当前请求失败"));
  await latest;
  expect(Page.list.value).toEqual([]);
  expect(Page.page.value.total).toBe(0);
  expect(Page.summaryRow.value).toBeUndefined();
  expect(Page.masterPending).toBe(false);
  const malformed = select();
  requests[3].resolve({ data: {} });
  await malformed;
  expect(ElMessage.error).toHaveBeenCalledOnce();
  const retry = select();
  requests[4].resolve(result(3));
  await retry;
  await loadDetail({ id: 1 });
  expect(getAction).toHaveBeenCalledOnce();
  expect(Page.list.value[0].id).toBe(3);
  expect(Page.page.value.current).toBe(2);
});

test("按契约单击、POST、参数映射，保留数字 0，失败可重试，迟到明细不关闭新请求", async () => {
  const { BottomPage, mount, requests, loadDetail, getAction, postAction, ElMessage } = runtime(relation);
  const start = mount();
  requests[0].resolve({ data: { records: [{ orderNo: 0 }, { orderNo: "B" }, {}] } });
  await start;
  const slow = Promise.withResolvers();
  const fast = Promise.withResolvers();
  postAction.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise)
    .mockRejectedValueOnce(new Error("明细加载失败")).mockResolvedValueOnce({ data: ["恢复"] });
  const first = loadDetail({ orderNo: 0 });
  const second = loadDetail({ orderNo: "B" });
  expect(postAction.mock.calls).toEqual([["/orders/lines", { orderKey: 0 }], ["/orders/lines", { orderKey: "B" }]]);
  const closes = BottomPage.tableRef.value.closeLoading.mock.calls.length;
  slow.resolve({ data: [{ id: 0 }] });
  await first;
  expect(BottomPage.tableRef.value.closeLoading).toHaveBeenCalledTimes(closes);
  expect(BottomPage.list.value).toEqual([]);
  fast.resolve({ data: { records: ["B"] } });
  await second;
  expect(BottomPage.list.value).toEqual(["B"]);
  await loadDetail({ orderNo: "B" });
  expect(BottomPage.list.value).toEqual([]);
  await loadDetail({ orderNo: "B" });
  expect(BottomPage.list.value).toEqual(["恢复"]);
  await loadDetail({});
  expect(BottomPage.list.value).toEqual([]);
  expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining("orderNo"));
  expect(getAction).not.toHaveBeenCalled();
});

test("主从配置逐字往返，与其他修订和其他预设隔离", () => {
  const doc = scenario(relation);
  expect(scenarioGenerationGaps(doc)).toEqual([]);
  expect(compileScenario(doc, { profileId: "robot-admin" }).ok).toBe(false);
  expect(compileScenario({ ...doc, pattern: "list" }).ok).toBe(false);
  expect(compileScenario({ ...doc, subTables: [] }).ok).toBe(false);
  expect(scenarioGenerationGaps({ ...doc, generator: { profile: "wl-jh", revision: 3 } }).join()).toContain("linkage");
  const { files } = compileScenario(doc);
  const vueContent = files["index.vue"];
  expect(vueContent).toContain('@row-click="loadDetail"');
  expect(vueContent).toContain(':auto-select="false"');
  for (const event of ["select", "reset", "size-change"]) expect(vueContent).toContain(`@${event}="search"`);
  const dataContent = files["data.ts"];
  const extracted = extractScenario({ dataContent, vueContent, pageSpec: JSON.parse(files["page-spec.json"]) });
  expect(extracted.warnings).toEqual([]);
  const withCustomMethod = dataContent.replace("    queryDef()", "    extraAction() { return 1; }\n    queryDef()");
  expect(extractScenario({ dataContent: withCustomMethod, vueContent }).warnings.join()).toContain("extraAction");
  expect(extracted.doc.subTables[0].linkage).toEqual(relation);
  expect(verifyScenarioRender(extracted.doc, { readFile: key => files[key] }).ok).toBe(true);
  expect(extractScenario({ dataContent, vueContent }).doc.subTables[0].linkage).toEqual(relation);
});

test.each([{ detailParam: "" }, { detailParam: "__proto__" }, { masterField: "row.id" }, { method: "put" }, { trigger: "hover" }])(
  "不完整或不支持的主从声明不会静默按默认参数请求 %j", patch => {
    const doc = scenario();
    doc.subTables = [{ ...doc.subTables[0], linkage: { ...relation, ...patch } }];
    expect(compileScenario(doc).errors.join()).toContain("subTables[0].linkage.");
  },
);

function contracts() {
  return [
    { transport: { externalBasePath: "/orders" },
      operations: { page: { method: "POST", externalPath: "/orders/query", responseModel: "pageResponse" } },
      models: { pageResponse: [{ name: "orderNo" }] } },
    { transport: { externalBasePath: "/orders/lines" },
      extensionOperations: [{ name: "findLines", method: "POST", externalPath: "/orders/lines", requestModel: "lineQuery" }],
      models: { lineQuery: [{ name: "orderKey" }], pageResponse: [{ name: "lineNo" }] } },
  ];
}

function compareContracts(doc, definitions) {
  const { files } = compileScenario(doc);
  const api = definitions.map(item => "```wl-api-contract\n" + JSON.stringify(item) + "\n```").join("\n");
  return validateSpecContractAlignment(JSON.parse(files["page-spec.json"]), api, spec.dir, files["data.ts"]);
}

test("S6 从生成的实际路径对齐主表返回字段和自定义明细请求模型，不误用其他操作的同名字段", () => {
  const doc = scenario(relation);
  const api = contracts();
  expect(compareContracts(doc, api)).toEqual([]);
  api[1].extensionOperations[0].responseModel = "lineResponse";
  api[1].models.lineResponse = [{ name: "lineNo" }];
  api[1].models.pageResponse = [{ name: "otherField" }];
  expect(compareContracts(doc, api)).toEqual([]);
  delete api[1].models.lineResponse;
  expect(compareContracts(doc, api)).toEqual([expect.objectContaining({ level: "warn", text: expect.stringContaining("lineResponse") })]);
  api[1].models.lineResponse = [{ name: "lineNo" }];
  api[0].models.pageResponse = [{ name: "anotherNo" }];
  api[1].models.pageRequest = [{ name: "orderKey" }];
  api[1].models.lineQuery = [{ name: "wrongKey" }];
  const issues = compareContracts(doc, api);
  expect(issues.map(item => item.text)).toEqual([
    expect.stringMatching(/masterField=orderNo.*pageResponse/),
    expect.stringMatching(/detailParam=orderKey.*lineQuery/),
  ]);
  expect(issues.every(item => item.rule === "S6" && item.level === "error")).toBe(true);
});

test("S6 仅阻断有明确证据的请求方法或资源冲突。缺少字段清单时提示待核对", () => {
  const doc = scenario(relation);
  doc.subTables[0].resource = "lines";
  const api = contracts();
  api[1].extensionOperations[0].method = "GET";
  expect(compareContracts(doc, api)).toEqual([expect.objectContaining({ level: "error", text: expect.stringContaining("请求方法") })]);
  api[1].extensionOperations[0].method = "POST";
  delete api[1].models.lineQuery;
  expect(compareContracts(doc, api)).toEqual([expect.objectContaining({ level: "warn", text: expect.stringContaining("待核对") })]);
  doc.subTables[0].resource = "orders";
  expect(compareContracts(doc, contracts())).toEqual([expect.objectContaining({ level: "error", text: expect.stringContaining("不同资源") })]);
  expect(compareContracts(scenario(relation), [])).toEqual([]);
});
