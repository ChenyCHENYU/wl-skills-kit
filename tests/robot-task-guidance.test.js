import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { core, runTaskAction, taskOptions } = require("../lib/task-integration");
const kit = fileURLToPath(new URL("../bin/wl-skills.js", import.meta.url));
const roots = [];
const scripts = Object.fromEntries(["lint", "typecheck", "test", "test:components", "check:styles", "test:e2e", "verify"]
  .map(script => [script, "touch runner-executed"]));

function write(root, file, content) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

function project(profile = "robot-admin", options = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kit-robot-guidance-")));
  roots.push(root);
  write(root, "package.json", JSON.stringify({ dependencies: { vue: "^3.5.0", "@agile-team/wl-skills-kit": "*" },
    wlSkills: { kit: { profile } }, scripts: options.scripts || scripts }));
  if (options.instructions !== false) write(root, "AGENTS.md", "# 本项目规范\n");
  return root;
}

function runCli(root, ...args) {
  const result = spawnSync(process.execPath, [kit, ...args, "--json"], { cwd: root, encoding: "utf8" });
  expect(result.stdout.trim(), result.stderr).not.toBe("");
  return { exitCode: result.status, output: JSON.parse(result.stdout) };
}

function seedScenario(root) {
  const scenario = JSON.parse(fs.readFileSync(new URL("../profiles/robot-admin/templates/list.scenario.example.json", import.meta.url), "utf8"));
  write(root, "list.json", JSON.stringify(scenario));
  write(root, "src/api/items.ts", `import { getData } from '@robot-admin/request-core/axios'
export const getItemListApi = (
  params: { page: number; pageSize: number; keyword?: string },
  signal?: AbortSignal,
): Promise<{ data: { list: { id: string; name: string }[]; total: number } }> => getData('/items', { params, signal })
`);
  write(root, "src/composables/useLatestRequest.ts", `export const useLatestRequest = () => {
  const run = (request: (signal: AbortSignal) => Promise<unknown>) => request(new AbortController().signal)
  return { loading: { value: false }, run }
}`);
  const { autoImportDeclaration, componentDeclaration } = require("./fixtures/robot-declarations.cjs");
  write(root, "src/types/auto-imports.d.ts", autoImportDeclaration);
  write(root, "src/types/components.d.ts", componentDeclaration);
  return scenario.dir;
}

afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

