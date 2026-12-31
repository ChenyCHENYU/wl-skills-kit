import { createHash } from "node:crypto";
import { parse } from "@babel/parser";
import { parse as parseVue, compileScript, compileTemplate } from "@vue/compiler-sfc";
import { test, expect, vi } from "vitest";
import { compileScenario, scenarioGenerationGaps, verifyScenarioRender } from "../lib/scenario-compiler.js";
import { extractScenario } from "../lib/scenario-extract.js";
import { scenarioFromPageSpec } from "../lib/scenario-fromspec.js";

const previous = {
  kind: "wl-scenario", schemaVersion: 1, generator: { profile: "wl-jh", revision: 2 }, renderTrack: "codegen",
  pattern: "master-detail", page: "订单明细", pageId: "ORDER", dir: "src/views/orders",
  serviceShort: "sale", resourceName: "orders", tableCid: "sales-order",
  query: [{ name: "state", label: "状态", type: "select", options: [{ label: "已提交", value: "1" }] }],
  columns: [{ name: "code", label: "编号" }],
  subTables: [{ name: "items", label: "明细", resource: "items", columns: [{ name: "size", label: "尺寸" }] }],
};

function converted(mode = "LIST") {
  const { doc, errors } = scenarioFromPageSpec({
    ...previous, mode, profileId: "orders-api", subTables: mode === "MASTER_DETAIL" ? previous.subTables : [],
    query: [{ name: "sales-state", label: '订单"状态"', type: "select", contractField: false,
      options: [{ label: '已提交"]', value: 0 }, { label: "禁用", value: false }, { label: "外部", value: "0" }] }],
    apiConfig: { list: "/erp/sales/search", ...(mode === "TREE_LIST" ? { tree: "/api/groups/visible/v2" } : {}) },
  });
  expect(errors).toEqual([]);
  return doc;
}

test.each([
  [2, "5dee987e3c4a79f371f34c20b70a49de4465ed3c01b8e9565dba81d826af20e3"],
  [3, "307cea9455218847dd0d626dfca025fd4f156c9402efba752f8c5dfa25bb62d7"],
])("修订 %i 主从表的四个文件保持逐字兼容，不能混用新版回执", (revision, digest) => {
  const pinned = { ...previous, generator: { profile: "wl-jh", revision } };
  const { files } = compileScenario(pinned);
  expect(createHash("sha256").update(JSON.stringify(files)).digest("hex")).toBe(digest);
  const io = { readFile: key => files[key] };
  expect(verifyScenarioRender(pinned, io).ok).toBe(true);
  expect(verifyScenarioRender({ ...previous, generator: { profile: "wl-jh", revision: revision + 1 } }, io).ok).toBe(false);
});

test("旧版直连入口仍复用修订 2 的原始输出，不接收其他项目或新版声明", () => {
  const v2 = require("../profiles/wl-jh/templates/scenario-compiler-v2.cjs");
  const { WL_JH_GENERATOR_V2_MARKER } = require("../lib/scenario-template.js");
  const { files } = v2.compileScenario(previous);
  expect(files).toEqual(compileScenario(previous).files);
  expect(files["index.vue"].startsWith(WL_JH_GENERATOR_V2_MARKER)).toBe(true);
  for (const generator of [{ profile: "robot-admin", revision: 2 }, { profile: "wl-jh", revision: 3 }]) {
    expect(v2.compileScenario({ ...previous, generator }).ok).toBe(false);
  }
});

test.each(["LIST", "TREE_LIST", "MASTER_DETAIL"])("%s 的选择值、接口路径和配置可完整提取并回验", mode => {
  const doc = { ...converted(mode), paginationComponent: "el-pagination" };
  expect(doc.generator.revision).toBe(mode === "MASTER_DETAIL" ? 4 : 3);
  expect(scenarioGenerationGaps(doc)).toEqual([]);
  const { files } = compileScenario(doc);
  const vue = files["index.vue"];
  const data = files["data.ts"];
  const { descriptor, errors } = parseVue(vue);
  expect(errors).toEqual([]);
  const script = compileScript(descriptor, { id: "orders" });
  expect(compileTemplate({ source: descriptor.template.content, filename: "index.vue", id: "orders",
    compilerOptions: { bindingMetadata: script.bindings } }).errors).toEqual([]);
  expect(() => parse(data, { sourceType: "module", plugins: ["typescript"] })).not.toThrow();
  expect(data).toContain('OPTS["sales-stateOptions"]');
  const { doc: extracted } = extractScenario({ dataContent: data, vueContent: vue, pageSpec: JSON.parse(files["page-spec.json"]) });
  expect(extracted.query).toEqual(doc.query);
  expect(extracted.apiConfig).toMatchObject(doc.apiConfig);
  expect(scenarioGenerationGaps(extracted)).toEqual([]);
  expect(verifyScenarioRender(extracted, { readFile: key => files[key] }).issues).toEqual([]);
});

