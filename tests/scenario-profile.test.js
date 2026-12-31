import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { compileScenario, scenarioProjectRequirements, verifyScenarioRender } from "../lib/scenario-compiler.js";
import { parse } from "@vue/compiler-sfc";
import { parse as parseScript } from "@babel/parser";

const bin = fileURLToPath(new URL("../bin/wl-skills.js", import.meta.url));

const robot = {
  kind: "wl-scenario",
  schemaVersion: 1,
  generator: { profile: "robot-admin", revision: 2 },
  pattern: "list",
  renderTrack: "codegen",
  page: "用户查询",
  pageId: "ROBOT_USERS",
  dir: "src/views/users",
  componentName: "UserList",
  createdOn: "2026-12-02",
  rowKey: "id",
  query: [{ name: "keyword", label: "用户名", type: "input" }],
  columns: [{ name: "username", label: "用户名" }],
  robotApi: { module: "@/api/users", export: "getUsersApi", rows: ["data", "list"], total: ["data", "total"] },
};

const listApi = `import { getData as read } from "@robot-admin/request-core/axios"
import type { ListParams, UserRow } from "./users.contract"
type Page<T> = { data: { list: T[]; total: number } }
export const getUsersApi = (params: ListParams, signal?: AbortSignal): Promise<Page<UserRow>> => read("/sys/users", { params, signal })
`;
const usersContract = `interface Search { keyword: string; status: number }
export interface ListParams extends Partial<Search> { page: number; pageSize: number }
export interface UserRow { id: string; username: string; email?: string; tags: string[] }
`;
const latestRequest = `export const useLatestRequest = () => {
  const run = (request: (signal: AbortSignal) => Promise<unknown>) => request(new AbortController().signal);
  return { loading: { value: false }, run };
}`;

const robotV3 = { ...robot, generator: { profile: "robot-admin", revision: 3 }, createdOn: "2026-12-09 14:30:00" };
const example = JSON.parse(readFileSync(new URL("../profiles/robot-admin/templates/list.scenario.example.json", import.meta.url), "utf8"));
const { autoImportDeclaration, componentDeclaration } = require("./fixtures/robot-declarations.cjs");

const legacy = {
  kind: "wl-scenario",
  schemaVersion: 1,
  pattern: "list",
  renderTrack: "codegen",
  page: "用户查询",
  pageId: "WL_USERS",
  dir: "src/views/users",
  serviceShort: "sys",
  resourceName: "users",
  tableCid: "sys-users",
  columns: [{ name: "username", label: "用户名" }],
};

it("RobotAdmin 使用项目 API 和 C_Table；逐字节验证由历史生成器决定", () => {
  const { files } = compileScenario(robot, { profileId: "robot-admin" });
  expect(files["index.vue"]).toContain("<C_Table");
  expect(Object.values(files).join("\n")).not.toMatch(/BaseTable|jh-pagination|@jhlc/);
  expect(files["useList.ts"]).toContain("useLatestRequest");
  expect(files["useList.ts"]).toContain('response["data"]["total"]');
  expect(files["data.ts"]).toContain("StrictTableColumn<Row>");
  expect(files["data.ts"]).toContain("Partial<Omit<Parameters<typeof fetchList>[0], 'page' | 'pageSize'>>");
  expect(files["data.ts"]).toContain('"id" satisfies StableRowKey');
  expect(files["data.ts"]).toContain('"keyword": ""\n} satisfies SearchFilters');
  expect(verifyScenarioRender(robot, { readFile: name => files[name] }).ok).toBe(true);
  expect(verifyScenarioRender(robot, { readFile: name => files[name] + " " }).issues).toHaveLength(3);
  expect(compileScenario(legacy, { profileId: "robot-admin" }).ok).toBe(false);
  expect(compileScenario(robot, { profileId: "wl-jh" }).ok).toBe(false);
  expect(compileScenario(robot, { profileId: "common" }).ok).toBe(false);
});

it("新版加强行键类型且保留 RobotAdmin 旧生成器产物", () => {
  const previous = { ...robot, generator: { profile: "robot-admin", revision: 1 } };
  const { files } = compileScenario(previous);
  expect(files["data.ts"]).toContain('"id" satisfies keyof Row');
  expect(files["data.ts"]).not.toContain("StableRowKey");
  expect(verifyScenarioRender(previous, { readFile: name => files[name] }).ok).toBe(true);
  expect(verifyScenarioRender(robot, { readFile: name => files[name] }).issues.map(issue => issue.file)).toEqual(["data.ts"]);
});

