import { afterEach, expect, test } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const { decideTask, runTaskAction, taskOptions } = require("../lib/task-integration");
const { resolveKitProjectPath } = require("../lib/project/target-scope.cjs");
const BIN = require.resolve("../bin/wl-skills.js");
const SERVER = require.resolve("../mcp/server.js");
const roots = [];

function project(profile) {
  const root = mkdtempSync(path.join(tmpdir(), "wl-kit-profile-interface-"));
  roots.push(root);
  bind(root, profile);
  mkdirSync(path.join(root, "src/views/Demo"), { recursive: true });
  writeFileSync(path.join(root, "src/views/Demo/index.vue"), "<template><main /></template>");
  return root;
}

function bind(root, profile) {
  writeFileSync(path.join(root, "package.json"), JSON.stringify({
    dependencies: { vue: "*" },
    devDependencies: { "@agile-team/wl-skills-kit": "*" },
    ...(profile === undefined ? {} : { wlSkills: { kit: { profile } } }),
  }));
}

function route(root, task) {
  return runTaskAction("route", { projectRoot: root, task, targets: ["src/views/Demo"] });
}

function cli(root, ...args) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: "utf8" });
}

function describeProject(root, explicit = true) {
  const args = explicit ? ["--project", root] : [];
  const call = spawnSync(process.execPath, [BIN, "protocol", "describe", ...args, "--json"], { cwd: root, encoding: "utf8" });
  expect(call.status, call.stderr).toBe(0);
  return JSON.parse(call.stdout);
}

function rpc(root, calls) {
  const input = calls.map(([method, params], id) => JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })).join("\n") + "\n";
  const result = spawnSync(process.execPath, [SERVER], { cwd: root, env: { ...process.env, WL_PROJECT_ROOT: root }, encoding: "utf8", input });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim().split("\n").map(line => JSON.parse(line)).sort((a, b) => a.id - b.id);
}

afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

test("同一进程在 WL、RobotAdmin 和未绑定项目之间切换，无异预设的资源和能力", () => {
  const wl = project("wl-jh");
  const robot = project("robot-admin");
  const unbound = project();
  const copy = path.join(robot, "profiles/robot-admin/standards");
  mkdirSync(copy, { recursive: true });
  writeFileSync(path.join(copy, "frontend.md"), "# Forbidden local shadow");
  const task = "生成用户管理列表页";
  const wlResult = route(wl, task);
  const robotResult = route(robot, task);
  expect(wlResult.selectedSkills).toContain("page-codegen");
  expect(wlResult.requiredFiles.some(file => file.endsWith("/12-base-table.md"))).toBe(true);
  expect(robotResult.selectedSkills).toContain("page-codegen");
  expect(robotResult.kitProfile.id).toBe("robot-admin");
  expect(robotResult.notice.summary).toContain("Kit 预设=robot-admin");
  expect(robotResult.notice.summary).toContain("试用阶段");
  expect(robotResult.resources.every(({ sourceKind }) => sourceKind === "package")).toBe(true);
  expect(robotResult.requiredFiles.every(file => file.includes("/profiles/"))).toBe(true);
  expect(robotResult.requiredFiles.some(file => file.startsWith(robot + path.sep))).toBe(false);
  expect(robotResult.requiredFiles.some(file => readFileSync(file, "utf8").includes("Forbidden local shadow"))).toBe(false);
  expect(route(unbound, task)).toMatchObject({ status: "gap", ready: false, kitProfile: { id: "common", source: "unbound" } });
  expect(route(robot, "新增菜单")).toMatchObject({ status: "gap", selectedSkills: [], ready: false });
  expect(route(wl, task).requiredFiles).toEqual(wlResult.requiredFiles);
  expect(taskOptions(wl).ruleFiles.some(file => file.endsWith("/profiles/wl-jh/legacy-table-rules.cjs"))).toBe(true);
  for (const root of [robot, unbound]) {
    expect(taskOptions(root).ruleFiles.some(file => /\/(?:profiles\/wl-jh|lib\/(?:ast-rules|api-contract|page-spec)\.js)(?:\/|$)/.test(file))).toBe(false);
  }
});

