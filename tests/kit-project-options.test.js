import { afterEach, beforeEach, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { parse, compileTemplate } from "@vue/compiler-sfc";
import { resolveKitProfile } from "../lib/project/kit-profile.cjs";
import { compareControls } from "../lib/project/profile-baseline.cjs";
import { configReport } from "../lib/commands/config.cjs";
import { runAstRules } from "../lib/ast-rules.js";
import { runTaskAction } from "../lib/task-integration.js";
import { loadValidationConfig } from "../lib/validate-config.js";
import { compileScenario } from "../lib/scenario-compiler.js";

const bin = path.resolve(import.meta.dirname, "../bin/wl-skills.js");
let root;
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kit-options-"))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function write(file, data) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof data === "string" ? data : JSON.stringify(data));
}
function bind(options, profile = "wl-jh") {
  write("package.json", { name: "sample", dependencies: { vue: "3.5.1", "element-plus": "2.9.0", "@agile-team/wl-skills-kit": "2.35.0" },
    wlSkills: { kit: { profile, options } } });
}
function cli(...args) {
  const r = spawnSync(process.execPath, [bin, ...args, "--json"], { cwd: root, encoding: "utf8", timeout: 15000 });
  expect(r.stdout, r.stderr).toBeTruthy();
  return { ...JSON.parse(r.stdout), code: r.status };
}
const element = { components: { pagination: "el-pagination" } };
const order = "src/modules/orders";
const list = { schemaVersion: 1, kind: "wl-scenario", generator: { profile: "wl-jh", revision: 2 },
  renderTrack: "codegen", pattern: "list", templateId: "universal.list", domain: "sale", page: "订单列表",
  pageId: "ORDER_01", dir: order, serviceShort: "sale", resourceName: "order", tableCid: "sales-orders",
  columns: [{ name: "orderNo", label: "订单编号" }], query: [], operations: [], formSections: [], toolbar: [], features: {} };

test("show / explain / diff / doctor are read-only, share defaults and distinguish explicit choices", () => {
  bind();
  expect(cli("config", "diff")).toMatchObject({ code: 0, items: [] });
  const original = resolveKitProfile(root);
  expect(original.manifest.tools).toHaveLength(40);
  expect(cli("config", "show").items).toContainEqual(expect.objectContaining({ key: "table.renderer", value: "agGrid", source: "preset" }));
  bind({ ...element, page: { root: "src/modules" }, validation: { mockPolicy: "required" } });
  expect(cli("config", "doctor")).toMatchObject({ ok: true, code: 0 });
  expect(cli("config", "diff").items.map(i => i.key)).toEqual(["page.root", "components.pagination", "validation.mockPolicy"]);
  expect(cli("config", "explain", "components.pagination").items[0]).toMatchObject({ default: "jh-pagination", value: "el-pagination", source: "wlSkills.kit.options" });
  expect(cli("config", "explain", "typo").code).toBe(1);
  expect(loadValidationConfig(root).mockPolicy).toBe("required");
  expect(resolveKitProfile(root).fingerprint).not.toBe(original.fingerprint);
  expect(fs.readdirSync(root)).toEqual(["package.json"]);
});

test.each([{ wrong: true }, { table: { renderer: "mach-table" } }, { table: { render: "agGrid" } },
  { page: { root: "src/../other" } }, { page: { root: "src/node_modules/vendor" } },
  { components: { pagination: "x-injected" } }, { tools: ["wls_menu_delete"] },
  { validation: { exemptions: [{ page: order, reason: "临时展示历史数据", rule: "K3", until: "2020-01-01" }] } },
])("reject unsupported or expired configuration %j", options => {
  bind(options);
  expect(configReport(root).ok).toBe(false);
  expect(resolveKitProfile(root).valid).toBe(false);
  expect(runTaskAction("route", { projectRoot: root, task: "生成订单列表" }).ready).toBe(false);
});

test("project defaults and evidence do not leak across presets", () => {
  bind(element);
  const id = "profile-options";
  runTaskAction("task", { projectRoot: root, runId: id, task: "检查页面规范" });
  bind();
  expect(runTaskAction("status", { projectRoot: root, runId: id }).validationStatus).toBe("stale");
  bind(element, "robot-admin");
  expect(resolveKitProfile(root).valid).toBe(false);
  bind(undefined, "robot-admin");
  expect(resolveKitProfile(root).manifest.tools).toHaveLength(6);
  write(".wl-skills-validate.json", { mockPolicy: "outside-wl-preset" });
  expect(configReport(root)).toMatchObject({ ok: true, items: [] });
  expect(configReport(root).legacy).toBeUndefined();
});