it("RobotAdmin 修订 1 和 2 的历史产物保持发布前的逐字节摘要", () => {
  const dataDigests = [
    "c2d2879f15d71b65a819b19bc3d82731b5ca767f1953d46fbace0759ccec917b",
    "2ffc6961b8a7f48a4ac76ab7aebdc99343ae21e60c7105086ccadc615360eb3a",
  ];
  for (const [index, hash] of dataDigests.entries()) {
    const previous = { ...example, createdOn: "2026-12-02", generator: { profile: "robot-admin", revision: index + 1 } };
    const { files } = compileScenario(previous);
    expect(Object.fromEntries(Object.entries(files).map(([file, contents]) => [file, createHash("sha256").update(contents).digest("hex")]))).toEqual({
      "index.vue": "db96f4ecf9c011d5103008b0ac40438fc84a0e4baeb824faa97bd0ecd4a5449c",
      "data.ts": hash,
      "useList.ts": "aaf988591240a89aaf83c08a9d93389d9e3b2ef8bf35c6a9ab6f4118830ae1f1",
    });
  }
});

it("保留修订 3 的三份历史产物，组件选项从 RobotAdmin 修订 4 起生效", () => {
  const previous = { ...example, generator: { profile: "robot-admin", revision: 3 } };
  const { files } = compileScenario(previous);
  expect(Object.fromEntries(Object.entries(files).map(([file, content]) => [file, createHash("sha256").update(content).digest("hex")]))).toEqual({
    "index.vue": "bfbb9f6c64d6e96da0777e9b53612d90f6790455f078f568d894e9a554c56b2e",
    "data.ts": "f8b98c2c133378587b756106bfccd3768a393b3154cb83b13ea717b99759d80c",
    "useList.ts": "ace3a09b9f2758148cf1cdc8208b3a18619a9ed9a636494e648904dd044af194",
  });
  for (const doc of [previous, legacy]) expect(compileScenario({ ...doc, tableComponent: "MachTable" }).ok).toBe(false);
  expect(compileScenario({ ...example, tableComponent: "unknown" }).ok).toBe(false);
  expect(compileScenario({ ...example, generator: { ...example.generator, tableComponent: "MachTable" } }).ok).toBe(false);
});

it.each(["C_Table", "MachTable"])("修订 4 生成 %s 列表，保留真实根节点、离线图标和独立分页协议", tableComponent => {
  const doc = { ...example, tableComponent };
  const { files } = compileScenario(doc);
  const snapshot = tableComponent === "C_Table" ? "b99bbecaca48ea1502f2ac746d2447a16f6f0983bd06f49e5c508a96b60975e0"
    : "b24c5f591b34f719dc3671dae1529b3968198c136a497e609c80ca10b3a4c00f";
  expect(createHash("sha256").update(JSON.stringify(files)).digest("hex")).toBe(snapshot);
  const vue = files["index.vue"];
  const controller = files["useList.ts"];
  expect(parse(vue).errors).toEqual([]);
  expect(vue).toContain("<section>");
  expect(vue.match(/<NIcon /gu)).toHaveLength(3);
  expect(vue).not.toMatch(/material-symbols|C_Icon/);
  expect(controller).toContain("useLatestRequest()");
  expect(verifyScenarioRender(doc, { readFile: name => files[name] }).ok).toBe(true);
  if (tableComponent === "C_Table") {
    expect(compileScenario(example).files).toEqual(files);
    expect(vue).toContain("@pagination-change=");
    expect(Object.values(files).join("")).not.toMatch(/MachTable|mach-table-vue/);
  } else {
    expect(vue).toContain("AsyncMachTable as MachTable");
    expect(vue).toContain("@pagination-changed=");
    expect(vue).toContain("mode: 'server'");
    expect(controller).toContain("event.source === 'options'");
    expect(files["data.ts"]).toContain("field: keyof Row");
    expect(Object.values(files).join("")).not.toMatch(/C_Table|BaseTable|StrictTableColumn|jh-pagination/);
    expect(verifyScenarioRender(example, { readFile: name => files[name] }).ok).toBe(false);
  }
});