test("WL 任务读取包内正式规范，仍保留项目明确补充的交付流程", () => {
  const root = project("wl-jh");
  const canonical = [".wl-skills/skills/core/page-codegen/SKILL.md", ".wl-skills/standards/12-base-table.md"];
  const supplement = ".wl-skills/skills/_pipeline.md";
  for (const resource of [...canonical, supplement]) {
    const file = path.join(root, resource);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `project override ${resource}\n`);
  }
  const result = route(root, "生成用户管理列表页");
  expect(result).toMatchObject({ ready: true, selectedSkills: expect.arrayContaining(["page-codegen"]) });
  for (const resourceId of canonical) {
    const resolved = result.resources.find(resource => resource.resourceId === resourceId);
    expect(resolved).toMatchObject({ sourceKind: "package", present: true });
    expect(readFileSync(resolved.physicalPath, "utf8")).not.toContain("project override");
    expect(readFileSync(path.join(root, resourceId), "utf8")).toContain("project override");
  }
  expect(result.resources.find(resource => resource.resourceId === supplement)).toMatchObject({ sourceKind: "project-override", present: true });
});

test("新预设显式登记的专项能力无需修改公共的业务词拦截逻辑", () => {
  const skill = "team-menu-review";
  const profile = { id: "team-kit", valid: true, manifest: {
    skills: { [skill]: "profiles/common/skills/convention-audit/SKILL.md" },
    routing: { [skill]: { name: "评估菜单改动", triggers: ["新增菜单"] } },
    standards: [],
  } };
  for (const input of [{ task: "新增菜单" }, { task: "解释工具，不要检查", skill }]) {
    const decision = decideTask(input, profile);
    expect(decision).toMatchObject({ status: "matched", selectedSkills: [skill] });
    expect(decision.action.businessWritesAuthorized).toBe(false);
  }
});

test("未知显式预设拒绝建任务，变更已绑定预设后旧计划标为过期", () => {
  const root = project("no-such-profile");
  const input = { projectRoot: root, task: "生成用户管理列表页", targets: ["src/views/Demo"], runId: "switch-profile" };
  const invalid = runTaskAction("task", input);
  expect(invalid).toMatchObject({ status: "needs-context", kitProfile: { valid: false }, ready: false });
  expect(existsSync(path.join(root, ".wl-skills/state/kit/runs"))).toBe(false);
  bind(root, "wl-jh");
  expect(runTaskAction("task", input)).toMatchObject({ ready: true, runId: "switch-profile" });
  bind(root, "robot-admin");
  expect(runTaskAction("status", input)).toMatchObject({ planStale: true, validationStatus: "stale", ready: false, kitProfile: { id: "robot-admin" } });
});