test("explicit legacy conflicts are reported; exclusion or mock relaxation cannot override protected baselines", () => {
  bind();
  write(".wl-skills-validate.json", { mockPolicy: "required" });
  expect(configReport(root, "diff").items[0]).toMatchObject({ key: "validation.mockPolicy", source: ".wl-skills-validate.json" });
  bind({ validation: { mockPolicy: "disabled" } });
  expect(cli("config", "doctor").code).toBe(1);
  const base = { mockPolicy: "optional", exemptions: [], excludePagePaths: [], components: {}, contract: { a: 1 } };
  expect(compareControls(base, { ...base, mockPolicy: "required" })).toEqual([]);
  expect(compareControls(base, { ...base, mockPolicy: "disabled", exemptions: [{}], excludePagePaths: ["src"],
    components: element, contract: { a: 2 } })).toEqual(Object.keys(base));
});

test("a temporary exception is restricted to its rule and exact page, including with a warm cache", () => {
  for (const dir of [order, order + "/more"]) write(dir + "/index.vue", "<template><div><el-table /><el-select /></div></template>");
  const run = () => runAstRules(root, "src/modules").issues.filter(i => i.rule === "K3").map(i => i.dir);
  bind();
  expect(run()).toHaveLength(2);
  bind({ validation: { exemptions: [{ rule: "K3", page: order, until: "2099-05-01", reason: "旧列表暂时保留" }] } });
  expect(run()).toEqual([order + "/more"]);
  expect(runAstRules(root, "src/modules").issues.some(i => i.rule === "K10" && i.dir === order)).toBe(true);
  bind();
  expect(run()).toHaveLength(2);
});

test("generation, checking, project root selection and historical verification stay aligned", () => {
  bind({ ...element, page: { root: "src/modules" } });
  write("scenario.json", list);
  expect(cli("scenario", "validate", "--input", "scenario.json")).toMatchObject({ ready: false });
  expect(cli("scenario", "render", "--input", "scenario.json", "--confirm").code).toBe(1);
  expect(fs.existsSync(path.join(root, order))).toBe(false);
  write("scenario.json", { ...list, paginationComponent: "el-pagination" });
  expect(cli("scenario", "render", "--input", "scenario.json", "--confirm")).toMatchObject({ ok: true, code: 0 });
  const file = path.join(root, order, "index.vue");
  const vue = fs.readFileSync(file, "utf8");
  expect(vue).toContain("<el-pagination");
  expect(vue).toContain('import { ElPagination } from "element-plus"');
  expect(vue).toContain('layout="total, sizes, prev, pager, next, jumper"');
  expect(vue).not.toContain("<jh-pagination");
  expect(cli("scenario", "extract", "--page", order).paginationComponent).toBe("el-pagination");
  expect(cli("scenario", "from-spec", "--input", order + "/page-spec.json", "--service", "sale", "--resource", "order", "--table-cid", "sales-orders"))
    .toMatchObject({ code: 0, pattern: "list", paginationComponent: "el-pagination" });
  const {template} = parse(vue, { filename: file }).descriptor;
  expect(compileTemplate({ source: template.content, id: "orders", filename: file }).errors).toEqual([]);
  const report = cli("validate");
  expect(report.scanPath).toBe("src/modules");
  expect(report.summary.pages).toBe(1);
  expect(report.issues.some(i => i.rule === "K10" && i.text.includes("jh-pagination"))).toBe(false);
  expect(cli("validate", "--target", order).scanPath).toBe(order);
  bind();
  expect(cli("scenario", "verify", "--input", "scenario.json", "--page", order).ok).toBe(true);
  expect(cli("scenario", "validate", "--input", "scenario.json").ready).toBe(false);
  expect(compileScenario({ ...list, paginationComponent: "unregistered" }).ok).toBe(false);
  expect(compileScenario(list).files["index.vue"]).toContain("<jh-pagination");
});