const detail = JSON.parse(readFileSync(new URL("../profiles/robot-admin/templates/list-detail.scenario.example.json", import.meta.url), "utf8"));
it.each(["C_Table", "MachTable"])("修订 5 使用 %s 真实操作入口，抽屉只展示已声明字段", tableComponent => {
  const doc = { ...detail, tableComponent };
  const { files } = compileScenario(doc, { profileId: "robot-admin" });
  const vue = files["index.vue"];
  expect(parse(vue).errors).toEqual([]);
  expect(vue).toContain("selectedRow[item.name] ?? '—'");
  expect(vue).not.toMatch(/v-html|:actions=/);
  expect(files["useList.ts"]).toContain("onDeactivated(closeDetail)");
  expect(files["useList.ts"]).toContain("response['data']['pageSize'] !== pageSize.value");
  if (tableComponent === "C_Table") expect(vue).toContain(':config="{ actions, pagination:');
  else expect(files["data.ts"]).toContain("const action: VueColDef<Row>");
  expect(verifyScenarioRender(doc, { readFile: name => files[name] }).ok).toBe(true);
  expect(verifyScenarioRender({ ...doc, detailFields: doc.detailFields.slice(1) }, { readFile: name => files[name] }).ok).toBe(false);
  for (const profileId of ["common", "wl-jh"]) expect(compileScenario(doc, { profileId }).ok).toBe(false);
});

it("拒绝旧场景夹带详情、空白或重复字段、单边分页映射和操作列冲突", () => {
  for (const patch of [{ pattern: "list" }, { detailFields: [] }, { detailFields: [null] }, { detailFields: [...detail.detailFields, ...detail.detailFields] },
    { columns: [{ name: "_actions", label: "占用" }] }, { robotApi: { ...detail.robotApi, pageSize: undefined } }]) {
    expect(compileScenario({ ...detail, ...patch }).ok).toBe(false);
  }
  expect(compileScenario({ ...example, detailFields: detail.detailFields }).ok).toBe(false);
  expect(compileScenario({ ...detail, robotApi: { ...detail.robotApi, page: detail.robotApi.total } }).errors.join(" ")).toContain("同一路径");
});

it("按项目契约核对详情字段、分页回显和抽屉组件绑定", () => {
  const doc = { ...detail, columns: robot.columns, robotApi: robot.robotApi };
  const inspect = (name, api = robot.robotApi, source = listApi) => {
    const [read] = scenarioProjectRequirements({ ...doc, detailFields: [{ name, label: "展示" }], robotApi: api });
    return read.inspect(source, "src/api/users.ts", () => usersContract);
  };
  expect(inspect("email")).toBeNull();
  const adapt = extra => inspect("id", robot.robotApi, listApi.replace("{ params, signal }",
    `{ params: { page: params.page, pageSize: params.pageSize${extra} }, signal }`));
  expect(adapt("")).toContain("筛选字段 keyword");
  expect(adapt(", keyword: ''")).toContain("筛选字段 keyword");
  expect(adapt(", keyword: params.keyword?.trim()")).toBeNull();
  expect(adapt(", keyword: `*${params.keyword}*`")).toBeNull();
  expect(adapt(", search: params.keyword")).toBeNull();
  for (const name of ["missing", "tags"]) expect(inspect(name)).toContain("详情字段 " + name);
  const api = { ...robot.robotApi, page: ["data", "page"], pageSize: ["data", "pageSize"] };
  expect(inspect("id", api)).toContain("robotApi.page");
  expect(inspect("id", api, listApi.replace("total: number", "total: number; page: number; pageSize: number"))).toBeNull();
  const [, , globals, components] = scenarioProjectRequirements(doc);
  expect(globals.inspect(autoImportDeclaration, "auto-imports.d.ts")).toBeNull();
  expect(components.inspect(componentDeclaration.replace("NDrawer:", "MyDrawer:"), "components.d.ts")).toContain("缺少 NDrawer");
});