test("项目协议目录和 MCP 使用同一套工具授权，直呼与跨项目目标均受限", () => {
  const wl = project("wl-jh");
  const robot = project("robot-admin");
  const nested = path.join(wl, "nested-robot");
  mkdirSync(nested);
  bind(nested, "robot-admin");
  const described = describeProject(robot);
  const robotRpc = rpc(robot, [["tools/list"], ["tools/call", { name: "wls_menu_query", arguments: {} }]]);
  expect(described.constraints).toMatchObject({ inventoryScope: "current-project", kitProfile: { id: "robot-admin" } });
  expect(describeProject(robot, false).inventory).toEqual(described.inventory);
  expect(described.inventory.mcpTools.map(tool => tool.name)).toEqual(robotRpc[0].result.tools.map(tool => tool.name));
  expect(described.inventory.commands.find(command => command.name === "scenario")?.args).toBe("<validate|render|verify>");
  const robotValidator = robotRpc[0].result.tools.find(({ name }) => name === "wls_validate_page");
  expect(described.inventory.mcpTools.find(({ name }) => name === "wls_validate_page")).toMatchObject({
    summary: robotValidator.description, inputSchema: robotValidator.inputSchema,
  });
  expect(robotValidator.description).toContain("RobotAdmin");
  expect(robotValidator.description).not.toContain("BaseTable");
  expect(described.capabilities.some(({ id }) => id.includes("approval-flow"))).toBe(false);
  expect(robotRpc[1].error.message).toMatch(/不|未开放/);
  expect(existsSync(path.join(robot, ".wl-skills/state/kit/runs"))).toBe(false);

  const outputPath = "nested-robot/blueprint.json";
  const wlRpc = rpc(wl, [["tools/list"], ["tools/call", { name: "wls_validate_page", arguments: { path: "nested-robot" } }],
    ["tools/call", { name: "wls_template_extract", arguments: { path: "src/views/Demo", outputPath, confirmWrite: true } }]]);
  expect(wlRpc[0].result.tools.some(({ name }) => name === "wls_menu_query")).toBe(true);
  expect(wlRpc[1].error.message).toMatch(/超出当前 MCP 项目范围/);
  expect(wlRpc[2].error.message).toMatch(/超出当前 MCP 项目范围/);
  expect(existsSync(path.join(wl, outputPath))).toBe(false);
});