test("旧版下拉选项仍能提取转义内容。旧版数值选项不再被默认为字符串", () => {
  const query = [{ ...previous.query[0], options: [{ label: 'A"]', value: "1" }] }];
  const { files } = compileScenario({ ...previous, query });
  const { doc } = extractScenario({ dataContent: files["data.ts"], vueContent: files["index.vue"] });
  expect(doc.query).toEqual(query);
  query[0].options[0].value = 0;
  expect(scenarioGenerationGaps({ ...previous, query }).join()).toContain("revision 3");
});

test.each([
  [{ deliveryProfile: { method: "GET", size: 0 } }, "deliveryProfile.method"],
  [{ deliveryProfile: { size: 0 } }, "deliveryProfile.size"],
  [{ pageAbbr: "order", tableCid: undefined }, "tableCid"],
  [{ query: [{ name: "state", label: "状态", type: "select" }] }, "options"],
  [{ query: [{ name: "weight", label: "重量", type: "number" }] }, "重量"],
  [{ apiConfig: { list: "/items/list", remove: "/items/delete" }, operations: [{ label: "删除", action: "del" }] }, "{id}"],
  [{ serviceShort: undefined, formSections: [{ name: "required", label: "必填", fields: [{ name: "code", label: "编号" }] }] }, "apiConfig.getById"],
])("渲染前定位不能保真的声明 %j", (patch, reason) => {
  expect(scenarioGenerationGaps({ ...converted(), ...patch }).join()).toContain(reason);
});

test("根据缩写只在转换时分配一次 tableCid，预览、确认和重验共用同一值", () => {
  const { doc } = scenarioFromPageSpec({ ...previous, mode: "LIST", tableCid: undefined, pageAbbr: "ord" });
  expect(doc.tableCid).toMatch(/^ord-[a-z0-9]+$/);
  const { files } = compileScenario(doc);
  expect(verifyScenarioRender(doc, { readFile: key => files[key] }).ok).toBe(true);
});

function revisionThree(mode) {
  return { ...converted(mode), generator: { profile: "wl-jh", revision: 3 } };
}

function generatedDetailRuntime() {
  const { files } = compileScenario(revisionThree("MASTER_DETAIL"));
  const data = files["data.ts"];
  const loader = data.slice(data.indexOf("export function createDetailLoader"), data.indexOf("/** @wl-scenario-subtable:"));
  const getAction = vi.fn();
  const error = vi.fn();
  const create = new Function("getAction", "API_CONFIG", "ElMessage", loader.replace("export ", "").replaceAll(": any", "") + "\nreturn createDetailLoader;")(
    getAction, { bottomList: "/sale/items/queryPage" }, { error },
  );
  const table = { loading: vi.fn(), closeLoading: vi.fn(), clearSelection: vi.fn() };
  const bottom = { list: { value: ["旧明细"] }, queryParam: { value: {} }, tableRef: { value: table } };
  return { ...create(bottom), bottom, table, getAction, error };
}

test("快速切换主表行，迟到数据不覆盖当前订单，旧请求也不能结束新行加载", async () => {
  const { handleRowDblclick, bottom, table, getAction } = generatedDetailRuntime();
  const slow = Promise.withResolvers();
  const fast = Promise.withResolvers();
  getAction.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
  const first = handleRowDblclick({ id: 0 });
  const second = handleRowDblclick({ id: 2 });
  expect(bottom.list.value).toEqual([]);
  expect(getAction.mock.calls.map(([, query]) => query.mainId)).toEqual([0, 2]);
  fast.resolve({ data: { records: ["订单二"] } });
  await second;
  const closes = table.closeLoading.mock.calls.length;
  slow.resolve({ data: ["订单一"] });
  await first;
  expect(bottom.list.value).toEqual(["订单二"]);
  expect(table.closeLoading).toHaveBeenCalledTimes(closes);
});