it("RobotAdmin 窄构建仅从已启用的官方 Volar 声明补全缺少的 Naive 组件，不覆盖项目绑定", () => {
  const root = mkdtempSync(path.join(tmpdir(), "wl-naive-declarations-"));
  try {
    const [, , , components] = scenarioProjectRequirements(detail, { projectRoot: root });
    const narrow = componentDeclaration.replace(/^ +N.+$/gmu, "");
    const file = path.join(root, "node_modules/naive-ui/volar.d.ts");
    mkdirSync(path.dirname(file), { recursive: true });
    const volar = componentDeclaration.replaceAll("typeof import('naive-ui')", "(typeof import('naive-ui'))");
    const inspect = (source = narrow, entry = "import 'naive-ui/volar'") => components.inspect(source, "components.d.ts",
      name => name === "src/types/naive-ui.d.ts" ? entry : JSON.stringify({ dependencies: { "naive-ui": "2" } }));
    expect(inspect()).toContain("缺少 NDrawer");
    writeFileSync(file, volar);
    expect(inspect()).toBeNull();
    expect(inspect(narrow, "// import 'naive-ui/volar'")).toContain("缺少 NDrawer");
    expect(inspect(narrow.replace("C_Table:", "NDrawer: typeof import('custom')['NDrawer']\n    C_Table:"))).toContain("custom");
    expect(inspect(narrow.replace("C_Table:", "Missing:"))).toContain("缺少 C_Table");
    writeFileSync(file, volar.replace("['NDrawer']", "['NDialog']"));
    expect(inspect()).toContain("NDialog");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("RobotAdmin 修订 3 使用真实自动导入、语义图标和可重现的完整文件头", () => {
  const page = "用户 '名称' \"引号\" \\ 路径\u2028换行 </script>";
  const doc = { ...robotV3, page, author: "A --> </template> /* */\nB" };
  const { files } = compileScenario(doc);
  const view = files["index.vue"];
  const parsed = parse(view);
  expect(parsed.errors).toEqual([]);
  expect(view.match(/-->/g)).toHaveLength(1);
  expect(view).toContain("defineOptions({ name: 'UserList' })");
  expect(view).toMatch(/<NButton\s+attr-type="submit"\s+type="primary"\s*>/u);
  expect(view.match(/<template #icon>/g)).toHaveLength(3);
  expect(view.match(/aria-hidden="true"/g)).toHaveLength(3);
  for (const [action, icon] of [["查询", "search"], ["重置", "restart-alt"], ["重试", "refresh"]]) {
    expect(view).toContain(`name="material-symbols:${icon}"`);
    expect(view).toContain(action);
  }
  const { program } = parseScript(files["data.ts"], { plugins: ["typescript"], sourceType: "module" });
  const title = program.body.find(node => node.declaration?.declarations?.[0]?.id.name === "title");
  expect(title.declaration.declarations[0].init.value).toBe(page);
  expect(files["data.ts"]).toContain("'id' satisfies StableRowKey");
  expect(files["useList.ts"]).not.toMatch(/from 'vue'|from '.*useLatestRequest'/);
  expect(files["useList.ts"]).toContain("const { loading, run } = useLatestRequest()");
  expect(files["useList.ts"]).toContain("rowKey, type Row } from './data'");
  for (const [file, text] of Object.entries(files)) {
    expect(text).toContain("@Date: 2026-12-09 14:30:00");
    expect(text).toContain("@LastEditors: A");
    expect(text).toContain("@LastEditTime: 2026-12-09 14:30:00");
    expect(text).toContain(`@FilePath: \\src\\views\\users\\${file}`);
    expect(text).toContain("Copyright (c) 2026 by CHENY");
  }
  expect(verifyScenarioRender(doc, { readFile: name => files[name] }).ok).toBe(true);
  expect(verifyScenarioRender(doc, { readFile: name => files[name] }, { outputDir: "src/views/other" }).errors).toEqual([
    expect.stringContaining("与场景 dir"),
  ]);
  expect(compileScenario({ ...doc, createdOn: "2026-02-29 10:00:00" }).ok).toBe(false);
  expect(compileScenario({ ...doc, createdOn: "2026-12-09 24:00:00" }).ok).toBe(false);
  expect(compileScenario({ ...doc, createdOn: "2026-12-09" }).ok).toBe(false);
  expect(compileScenario({ ...doc, dir: "src/views/../outside" }).ok).toBe(false);
});

it("RobotAdmin 修订 3 检查实际模板声明，按场景区分筛选组件", () => {
  const [, , globals, components] = scenarioProjectRequirements(robotV3, { profileId: "robot-admin" });
  expect(globals.inspect(autoImportDeclaration, "auto-imports.d.ts")).toBeNull();
  expect(globals.inspect(autoImportDeclaration.replace("const ref:", "// const ref:"), "auto-imports.d.ts")).toContain("缺少 ref");
  expect(globals.inspect(autoImportDeclaration.replace("declare global {", "declare module 'global' {"), "auto-imports.d.ts")).toContain("缺少 onMounted");
  expect(components.inspect(componentDeclaration, "components.d.ts")).toBeNull();
  const withoutInput = autoImportDeclaration.replace("NInput:", "NDatePicker:");
  expect(globals.inspect(withoutInput, "auto-imports.d.ts")).toContain("缺少 NInput");
  const bare = scenarioProjectRequirements({ ...robotV3, query: [] }, { profileId: "robot-admin" });
  expect(bare[2].inspect(withoutInput, "auto-imports.d.ts")).toBeNull();
});

it("RobotAdmin 核实同名组件的实际来源和具名导出，无法确认时保留缺口", () => {
  const [, , globals, components] = scenarioProjectRequirements(robotV3);
  const inspect = source => components.inspect(source, "components.d.ts");
  expect(inspect(componentDeclaration.replace("naive-ui-components/C_Table", "naive-ui-components"))).toBeNull();
  expect(inspect(componentDeclaration.replace("['C_Table']", "['C_Form']"))).toContain("C_Form");
  expect(inspect(componentDeclaration.replace(/C_Table: .+/u, "C_Table: unknown"))).toContain("无法确认");
  expect(inspect(componentDeclaration.replace(/C_Table: .+/u, "C_Table: typeof import('./Custom.vue')['default']"))).toContain("Custom.vue");
  expect(globals.inspect(autoImportDeclaration.replace("naive-ui", "custom-ui"), "auto-imports.d.ts")).toContain("NAlert");
  expect(globals.inspect(autoImportDeclaration.replace(".ref", "['ref']").replace("../composables", "@/composables"), "auto-imports.d.ts")).toBeNull();
});

it("RobotAdmin 阻断不受支持的模板、自定义操作和缺少接口映射", () => {
  expect(compileScenario({ ...robot, pattern: "master-detail" }).errors).toContain("RobotAdmin 生成器支持 list/codegen 普通查询列表");
  expect(compileScenario({ ...robot, operations: [{ label: "移除" }] }).errors).toContain("RobotAdmin 普通查询列表暂未实现 operations");
  expect(compileScenario({ ...robot, robotApi: { ...robot.robotApi, module: "@/api/../../outside" } }).ok).toBe(false);
  expect(compileScenario({ ...robot, generator: { profile: "robot-admin", revision: 999 } }).ok).toBe(false);
  expect(compileScenario({ ...robot, pageSzie: 40 }).errors).toEqual(expect.arrayContaining([expect.stringContaining("pageSzie")]));
  expect(compileScenario({ ...robot, robotApi: { ...robot.robotApi, totla: [] } }).errors).toEqual(expect.arrayContaining([expect.stringContaining("totla")]));
});

it("RobotAdmin 仅接入可核实分页和取消行为的现有 GET 函数", () => {
  const [api, request] = scenarioProjectRequirements(robot, { profileId: "robot-admin" });
  const inspect = source => api.inspect(source, "src/api/users.ts", file => file === "src/api/users.contract.ts" ? usersContract : null);
  expect(inspect(listApi)).toBeNull();
  expect(inspect(listApi.replace("getUsersApi", "getAnotherApi"))).toContain("getUsersApi");
  expect(inspect(listApi.replace("getData as read", "postData as read"))).toContain("非 GET");
  expect(inspect(listApi.replace("{ params, signal }", "{ params }"))).toContain("未将 AbortSignal");
  expect(inspect(listApi.replace("{ params, signal }", "{ params: { signal } }"))).toContain("未将 AbortSignal");
  expect(inspect(listApi.replace("{ params, signal }", "{ signal }"))).toContain("未将分页参数");
  expect(inspect(listApi.replace("{ params, signal }", "{ params: { list: params }, signal }"))).toContain("未将分页参数");
  expect(inspect(listApi.replace("{ params, signal }", "{ params: { page: params.page, pageSize: 20 }, signal }"))).toContain("未将分页参数");
  expect(inspect(listApi.replace("{ params, signal }", "{ params: { page: params.page, pageSize: params.pageSize }, signal }"))).toBeNull();
  expect(inspect(listApi.replace('=> read("/sys/users", { params, signal })',
    '=> { read("/sys/users", { params }); return read("/sys/users/meta", { signal }); }'))).toContain("同一个 getData 调用");
  expect(inspect(listApi.replace('=> read("/sys/users", { params, signal })',
    '=> { const options = { params: { ...params }, signal }; return read("/sys/users", options) }'))).toBeNull();
  expect(inspect(listApi.replace('=> read("/sys/users", { params, signal })',
    '=> { const result = await read("/sys/users", { params, signal }); return result; }').replace('= (params:', '= async (params:'))).toBeNull();
  expect(inspect(listApi.replace('=> read("/sys/users", { params, signal })',
    '=> { read("/sys/users", { params, signal }); return mockList(); }'))).toContain("核对实际 return");
  expect(inspect(listApi.replace('=> read("/sys/users", { params, signal })',
    '=> { let result = read("/sys/users", { params, signal }); result = mockList(); return result; }'))).toContain("核对实际 return");
  expect(inspect(listApi.replace('=> read("/sys/users", { params, signal })',
    '=> demoMode ? mockList() : read("/sys/users", { params, signal })'))).toBeNull();
  expect(inspect(listApi.replace('=> read("/sys/users", { params, signal })',
    '=> regionalMode ? read("/sys/users", { params, signal }) : read("/sys/users/region", { params })'))).toContain("核对实际 return");
  expect(inspect(listApi.replace("(params: ListParams, signal?: AbortSignal)", "(signal?: AbortSignal, opts = {})"))).toContain("分页参数");
  expect(inspect(listApi.replace('=> read("/sys/users", { params, signal })',
    '=> { const read = upsert; return read("/sys/users", { params, signal }) }'))).toContain("非 GET");
  expect(request.inspect("export const useRequest = () => {}", "src/composables/useLatestRequest.ts")).toContain("useLatestRequest");
  expect(request.inspect("export const useLatestRequest = () => ({ loading: false, run: 'unavailable' })", "src/composables/useLatestRequest.ts")).toContain("可调用的 run");
  expect(request.inspect(latestRequest, "src/composables/useLatestRequest.ts")).toBeNull();
});

it("RobotAdmin 根据项目 TS 契约核对响应路径、主键、显示列和文本筛选", () => {
  const inspect = (doc, source = listApi, response = usersContract) => {
    const [api] = scenarioProjectRequirements(doc, { profileId: "robot-admin" });
    return api.inspect(source, "src/api/users.ts", file => file === "src/api/users.contract.ts" ? response : null);
  };
  expect(inspect(robot)).toBeNull();
  expect(inspect(robot, listApi.replace(": Promise<Page<UserRow>>", ""))).toContain("Promise 列表返回类型");
  expect(inspect({ ...robot, rowKey: "email" })).toContain("rowKey（email）");
  expect(inspect({ ...robot, rowKey: "tags" })).toContain("rowKey（tags）");
  expect(inspect({ ...robot, columns: [{ name: "name" }] })).toContain("列字段 name");
  expect(inspect({ ...robot, query: [{ name: "username" }] })).toContain("查询字段 username");
  expect(inspect({ ...robot, query: [{ name: "status" }] })).toContain("查询字段 status");
  expect(inspect(robot, listApi, usersContract.replace("pageSize: number", "pageSize: string"))).toContain("分页字段 pageSize");
  expect(inspect(robot, listApi, usersContract.replace("pageSize: number", "pageSize: number; contextId: string"))).toContain("接口必填字段 contextId");
  expect(inspect(robot, listApi, usersContract.replace("Partial<Search>", "Search"))).toContain("接口必填字段 status");
  expect(inspect({ ...robot, query: [] }, listApi, usersContract.replace("pageSize: number", "pageSize: number; keyword: string"))).toContain("接口必填字段 keyword");
  expect(inspect(robot, listApi, usersContract.replace("pageSize: number", "pageSize: number; keyword: string"))).toBeNull();
  expect(inspect({ ...robot, robotApi: { ...robot.robotApi, rows: ["data", "records"] } })).toContain("robotApi.rows（data.records）");
  expect(inspect({ ...robot, robotApi: { ...robot.robotApi, total: ["data", "list"] } })).toContain("robotApi.total（data.list）");
  expect(inspect(robot, listApi.replace("data: {", "data?: {"))).toContain("为必有的数组");
  expect(inspect(robot, listApi, null)).toContain("rowKey（id）");
  const [api] = scenarioProjectRequirements(robot, { profileId: "robot-admin" });
  const contracts = new Map([["src/api/users.contract.ts", "export {"], ["src/api/users.contract/index.ts", usersContract]]);
  expect(api.inspect(listApi, "src/api/users.ts", file => contracts.get(file) ?? null)).toContain("rowKey（id）");
});

it("RobotAdmin 识别保留同一次 GET 分页结果的行映射，并拒绝无法核实的改写", () => {
  const [api] = scenarioProjectRequirements(robotV3, { profileId: "robot-admin" });
  const inspect = source => api.inspect(source, "src/api/users.ts", file => file === "src/api/users.contract.ts" ? usersContract : null);
  const source = listApi.replace('=> read("/sys/users", { params, signal })', `=> {
    if (isMockDataMode()) {
      const response = await sampleRows()
      return { ...response, data: { list: [], total: 0 } }
    }
    const response = await read("/sys/users", { params, signal })
    return { ...response, data: { ...response.data, list: response.data.list.map(row => ({ ...row })) } }
  }`).replace("const getUsersApi = (", "const getUsersApi = async (");
  const valid = `import { isMockDataMode } from "@/config/dataMode"\n${source}`;
  expect(inspect(valid)).toBeNull();
  expect(inspect(source)).toContain("核对实际 return");
  expect(inspect(valid.replace("...response.data, list:", "...response.data, total: 999, list:"))).toContain("核对实际 return");
  expect(inspect(valid.replace("...response.data, list:", "...response.data, ...otherPage, list:"))).toContain("核对实际 return");
  expect(inspect(valid.replace("response.data.list.map", "otherResponse.data.list.map"))).toContain("核对实际 return");
  expect(inspect(valid.replace("row => ({ ...row })", "async row => ({ ...row })"))).toContain("核对实际 return");
  expect(inspect(valid.replace("row => ({ ...row })", "row => (response.data.total = 0, { ...row })"))).toContain("核对实际 return");
  expect(inspect(valid.replace("    const response = await read", "    if (alternate) return getAnotherList(params, signal)\n    const response = await read"))).toContain("核对实际 return");
  expect(inspect(valid.replace("    const response = await read", "    read('/other', { params, signal })\n    const response = await read"))).toContain("核对实际 return");
  expect(inspect(valid.replace("    return { ...response, data: { ...response.data", "    response.data.total = 0\n    return { ...response, data: { ...response.data"))).toContain("核对实际 return");
});

it("RobotAdmin 正确转义页头并在请求失败时暂停表格分页", () => {
  const { files } = compileScenario({ ...robot, author: "测试 ---> <template>边界</template>" }, { profileId: "robot-admin" });
  const view = files["index.vue"];
  const result = parse(view);
  expect(result.errors).toEqual([]);
  expect(result.descriptor.template.content).toContain("<C_Table");
  expect(view.match(/-->/g)).toHaveLength(1);
  expect(view).toMatch(/<C_Table\s+v-else/);
  expect(files["useList.ts"]).not.toContain("total.value = 0");
});

it("CLI 检查准备条件、预览不写文件、切换预设后旧产物仍可验证", () => {
  const root = mkdtempSync(path.join(tmpdir(), "wl-scenario-profile-"));
  const run = (...args) => spawnSync(process.execPath, [bin, "scenario", ...args], { cwd: root, encoding: "utf8" });
  try {
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ wlSkills: { kit: { profile: "robot-admin" } } }));
    writeFileSync(path.join(root, "robot.json"), JSON.stringify(robot));
    writeFileSync(path.join(root, "legacy.json"), JSON.stringify(legacy));
    expect(run("render", "--input", "robot.json", "--confirm").status).toBe(1);
    mkdirSync(path.join(root, "src/api"), { recursive: true });
    mkdirSync(path.join(root, "src/composables"), { recursive: true });
    writeFileSync(path.join(root, "src/api/users.ts"), listApi.replace("getData as read", "postData as read"));
    writeFileSync(path.join(root, "src/api/users.contract.ts"), usersContract);
    writeFileSync(path.join(root, "src/composables/useLatestRequest.ts"), latestRequest);
    const blocked = JSON.parse(run("validate", "--input", "robot.json", "--json").stdout);
    expect(blocked).toMatchObject({ ok: true, ready: false, gaps: [expect.stringContaining("非 GET")] });
    expect(run("render", "--input", "robot.json").status).toBe(1);
    expect(run("render", "--input", "robot.json", "--confirm").status).toBe(1);
    expect(existsSync(path.join(root, robot.dir))).toBe(false);
    writeFileSync(path.join(root, "src/api/users.ts"), listApi);
    expect(JSON.parse(run("validate", "--input", "robot.json", "--json").stdout)).toMatchObject({ ok: true, ready: true, gaps: [] });
    expect(run("render", "--input", "legacy.json", "--confirm").status).toBe(1);
    expect(run("render", "--input", "robot.json").status).toBe(0);
    expect(existsSync(path.join(root, robot.dir))).toBe(false);
    mkdirSync(path.join(root, "another-kit-app"), { recursive: true });
    writeFileSync(path.join(root, "another-kit-app/package.json"), JSON.stringify({ wlSkills: { kit: { profile: "wl-jh" } } }));
    const nested = run("render", "--input", "robot.json", "--output", "another-kit-app/src/views/users", "--confirm");
    expect(nested.status).toBe(1);
    expect(nested.stderr).toContain("目标位于另一个项目边界");
    expect(existsSync(path.join(root, "another-kit-app/src"))).toBe(false);
    expect(run("render", "--input", "robot.json", "--confirm").status).toBe(0);
    expect(readFileSync(path.join(root, robot.dir, "index.vue"), "utf8")).toContain("<C_Table");
    expect(run("verify", "--input", "robot.json", "--page", robot.dir).status).toBe(0);

    writeFileSync(path.join(root, "package.json"), JSON.stringify({ wlSkills: { kit: { profile: "wl-jh" } } }));
    expect(run("verify", "--input", "robot.json", "--page", robot.dir).status).toBe(0);
    expect(run("render", "--input", "legacy.json", "--output", "src/views/wl-users", "--confirm").status).toBe(0);

    writeFileSync(path.join(root, "package.json"), JSON.stringify({ wlSkills: { kit: { profile: "robot-admin" } } }));
    expect(run("verify", "--input", "legacy.json", "--page", "src/views/wl-users").status).toBe(0);

    const modern = { ...robotV3, dir: "src/views/modern-users" };
    writeFileSync(path.join(root, "modern.json"), JSON.stringify(modern));
    expect(JSON.parse(run("validate", "--input", "modern.json", "--json").stdout)).toMatchObject({
      ok: true, ready: false, gaps: [expect.stringContaining("auto-imports.d.ts"), expect.stringContaining("components.d.ts")],
    });
    mkdirSync(path.join(root, "src/types"), { recursive: true });
    writeFileSync(path.join(root, "src/types/auto-imports.d.ts"), autoImportDeclaration);
    const custom = componentDeclaration.replace("@robot-admin/naive-ui-components/C_Table", "./Custom.vue");
    writeFileSync(path.join(root, "src/types/components.d.ts"), custom);
    const wrongComponent = run("render", "--input", "modern.json", "--confirm", "--json");
    expect(wrongComponent.status).toBe(1);
    expect(JSON.parse(wrongComponent.stdout).errors).toEqual([expect.stringMatching(/C_Table.*Custom.vue/u)]);
    expect(existsSync(path.join(root, modern.dir))).toBe(false);
    writeFileSync(path.join(root, "src/types/components.d.ts"), componentDeclaration);
    expect(JSON.parse(run("validate", "--input", "modern.json", "--json").stdout)).toMatchObject({ ok: true, ready: true, gaps: [] });
    const override = run("render", "--input", "modern.json", "--output", "src/views/other", "--confirm", "--json");
    expect(override.status).toBe(1);
    expect(JSON.parse(override.stdout).errors).toEqual([expect.stringContaining("与场景 dir")]);
    expect(existsSync(path.join(root, "src/views/other"))).toBe(false);
    expect(run("render", "--input", "modern.json", "--output", `./${modern.dir}/`, "--confirm").status).toBe(0);
    expect(run("verify", "--input", "modern.json", "--page", modern.dir).status).toBe(0);
    expect(run("verify", "--input", "modern.json", "--page", robot.dir).status).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