test("公司页面检查的 CLI 任务和 MCP 同一回执使用检查技能", () => {
  const root = project("wl-jh");
  const file = path.join(root, "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  Object.assign(pkg.dependencies, { "@jhlc/common-core": "*", "ag-grid-community": "*", "element-plus": "*" });
  writeFileSync(file, JSON.stringify(pkg));
  const runId = "check-wl-jh";
  const target = "src/views/Demo/index.vue";
  const response = cli(root, "task", "检查订单列表页面的表格和按钮样式", "--target", target, "--run-id", runId, "--json");
  expect(response.status, response.stderr).toBe(0);
  const result = JSON.parse(response.stdout);
  expect(result).toMatchObject({ selectedSkills: ["convention-audit"], action: { mode: "inspect" },
    pageDelivery: { stage: "inspect-code" }, requiredChecks: ["validate"] });
  expect(result.requiredFiles.some(path => path.includes("page-codegen"))).toBe(false);
  const [status] = rpc(root, [["tools/call", { name: "wls_status", arguments: { runId } }]]);
  expect(status.result.structuredContent).toMatchObject({ runId, decision: { selectedSkills: ["convention-audit"] } });
  expect(status.result.content[0].text).not.toContain("page-codegen");
});

test("RobotAdmin MCP 规划和同任务状态均说明模板与表格要求不一致", () => {
  const root = project("robot-admin");
  const runId = "robot-table-choice";
  const [plan] = rpc(root, [["tools/call", { name: "wls_task", arguments: {
    task: "使用 MachTable 生成销售列表", targets: ["src/views/Demo"], runId,
  } }]]);
  expect(plan.result.structuredContent).toMatchObject({ status: "gap", selectedSkills: [], ready: false });
  expect(plan.result.content[0].text).toMatch(/C_Table.*MachTable/);
  const [status] = rpc(root, [["tools/call", { name: "wls_status", arguments: { runId } }]]);
  expect(status.result.structuredContent).toMatchObject({ runId, deliveryProgress: { status: "blocked" } });
  expect(status.result.content[0].text).toContain("validate-page");
});

test("RobotAdmin 详情任务在 MCP 计划与查询中保留已选表格和只读范围", () => {
  const root = project("robot-admin");
  const runId = "drawer-plan";
  const [plan] = rpc(root, [["tools/call", { name: "wls_task", arguments: {
    task: "生成带只读详情抽屉的用户列表", targets: ["src/views/Demo"], runId,
  } }]]);
  const [status] = rpc(root, [["tools/call", { name: "wls_status", arguments: { runId } }]]);
  const expected = { pattern: "list-detail", tableComponent: "C_Table" };
  expect(plan.result.structuredContent.pageDelivery).toMatchObject(expected);
  expect(status.result.structuredContent.notice.pageDelivery).toMatchObject(expected);
  for (const { result } of [plan, status]) expect(result.content[0].text).toContain("detailFields");
});

test("RobotAdmin MCP 只对实际选定的 MachTable 提供专用生成提示，保留同任务选择", () => {
  const root = project("robot-admin");
  require("./fixtures/robot-mach.cjs")(root);
  const runId = "mach-table-choice";
  const [plan] = rpc(root, [["tools/call", { name: "wls_task", arguments: {
    task: "使用 MachTable 生成销售列表", targets: ["src/views/Demo"], runId,
  } }]]);
  expect(plan.result.structuredContent).toMatchObject({ status: "matched", selectedSkills: ["page-codegen"],
    pageDelivery: { tableComponent: "MachTable" } });
  expect(plan.result.content[0].text).toContain("tableComponent");
  const [status] = rpc(root, [["tools/call", { name: "wls_status", arguments: { runId } }]]);
  expect(status.result.structuredContent.notice.pageDelivery.tableComponent).toBe("MachTable");
  expect(status.result.content[0].text).toContain("MachTable");
  for (const task of ["按 MachTable 生成一个销售列表", "MachTable 生成订单列表", "新建 mach-table 用户列表", "生成用户列表，表格组件为 MachTable"]) {
    expect(route(root, task).pageDelivery?.tableComponent, task).toBe("MachTable");
  }
  for (const task of ["参考 MachTable 和 C_Table 的效果，生成用户列表", "生成列表，使用 C_Table，不用 MachTable"]) {
    expect(route(root, task).pageDelivery?.tableComponent, task).toBe("C_Table");
  }
  for (const task of ["用 C_Table 和 MachTable 生成销售列表", "生成销售列表，使用 MachTable 和 C_Table"]) {
    expect(route(root, task).status, task).toBe("gap");
  }
});

test("RobotAdmin MCP 状态默认精简输出，完整回执和华新原入口仍可读取", () => {
  const robot = project("robot-admin");
  const runId = "robot-status-view";
  runTaskAction("task", { projectRoot: robot, task: "生成用户查询列表", targets: ["src/views/Demo"], runId });
  const [compact, full] = rpc(robot, [["tools/call", { name: "wls_status", arguments: { runId } }],
    ["tools/call", { name: "wls_status", arguments: { runId, detail: "full" } }]]);
  expect(compact.result.structuredContent).toMatchObject({ runId, detail: "summary", recordsCount: expect.any(Number),
    kitProfile: { id: "robot-admin" }, notice: { nextActions: expect.any(Array) } });
  expect(compact.result.structuredContent.records).toBeUndefined();
  expect(compact.result.content).toHaveLength(1);
  expect(full.result.structuredContent.records).toEqual(expect.any(Array));
  expect(full.result.content).toHaveLength(2);
  expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(full).length / 2);
  const cliSummary = cli(robot, "status", "--run-id", runId, "--json", "--detail", "summary");
  expect(cliSummary.status, cliSummary.stderr).toBe(0);
  expect(JSON.parse(cliSummary.stdout)).toEqual(compact.result.structuredContent);
  const [wl] = rpc(project("wl-jh"), [["tools/call", { name: "wls_status", arguments: {} }]]);
  expect(wl.result.structuredContent.detail).toBe("summary");
  expect(wl.result.content).toHaveLength(1);
});