test("清空和失败均不留旧明细，响应异常提示用户，后续成功可恢复", async () => {
  const { handleRowDblclick, clearDetail, bottom, getAction, error } = generatedDetailRuntime();
  const pending = Promise.withResolvers();
  getAction.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error("请求失败"))
    .mockResolvedValueOnce({ data: {} }).mockResolvedValueOnce({ data: ["已恢复"] });
  const first = handleRowDblclick({ id: 1 });
  clearDetail();
  pending.resolve({ data: ["已清空"] });
  await first;
  expect(bottom.list.value).toEqual([]);
  expect(bottom.queryParam.value).not.toHaveProperty("mainId");
  await handleRowDblclick({ id: 2 });
  expect(bottom.list.value).toEqual([]);
  await handleRowDblclick({ id: 3 });
  expect(error).toHaveBeenCalledOnce();
  await handleRowDblclick({ id: 4 });
  expect(bottom.list.value).toEqual(["已恢复"]);
});

test.each(["LIST", "TREE_LIST", "MASTER_DETAIL"])("修订 3 %s 只发一次首次请求，失败后恢复加载，搜索回第一页", async mode => {
  const { files } = compileScenario(revisionThree(mode));
  const vue = files["index.vue"];
  expect(vue).toContain(':auto-select="false"');
  for (const key of ["select", "reset", "size-change"]) expect(vue).toContain(`@${key}="search"`);
  const script = vue.slice(vue.indexOf("const select = async"), vue.indexOf("</script>"));
  const page = { value: { current: 5 } };
  const closeLoading = vi.fn();
  const select = vi.fn().mockRejectedValueOnce(new Error("请求失败")).mockResolvedValueOnce(null).mockResolvedValueOnce([]);
  const loadTree = vi.fn(async () => undefined);
  const clearDetail = vi.fn();
  let mount;
  const search = new Function("selectRows", "page", "tableRef", "clearDetail", "onMounted", "usePageTree", "queryParam",
    script + "\nreturn search;")(select, page, { value: { closeLoading } }, clearDetail,
    callback => { mount = callback; }, () => ({ loadTree }), {});
  await mount();
  expect(select).toHaveBeenCalledOnce();
  expect(loadTree).toHaveBeenCalledTimes(mode === "TREE_LIST" ? 1 : 0);
  expect(page.value.current).toBe(5);
  await search();
  expect(page.value.current).toBe(1);
  await search();
  expect(closeLoading).toHaveBeenCalledTimes(2);
  expect(clearDetail).toHaveBeenCalledTimes(mode === "MASTER_DETAIL" ? 3 : 0);
});

test("相同树表页面的两个实例加载各自数据，选中节点后只刷新当前实例", async () => {
  const { files } = compileScenario(converted("TREE_LIST"));
  const data = files["data.ts"];
  const source = data.slice(data.indexOf("export function usePageTree"), data.indexOf("export function createPage"));
  const get = vi.fn().mockResolvedValueOnce({ data: ["A"] }).mockResolvedValueOnce({ data: ["B"] });
  const create = new Function("getAction", "API_CONFIG", "ref", source.replace("export ", "")
    .replaceAll(": any", "").replace(": () => Promise<void>", "").replace("<any[]>", "") + "\nreturn usePageTree;")(
    get, { tree: "/api/groups/visible/v2" }, value => ({ value }));
  const query = { value: {} };
  const search = vi.fn();
  const pageA = create(query, search);
  const pageB = create({ value: {} }, vi.fn());
  await Promise.all([pageA.loadTree(), pageB.loadTree()]);
  pageA.handleNodeClick({ id: 0 });
  expect(query.value.treeId).toBe(0);
  expect(search).toHaveBeenCalledOnce();
  expect(pageA.treeData.value).toEqual(["A"]);
  expect(pageB.treeData.value).toEqual(["B"]);
});