describe("RobotAdmin project task evidence", () => {
  it("keeps MachTable separate from C_ lookups and identifies gaps in the project API index", () => {
    const projectRoot = project();
    const plan = task => runTaskAction("route", { projectRoot, task }).notice.projectVerification;
    const mach = plan("检查 Vue 页面 MachTable 表格的行拖动");
    expect(mach.mcp).toBeNull();
    expect(mach.checks).toContainEqual(expect.objectContaining({ id: "test:components", purpose: expect.stringContaining("@agile-team/mach-table-vue") }));
    const mixed = plan("检查 Vue 页面 mach-table 与 C_Table 的分页接口");
    expect(mixed.mcp.tools.map(tool => tool.name)).toEqual(["list_components", "get_component_api", "list_api_endpoints"]);
    expect(mixed.mcp.tools[1].purpose).toContain("仅传 C_");
    expect(mixed.mcp.tools[2].boundary).toMatch(/export function.*重导出.*调用方/u);
    expect(mixed.mcp.tools.every(tool => tool.status === "unverified")).toBe(true);
    expect(plan("检查 Vue 页面 getItemDetailsApi 的返回值").mcp.tools.map(tool => tool.name)).toEqual(["list_api_endpoints"]);
  });

  it("selects the page's existing Playwright visits by local route, without executing project code", () => {
    const projectRoot = project("robot-admin", { scripts: { ...scripts, "test:e2e": "playwright test" } });
    const page = "src/views/inventory/items";
    write(projectRoot, page + "/index.vue", "<template><main /></template>");
    write(projectRoot, "src/assets/data/dynamicRouter.json", JSON.stringify({ data: [
      { path: "/warehouse", children: [{ path: "list", component: "/inventory/items/index" }] },
      { path: "/storage", component: "inventory/items/index" },
    ] }));
    const visit = "await page.goto('/#/warehouse/list?mode=open')";
    write(projectRoot, "e2e/items.pw.ts", "throw new Error('must not import')\n" + visit);
    write(projectRoot, "e2e/alias.pw.ts", '  await page.goto("/storage")');
    write(projectRoot, "e2e/unrelated.pw.ts", "// " + visit + "\nawait page.goto('/#/warehouse/list-other')");
    write(projectRoot, "e2e/comment.pw.ts", "/*\n" + visit + "\n*/");
    write(projectRoot, "e2e/string.pw.ts", "const example = `\n" + visit + "\n`");
    write(projectRoot, "e2e/dynamic.pw.ts", "await page.goto('/#/warehouse/list' + suffix)");
    write(projectRoot, "e2e/runtime-extra.pw.ts", visit);
    write(projectRoot, "e2e/debug.local.pw.ts", visit);
    fs.symlinkSync(write(project(), "neighbor.pw.ts", visit), path.join(projectRoot, "e2e/neighbor.pw.ts"));
    const task = "检查 Vue 页面 MachTable 表格主从联动";
    const runId = "inventory-grid";
    const result = runTaskAction("task", { projectRoot, task, targets: [page + "/index.vue"], runId });
    const expected = ["bun", "run", "test:e2e", "e2e/alias.pw.ts", "e2e/items.pw.ts"];
    const focused = notice => notice.projectVerification.checks.filter(check => check.id === "test:e2e").map(check => check.argv);
    expect(focused(result.notice)).toEqual([expected]);
    expect(focused(runTaskAction("status", { projectRoot, runId }).notice)).toEqual([expected]);
    const route = (description, targets) => focused(runTaskAction("route", { projectRoot, task: description, targets }).notice);
    expect(route(task, [page])).toEqual([expected]);
    write(projectRoot, page + "/index.vue", "<template><!-- <C_Table/> --><MachTable /></template><script>const help = '<C_Table/>'</script>");
    const inferred = runTaskAction("route", { projectRoot, task: "检查页面工单互换后主从数据不同步", targets: [page] });
    expect(inferred.projectVerification.mcp).toBeNull();
    expect(focused(inferred.notice)).toEqual([expected]);
    write(projectRoot, page + "/index.vue", "<template><C_Table /><mach-table /></template>");
    const mixed = runTaskAction("route", { projectRoot, task: "检查页面联动", targets: [page] });
    expect(mixed.projectVerification.mcp.tools.map(item => item.name)).toContain("get_component_api");
    expect(route(task + "和路由页签", [page])).toEqual([["bun", "run", "test:e2e"]]);
    expect(route(task + "，别运行检查", [page])).toEqual([]);
    expect(route(task, [page, "src/views/other"])).toEqual([]);
    const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
    for (const script of ["playwright test && node publish.js", "playwright test --project=custom", "node wrap.js playwright test"]) {
      pkg.scripts["test:e2e"] = script;
      write(projectRoot, "package.json", JSON.stringify(pkg));
      expect(route(task, [page])).toEqual([]);
    }
    pkg.scripts["test:e2e"] = "playwright test";
    write(projectRoot, "package.json", JSON.stringify(pkg));
    write(projectRoot, "src/assets/data/dynamicRouter.json", "{");
    expect(route(task, [page])).toEqual([]);
    expect(fs.existsSync(path.join(projectRoot, "runner-executed"))).toBe(false);
  });

  it("preserves custom test scripts and only focuses an existing project-owned Bun test", () => {
    const projectRoot = project();
    write(projectRoot, "tests/latest-request.test.ts", "// request test");
    const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
    const plan = test => {
      write(projectRoot, "package.json", JSON.stringify({ ...pkg, scripts: { test } }));
      return runTaskAction("route", { projectRoot, task: "检查页面请求" }).projectVerification.checks.find(item => item.id === "test");
    };
    for (const script of ["bun test && node report.js", "node verify.js", "bun test --filter custom"]) {
      expect(plan(script)).toMatchObject({ argv: ["bun", "run", "test"], purpose: expect.stringContaining("另核对"), status: "unverified" });
    }
    expect(plan("bun test --max-concurrency=1").argv).toEqual(["bun", "run", "test", "tests/latest-request.test.ts"]);
    write(projectRoot, "tests/package.json", "{}");
    expect(plan("bun test").argv).toEqual(["bun", "run", "test"]);
  });

  it("adds local instructions and native guidance without running external checks", () => {
    const projectRoot = project("robot-admin", { scripts: { ...scripts, test: "bun test" } });
    const script = write(projectRoot, "mcp/server.ts", "throw new Error('Kit must not execute the native server')\n");
    write(projectRoot, ".vscode/mcp.json", '{"servers":{"robot-admin":{"command":"bun"}}}');
    write(projectRoot, "tests/latest-request.test.ts", "// existing unit test\n");
    const result = runTaskAction("task", { projectRoot, task: "生成普通订单查询列表页面", runId: "robot-native" });
    const status = runTaskAction("status", { projectRoot, runId: "robot-native" });
    expect(result.requiredFiles).toContain(path.join(projectRoot, "AGENTS.md"));
    expect(result.resources.find(({ resourceId }) => resourceId === "AGENTS.md")).toMatchObject({ present: true, sha256: expect.any(String) });
    expect(result.ruleSnapshot.files).toContainEqual(expect.objectContaining({ path: "AGENTS.md" }));
    expect(result.projectVerification.checks.map(check => check.argv)).toEqual([
      ["bun", "run", "lint"], ["bun", "run", "typecheck"], ["bun", "run", "test", "tests/latest-request.test.ts"], ["bun", "run", "test:components"],
    ]);
    expect(status).toMatchObject({ planStale: false, validationStatus: "unverified", pendingChecks: ["validate"], tools: [] });
    expect(status.notice.projectVerification.mcp).toMatchObject({ server: { path: path.relative(projectRoot, script), availability: "available" }, status: "unverified" });
    expect(status.notice.projectVerification.mcp.tools.map(tool => tool.name)).toEqual(["list_components", "get_component_api", "list_api_endpoints"]);
    expect(status.notice.projectVerification.checks.every(check => check.status === "unverified")).toBe(true);
    expect(fs.existsSync(path.join(projectRoot, "runner-executed"))).toBe(false);
  });

  it("invalidates an already planned task when the local instructions change or are added", () => {
    for (const instructions of [true, false]) {
      const projectRoot = project("robot-admin", { instructions });
      const runId = "robot-guide-refresh";
      const input = { projectRoot, task: "检查 Vue 页面", runId };
      runTaskAction("task", input);
      write(projectRoot, "AGENTS.md", "# 更新本项目规范\n");
      expect(runTaskAction("status", input)).toMatchObject({ ready: false, planStale: true, validationStatus: "stale" });
    }
  });

  it("refuses a project instruction link that points into another project", () => {
    const neighbor = project();
    const projectRoot = project("robot-admin", { instructions: false });
    fs.symlinkSync(path.join(neighbor, "AGENTS.md"), path.join(projectRoot, "AGENTS.md"));
    const result = runTaskAction("task", { projectRoot, task: "检查 Vue 页面", runId: "robot-scoped" });
    expect(result).toMatchObject({ ready: true, projectVerification: { instructions: { path: "AGENTS.md", availability: "outside-project" } } });
    expect(result.ruleSnapshot.files.some(({ path }) => path.endsWith("AGENTS.md"))).toBe(false);
  });

  it("chooses scoped checks, identifies absent scripts and distinguishes local route data from live permissions", () => {
    const projectRoot = project("robot-admin", { scripts: { lint: scripts.lint, typecheck: scripts.typecheck } });
    const result = runTaskAction("route", { projectRoot, task: "校验 Vue 页面表单、主题样式和路由页签交互" });
    const guidance = result.notice.projectVerification;
    expect(guidance.checks).toContainEqual(expect.objectContaining({ id: "check:styles", availability: "missing-script" }));
    expect(guidance.checks.some(check => check.id === "test:e2e")).toBe(true);
    expect(guidance.mcp.tools).toContainEqual(expect.objectContaining({ name: "list_routes", boundary: expect.stringContaining("本地模拟路由") }));
    expect(guidance.mcp.tools).toContainEqual(expect.objectContaining({ name: "get_preset_rules", boundary: expect.stringContaining("类型声明") }));
    const release = runTaskAction("route", { projectRoot, task: "校验 Vue 页面，发布前验收" });
    expect(release.notice.projectVerification.checks.map(check => check.id)).toEqual(["verify"]);
  });

  it("keeps Robot-specific guidance isolated from other profiles and honors prohibited checks", () => {
    const projectRoot = project();
    const explain = runTaskAction("route", { projectRoot, task: "校验 Vue 页面，别运行检查" });
    expect(explain.notice.projectVerification).toMatchObject({ checks: [], mcp: null });
    for (const profile of ["common", "wl-jh"]) {
      const result = runTaskAction("route", { projectRoot: project(profile), task: "检查 Vue 页面" });
      expect(result.notice.projectVerification).toBeUndefined();
      expect(result.requiredFiles.some(file => file.endsWith("/AGENTS.md"))).toBe(false);
    }
  });

  it.each(["修复订单列表页面的表格和按钮样式", "排查 MachTable 分页", "代码审查"])("uses the Robot audit skill for %s, keeping shared triggers", (task) => {
    const root = project();
    const target = "src/views/orders/index.vue";
    write(root, target, "<template><MachTable /></template>");
    const result = runTaskAction("route", { projectRoot: root, task, targets: [target] });
    expect(result.selectedSkills).toEqual(["convention-audit"]);
    expect(result.requiredFiles.some(file => file.includes("profiles/robot-admin/skills/convention-audit"))).toBe(true);
    expect(result.requiredChecks).toContain("validate");
  });

  it("does not write a C_Table scenario under a MachTable task when the dependency is missing", () => {
    const projectRoot = project();
    const target = seedScenario(projectRoot);
    const runId = "robot-component-choice";
    const plan = runTaskAction("task", { projectRoot, task: "按原型生成用户列表，使用 MachTable", targets: [target], runId });
    expect(plan).toMatchObject({ status: "gap", ready: false, deliveryProgress: { status: "blocked" } });
    const result = runCli(projectRoot, "scenario", "render", "--input", "list.json", "--confirm", "--run-id", runId);
    expect(result.exitCode).toBe(1);
    expect(fs.existsSync(path.join(projectRoot, target))).toBe(false);
    expect(runTaskAction("status", { projectRoot, runId }).notice.summary).toMatch(/C_Table.*MachTable/);
  });

  it("keeps component choice across routing, preview, write, verification and strict inspection", () => {
    const projectRoot = project();
    const target = seedScenario(projectRoot);
    const runId = "mach-scenario";
    const cli = (action, ...args) => runCli(projectRoot, "scenario", action, "--input", "list.json", "--run-id", runId, ...args);
    const fixture = require("./fixtures/robot-mach.cjs");
    fixture(projectRoot);
    const plan = runTaskAction("task", { projectRoot, task: "生成订单列表，不用 C_Table，使用 MachTable", targets: [target], runId });
    expect(plan).toMatchObject({ status: "matched", ready: true, pageDelivery: { tableComponent: "MachTable" } });
    expect(plan.notice.summary).toContain("tableComponent");
    expect(cli("validate").output).toMatchObject({ ready: false, gaps: [expect.stringMatching(/MachTable.*C_Table/)] });
    expect(cli("render").exitCode).toBe(1);
    expect(cli("render", "--confirm").exitCode).toBe(1);
    expect(fs.existsSync(path.join(projectRoot, target))).toBe(false);
    const original = fs.readFileSync(path.join(projectRoot, "list.json"), "utf8");
    write(projectRoot, "list.json", JSON.stringify({ ...JSON.parse(original), tableComponent: "MachTable" }));
    write(projectRoot, "src/types/components.d.ts", "export {}");
    expect(cli("render").output.state).toBe("preview");
    expect(cli("render", "--confirm").output.state).toBe("generated");
    expect(cli("verify", "--page", target).output.ok).toBe(true);
    const checked = runCli(projectRoot, "validate-page", target, "--strict", "--run-id", runId);
    expect(checked.exitCode).toBe(0);
    expect(checked.output.summary.tables).toEqual({ MachTable: 1 });
    write(projectRoot, "list.json", original);
    expect(cli("verify", "--page", target).output.errors.join(" ")).toContain("tableComponent");
  });

  it("binds the read-only drawer choice to the task through generation and verification", () => {
    const projectRoot = project();
    const target = seedScenario(projectRoot);
    const runId = "robot-drawer";
    const plan = runTaskAction("task", { projectRoot, task: "生成用户列表并实现查看详情", targets: [target], runId });
    expect(plan.notice.pageDelivery).toMatchObject({ pattern: "list-detail", tableComponent: "C_Table" });
    expect(plan.deliveryProgress.nextAction.message).toContain("detailFields");
    const cli = (...args) => runCli(projectRoot, "scenario", ...args, "--input", "list.json", "--run-id", runId);
    expect(cli("validate").output.gaps.join(" ")).toContain("list-detail");
    expect(cli("render", "--confirm").exitCode).toBe(1);
    const doc = JSON.parse(fs.readFileSync(path.join(projectRoot, "list.json"), "utf8"));
    write(projectRoot, "list.json", JSON.stringify({ ...doc, generator: { ...doc.generator, revision: 5 }, pattern: "list-detail", detailFields: doc.columns }));
    expect(cli("render").output.state).toBe("preview");
    expect(cli("render", "--confirm").output.state).toBe("generated");
    expect(cli("verify", "--page", target).output.ok).toBe(true);
    const originalApi = fs.readFileSync(path.join(projectRoot, "src/api/items.ts"), "utf8");
    write(projectRoot, "src/api/items.ts", originalApi.replace("name: string", "renamed: string"));
    expect(runTaskAction("status", { projectRoot, runId }).stale).toBe(true);
    expect(cli("verify", "--page", target).output.errors.join(" ")).toContain("name");
    expect(runCli(projectRoot, "scenario", "verify", "--input", "list.json", "--page", target).output.ok).toBe(true);
    write(projectRoot, "src/api/items.ts", originalApi);
    runTaskAction("task", { projectRoot, task: "生成用户列表，不需要详情抽屉", targets: [target], runId });
    expect(cli("verify", "--page", target).output.errors.join(" ")).toContain("list-detail");
  });

  it("requires the adapter entries only for requested MachTable output", () => {
    const projectRoot = project();
    require("./fixtures/robot-mach.cjs")(projectRoot, { asyncEntry: false });
    const route = task => runTaskAction("route", { projectRoot, task });
    expect(route("生成 MachTable 订单列表").reason).toContain("/async");
    expect(route("生成订单列表").pageDelivery.tableComponent).toBe("C_Table");
  });

  it("advances through actual render, byte verification and strict validation, keeping native checks pending", () => {
    const projectRoot = project();
    const target = seedScenario(projectRoot);
    const runId = "robot-delivery-evidence";
    const status = () => runTaskAction("status", { projectRoot, runId });
    const plan = runTaskAction("task", { projectRoot, task: "生成用户查询列表", targets: [target], runId });
    expect(plan.deliveryProgress.nextAction.code).toBe("prepare-scenario");
    const preview = runCli(projectRoot, "scenario", "render", "--input", "list.json", "--run-id", runId);
    expect(preview).toMatchObject({ exitCode: 0, output: { state: "preview" } });
    expect(status().tools).toEqual([]);
    const render = runCli(projectRoot, "scenario", "render", "--input", "list.json", "--confirm", "--run-id", runId);
    expect(render).toMatchObject({ exitCode: 0, output: { state: "generated", runId, receiptPath: expect.any(String) } });
    expect(status().deliveryProgress.nextAction.code).toBe("verify-source");
    const verify = runCli(projectRoot, "scenario", "verify", "--input", "list.json", "--page", target, "--run-id", runId);
    expect(verify).toMatchObject({ exitCode: 0, output: { ok: true, runId } });
    const check = runCli(projectRoot, "validate-page", target, "--strict", "--run-id", runId);
    expect(check.exitCode).toBe(0);
    expect(check.output.summary.checkedFiles).toContain("src/types/components.d.ts");
    const result = status();
    expect(result.deliveryProgress).toMatchObject({ status: "pending", stages: [
      { id: "scenario-output", status: "passed", tool: "scenario-verify" },
      { id: "kit-static", status: "passed", checkedFiles: 6 },
      { id: "project-native", status: "unverified", pendingChecks: ["lint", "typecheck", "test", "test:components"] },
    ], nextAction: { code: "verify-project", argv: ["bun", "run", "wl-skills", "verify-project", "--run-id", runId, "--check", "lint"] } });
    expect(result.notice.nextActions.filter(({ code }) => code === "page-delivery-next")).toEqual([
      expect.objectContaining({ stageAction: "verify-project" }),
    ]);
    expect(fs.existsSync(path.join(projectRoot, "runner-executed"))).toBe(false);
    write(projectRoot, "src/types/components.d.ts", "export {}");
    expect(status().stale).toBe(true);
  });

  it("keeps current failures from sibling pages and replaces a failure after rerunning its own scope", () => {
    const projectRoot = project();
    const targets = ["src/views/users/index.vue", "src/views/roles/index.vue"];
    for (const target of targets) write(projectRoot, target, "<template><div /></template>\n");
    const runId = "robot-delivery-siblings";
    const status = () => runTaskAction("status", { projectRoot, runId });
    runTaskAction("task", { projectRoot, task: "检查 Vue 页面", targets, runId });
    const check = (target, success) => {
      const handle = core.beginExecution(taskOptions(projectRoot, { runId, tool: "validate", targets: [target] }));
      core.finishExecution(handle, { exitCode: success ? 0 : 1, validationStatus: success ? "passed" : "failed",
        checks: [{ id: "validate", status: success ? "passed" : "failed" }], checkedFiles: [target] });
    };
    check(targets[0], false);
    check(targets[1], true);
    expect(status().deliveryProgress).toMatchObject({ status: "failed", nextAction: { code: "fix-static-check" } });
    check(targets[0], true);
    expect(status().deliveryProgress).toMatchObject({ status: "pending", nextAction: { code: "verify-project" } });
  });
});