test("工作区别名不得跨预设边界，同项目别名与正常子项目路由仍可用", () => {
  const root = project("wl-jh");
  const own = path.join(root, "src/views/Demo");
  const child = path.join(root, "robot");
  const childView = path.join(child, "src/views/Demo");
  mkdirSync(childView, { recursive: true });
  bind(child, "robot-admin");
  writeFileSync(path.join(childView, "index.vue"), "<template><main /></template>");
  symlinkSync(own, path.join(child, "parent-alias"), "dir");
  symlinkSync(childView, path.join(root, "child-alias"), "dir");
  symlinkSync(own, path.join(root, "own-alias"), "dir");
  symlinkSync(childView, path.join(child, "own-alias"), "dir");

  const action = (target, operation = "route") => runTaskAction(operation, {
    task: "规范检查", projectRoot: root, targets: [target], runId: "workspace-aliases",
  });
  for (const target of ["robot/parent-alias/index.vue", "child-alias/index.vue"]) {
    expect(action(target, "task")).toMatchObject({ status: "needs-context", ready: false,
      scope: { reason: "target-outside-authorized-project" } });
    expect(() => resolveKitProjectPath(root, target)).toThrow(/项目边界/);
  }
  expect(existsSync(path.join(root, ".wl-skills/state/kit/runs"))).toBe(false);
  expect(action("own-alias/index.vue")).toMatchObject({ ready: true, kitProfile: { id: "wl-jh" } });
  for (const target of ["robot/src/views/Demo/index.vue", "robot/own-alias/index.vue"]) {
    expect(action(target)).toMatchObject({ ready: true, kitProfile: { id: "robot-admin" } });
  }
  const [blocked] = rpc(root, [["tools/call", { name: "wls_validate_page", arguments: { path: "robot/parent-alias" } }]]);
  expect(blocked.error.message).toMatch(/超出当前 MCP 项目范围/);
});