test("explicit stack conflicts block generating another implementation", () => {
  bind();
  const route = task => runTaskAction("route", { task, projectRoot: root, targets: ["src/views/orders/index.vue"] });
  for (const task of ["生成订单列表，使用 MachTable", "生成订单列表，用 BaseTable 但不要 AG Grid", "不用 BaseTable，生成普通订单列表", "生成订单列表，使用 el-pagination",
    "生成用 BaseTable 的订单列表，AG 要换成我们自己的 MachTable", "生成订单列表，用 BaseTable，但不要 AG",
    "做个不使用 AG 的订单列表", "生成订单列表，禁用jh-pagination", "生成订单列表，别用 BaseTable"]) {
    expect(route(task)).toMatchObject({ status: "gap", ready: false });
  }
  for (const task of ["生成订单列表，使用 BaseTable", "上次用 MachTable，这次生成订单列表用 BaseTable", "生成订单列表，别改后端", "生成订单列表，不要使用 MachTable", "生成订单列表，不要改动 AG Grid 样式"]) {
    expect(route(task), task).toMatchObject({ status: "matched", action: { mode: "apply" }, selectedSkills: expect.arrayContaining(["page-codegen"]) });
  }
});

test("a confirmed scenario cannot override a blocked, read-only, or differently scoped task", () => {
  bind();
  write("scenario.json", list);
  const task = (text, target, runId) => runTaskAction("task", { projectRoot: root, task: text, targets: [target], runId });
  const generate = runId => cli("scenario", "render", "--input", "scenario.json", "--confirm", "--run-id", runId);
  task("生成订单列表，不要使用 AG Grid", order, "forbid-ag");
  task("检查订单代码规范", order, "check-only");
  task("生成订单列表", "src/modules/other", "different");
  expect(task("生成订单列表，只预览", order, "preview")).toMatchObject({ status: "matched", action: { mode: "plan" }, selectedSkills: ["page-codegen"] });
  task("生成订单列表，先出方案，不要修改文件", order, "plan");
  for (const id of ["forbid-ag", "check-only", "different", "missing", "preview", "plan"]) {
    expect(generate(id)).toMatchObject({ code: 1, ok: false });
    expect(fs.existsSync(path.join(root, order))).toBe(false);
  }
  const runId = "allowed-wl-page";
  task("生成订单列表", order, runId);
  const result = generate(runId);
  expect(result, JSON.stringify(result.errors)).toMatchObject({ runId, state: "generated", validationStatus: "unverified" });
  expect(cli("scenario", "verify", "--input", "scenario.json", "--page", order, "--run-id", runId)).toMatchObject({ ok: true, runId });
  const status = runTaskAction("status", { projectRoot: root, runId });
  expect(status.tools.map(t => t.tool)).toEqual(expect.arrayContaining(["scenario-render", "scenario-verify"]));
  expect(status.pendingChecks).toContain("validate");
});

test("a missing Element Plus dependency blocks generation, including when the component is pinned", () => {
  write("package.json", { dependencies: { vue: "3" }, wlSkills: { kit: { profile: "wl-jh", options: element } } });
  write("scenario.json", { ...list, paginationComponent: "el-pagination" });
  expect(cli("config", "doctor")).toMatchObject({ code: 1, diagnostics: [expect.stringContaining("element-plus")] });
  expect(cli("scenario", "validate", "--input", "scenario.json")).toMatchObject({ code: 1, errors: [expect.stringContaining("element-plus")] });
  expect(cli("scenario", "render", "--input", "scenario.json", "--confirm").code).toBe(1);
  expect(fs.existsSync(path.join(root, order))).toBe(false);
});

test("explicit skills cannot turn a plan or a component conflict into a write request", () => {
  bind();
  const route = task => runTaskAction("route", { task, projectRoot: root, targets: [order], skill: "page-codegen" });
  expect(route("使用我们自己的 MachTable")).toMatchObject({ status: "gap", ready: false });
  for (const text of ["不要修改页面，只生成方案", "生成一个页面，不要改代码", "生成一个页面，仅预览", "生成一个页面，不要写入文件"]) {
    expect(route(text)).toMatchObject({ action: { mode: "plan", checksAllowed: false }, requiredChecks: [] });
  }
  expect(route("生成订单列表，别改后端")).toMatchObject({ action: { mode: "apply" } });
});

test("preview uses the same read-only boundary without advertising generation commands across presets", () => {
  for (const profile of ["wl-jh", "robot-admin"]) {
    bind(undefined, profile);
    const result = runTaskAction("route", { projectRoot: root, task: "生成订单查询列表，只预览" });
    expect(result.action.mode).toBe("plan");
    expect(result.notice.summary).toContain("不写入页面");
    expect(result.deliveryProgress).toBeUndefined();
    expect(result.notice.nextActions.map(a => a.code)).not.toContain("execute-required-checks");
  }
});