test("停用 Kit 的 WL 工程只展示诊断入口", () => {
  const root = project("wl-jh");
  writeFileSync(path.join(root, ".wl-skills-scope.json"), '{"schemaVersion":1,"projectType":"pc","packages":{"kit":false}}');
  for (const explicit of [true, false]) {
    const result = describeProject(root, explicit);
    expect(result.constraints).toMatchObject({ inventoryScope: "current-project", availability: "not-applicable", effectiveMode: null });
    expect(result.inventory.skills).toEqual([]);
    expect(result.inventory.commands.map(({ name }) => name)).toContain("profile");
    expect(result.inventory.commands.map(({ name }) => name)).not.toContain("scenario");
    expect(result.inventory.commands.map(({ name }) => name)).not.toContain("validate");
    expect(result.executors ?? []).toEqual([]);
    expect(result.operations.some(({ id }) => id === "task")).toBe(false);
  }
  const [init, list] = rpc(root, [["initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } }], ["tools/list"]]);
  expect(init.result.instructions).toContain("当前可使用项目诊断工具");
  expect(init.result.instructions).toContain("明确禁用");
  expect(init.result.instructions).not.toContain("wl-jh");
  expect(list.result.tools.map(({ name }) => name)).toEqual(["wls_route", "wls_explain", "wls_status", "wls_doctor_host"]);
});

test("WL 蓝图、镜像与快照拒绝嵌套项目并保留同项目预览和写入", () => {
  const root = project("wl-jh");
  const own = "src/views/Demo";
  const child = "src/views/Nested";
  const nested = path.join(root, child);
  mkdirSync(path.join(nested, "src/views/Child"), { recursive: true });
  bind(nested, "robot-admin");
  writeFileSync(path.join(nested, "src/views/Child/index.vue"), "<template><main /></template>");
  writeFileSync(path.join(root, own, "data.ts"), "export const usePage = () => ({});\n");
  const pkg = readFileSync(path.join(root, "package.json"), "utf8");
  const extract = ["template", "extract", "--path", own, "--json"];
  expect(JSON.parse(cli(root, ...extract).stdout)).toMatchObject({ ok: true, state: "preview" });
  const output = "src/views/blueprint.json";
  expect(JSON.parse(cli(root, ...extract, "--confirm", "--output", output).stdout)).toMatchObject({ state: "written", outputPath: output });
  const nestedOutput = `${child}/blueprint.json`;
  for (const action of ["extract", "mirror"]) {
    const run = (...args) => cli(root, "template", action, ...args);
    const blocked = run("--path", own, "--confirm", "--output", nestedOutput);
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain("项目边界");
    expect(run("--path", own, "--confirm", "--output", "package.json").status).toBe(1);
    expect(run("--path", `${child}/src/views/Child`).status).toBe(1);
  }
  expect(existsSync(path.join(root, nestedOutput))).toBe(false);
  expect(readFileSync(path.join(root, "package.json"), "utf8")).toBe(pkg);
  writeFileSync(path.join(root, nestedOutput), readFileSync(path.join(root, output)));
  expect(JSON.parse(cli(root, "snapshot", "--json").stdout).pages.map(page => page.path)).toEqual([own]);
  expect(JSON.parse(cli(root, "template", "search", "--path", "src/views", "--json").stdout).items.map(item => item.path)).toEqual([output]);
  expect(cli(root, "template", "validate", "--path", nestedOutput).status).toBe(1);
  const [scan] = rpc(root, [["tools/call", { name: "wls_code_scan", arguments: { path: "src/views" } }]]);
  expect(scan.result.content[0].text).toContain("src/views/Demo");
  expect(scan.result.content[0].text).not.toContain("src/views/Nested");
});

test("WL API 契约校验预览和确认的真实项目路径，拒绝停用 Kit", () => {
  const root = project("wl-jh");
  mkdirSync(path.join(root, "nested"));
  bind(path.join(root, "nested"), "robot-admin");
  const init = ["contract", "init", "--contract-id", "mdm-task", "--service", "mdm", "--resource", "mdmTask",
    "--module", "task", "--permission-prefix", "mdm_task", "--json"];
  const preview = cli(root, ...init, "--output", "nested/contract.json");
  expect(preview.status).toBe(1);
  expect(preview.stderr).toContain("项目边界");
  expect(cli(root, ...init, "--output", "nested/contract.json", "--confirm").status).toBe(1);
  expect(existsSync(path.join(root, "nested/contract.json"))).toBe(false);
  expect(JSON.parse(cli(root, ...init, "--output", "docs/contract.json", "--confirm").stdout)).toMatchObject({ preview: false, output: "docs/contract.json" });
  writeFileSync(path.join(root, "nested/copy.json"), readFileSync(path.join(root, "docs/contract.json")));
  expect(cli(root, "contract", "validate", "--input", "nested/copy.json").stderr).toContain("项目边界");
  if (process.platform !== "win32") {
    const outside = project("robot-admin");
    symlinkSync(outside, path.join(root, "linked"), "dir");
    expect(cli(root, ...init, "--output", "linked/contract.json", "--confirm").stderr).toContain("路径越界");
    expect(existsSync(path.join(outside, "contract.json"))).toBe(false);
  }
  writeFileSync(path.join(root, ".wl-skills-scope.json"), JSON.stringify({ schemaVersion: 1, projectType: "pc", packages: { kit: false } }));
  expect(cli(root, "contract", "profile").stderr).toContain("明确禁用");
});


test("未绑定的 Robot 项目在任务、状态、协议和 MCP 中共享预设提示，保持只读", () => {
  const root = project();
  const packageFile = path.join(root, "package.json");
  const pkg = JSON.parse(readFileSync(packageFile, "utf8"));
  pkg.dependencies["@robot-admin/naive-ui-components"] = "*";
  writeFileSync(packageFile, JSON.stringify(pkg));
  writeFileSync(path.join(root, "src/views/Demo/index.vue"), '<template><ListTable /></template>\n<script setup lang="ts">\nimport { C_Table as ListTable } from "@robot-admin/naive-ui-components/C_Table"\n</script>');
  const before = readFileSync(packageFile, "utf8");
  const result = route(root, "生成用户管理列表页");
  expect(result).toMatchObject({ status: "gap", ready: false, kitProfile: { id: "common", bindingStatus: "unbound",
    recommendation: { profileId: "robot-admin", confidence: "verified" } } });
  expect(result.notice.summary).toContain("项目尚未绑定 Kit 预设，当前只启用通用检查");
  expect(result.notice.nextActions).toContainEqual(expect.objectContaining({ code: "bind-kit-profile", commandHint: "wl-skills init --kit-profile robot-admin", requiresConfirmation: true }));
  expect(result.notice.profileBinding.choices.map(({ id }) => id)).toEqual(["wl-jh", "robot-admin"]);
  expect(result.notice.profileBinding.message).toContain("试用阶段");
  expect(result.gaps[0].suggestion).toContain("wl-skills profile --kit-profile robot-admin");
  const status = runTaskAction("status", { projectRoot: root });
  expect(status.notice.profileBinding).toEqual(result.notice.profileBinding);
  const protocol = describeProject(root);
  expect(protocol.constraints.profileBinding).toEqual(result.notice.profileBinding);
  const [init, listed] = rpc(root, [["initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } }], ["tools/list"]]);
  expect(init.result.instructions).toContain(result.notice.profileBinding.message);
  expect(listed.result._meta.kit.profileBinding).toEqual(result.notice.profileBinding);
  expect(listed.result.tools.some(({ name }) => name === "wls_menu_query")).toBe(false);
  expect(readFileSync(packageFile, "utf8")).toBe(before);
  expect(existsSync(path.join(root, ".wl-skills"))).toBe(false);
});

test("线索不足和混合依赖保留通用检查，移动项目不建议绑定 PC 预设", () => {
  const root = project();
  const pkgPath = path.join(root, "package.json");
  expect(route(root, "页面规范检查").notice.profileBinding).toMatchObject({ message: expect.stringContaining("线索不足") });
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  pkg.dependencies["@robot-admin/naive-ui-components"] = "*";
  pkg.dependencies["@jhlc/common-core"] = "*";
  writeFileSync(pkgPath, JSON.stringify(pkg));
  const ambiguous = route(root, "生成用户管理列表页");
  expect(ambiguous.notice.profileBinding.message).toContain("多套技术栈");
  expect(ambiguous.notice.nextActions.some(({ code }) => code === "bind-kit-profile")).toBe(false);
  pkg.dependencies["@dcloudio/uni-app"] = "*";
  writeFileSync(pkgPath, JSON.stringify(pkg));
  const mobile = route(root, "页面规范检查");
  expect(mobile.status).toBe("not-applicable");
  expect(mobile.notice.profileBinding).toMatchObject({ message: expect.stringContaining("不适用"), actions: [] });
  expect(mobile.notice.nextActions.some(({ code }) => code === "bind-kit-profile")).toBe(false);
});


test("未接入的项目可得到建议，但路由和能力目录保持诊断状态", () => {
  const root = project();
  const packageFile = path.join(root, "package.json");
  const pkg = { dependencies: { vue: "*", "@robot-admin/naive-ui-components": "*" } };
  writeFileSync(packageFile, JSON.stringify(pkg));
  const result = route(root, "页面规范检查");
  expect(result.status).toBe("not-applicable");
  expect(result.notice.profileBinding.message).toContain("项目尚未接入 Kit，当前仅提供只读诊断");
  expect(result.notice.profileBinding.message).toContain("根据依赖线索建议 robot-admin");
  expect(describeProject(root).inventory.skills).toEqual([]);
  expect(rpc(root, [["tools/list"]])[0].result.tools.map(({ name }) => name)).not.toContain("wls_validate_page");
  expect(JSON.parse(readFileSync(packageFile, "utf8"))).toEqual(pkg);
  expect(existsSync(path.join(root, ".wl-skills"))).toBe(false);
});
