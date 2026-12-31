import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { runTaskAction } = require("../lib/task-integration");
const roots = [];

function project(profile) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-page-delivery-"));
  roots.push(root);
  const manifest = { name: "kit-page-delivery-fixture", private: true, dependencies: { vue: "^3.5.0", "@agile-team/wl-skills-kit": "*" } };
  if (profile) manifest.wlSkills = { kit: { profile } };
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(manifest));
  return root;
}

afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

describe("Kit page deliverable routing", () => {
  it.each(["我希望使用 MachTable 生成订单查询列表", "根据原型生成一个 MachTable 的列表页面", "生成订单列表（mach-table）",
    "生成订单列表，沿用现有的 NDataTable"])("keeps requests for %s separate from built-in output", task => {
    for (const profile of ["wl-jh", "robot-admin"]) {
      const result = runTaskAction("route", { projectRoot: project(profile), task });
      expect(result).toMatchObject({ status: "gap", ready: false, requiredChecks: [], selectedSkills: [],
        pageDelivery: { stage: "produce-code", blocked: true } });
      expect(result.reason).toContain(profile === "robot-admin" ? "C_Table" : "BaseTable");
    }
  });

  it("keeps template restrictions out of project review, historical references and explanations", () => {
    for (const profile of ["wl-jh", "robot-admin"]) {
      const projectRoot = project(profile);
      const route = task => runTaskAction("route", { projectRoot, task });
      expect(route("检查已用 MachTable 生成的订单列表页面")).toMatchObject({ status: "matched",
        selectedSkills: ["convention-audit"], action: { mode: "inspect" } });
      for (const task of ["上次使用 MachTable，现在生成用户列表", "不要使用 MachTable，基于原型做一个订单列表", "参考 MachTable 的交互，生成用户列表"]) {
        expect(route(task), task).toMatchObject({ status: "matched", selectedSkills: ["page-codegen"], pageDelivery: { stage: "produce-code" } });
      }
      for (const task of ["生成订单列表，仅说明步骤", "生成订单列表怎么做？"]) {
        const result = route(task);
        expect(result).toMatchObject({ action: { checksAllowed: false }, requiredChecks: [] });
        expect(result.deliveryProgress).toBeUndefined();
        expect(result.notice.summary).not.toContain("预览只读列表");
      }
    }
  });

  it("checks explicit template exclusions without switching the bound profile", () => {
    const route = (profile, task) => runTaskAction("route", { projectRoot: project(profile), task });
    for (const task of ["生成订单列表，不用 `C_Table`", "生成列表，使用 AG Grid", "生成列表，分页用 el-pagination",
      "使用 C_Table 生成带导出按钮的用户列表"]) expect(route("robot-admin", task), task).toMatchObject({ status: "gap", ready: false });
    expect(route("wl-jh", "用 C_Table 生成订单列表")).toMatchObject({ status: "gap" });
    expect(route("robot-admin", "使用 C_Table 生成订单列表")).toMatchObject({ status: "matched", ready: true });
  });
  it.each(["生成订单列表怎么做？", "这个项目里怎么批量创建菜单？只说明怎么预览，不调用远端服务。", "如何分配菜单权限"])("keeps a usage question read-only: %s", task => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task });
    expect(result.action).toMatchObject({ mode: "explain", checksAllowed: false });
    expect(result.notice.nextActions.map(item => item.code)).not.toContain("backend-operation");
  });
  it.each([["检查已创建的菜单", "wls_menu_query"], ["查询刚刚新增的角色", "wls_role_query"], ["查看已修改的字典", "wls_dict_query"]])("routes existing objects to queries: %s", (task, tool) => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task });
    expect(result.backendWorkflow).toMatchObject({ goal: "query", tools: [tool] });
  });
  it.each(["根据截图生成原型界面，先不改业务源码", "输出低保真原型界面", "输出订单管理页面的设计稿", "使用 MachTable 做一个订单列表原型"])("reports a design gap for %s across presets", task => {
    for (const profile of ["wl-jh", "robot-admin", "common", undefined]) {
      const result = runTaskAction("route", { projectRoot: project(profile), task });
      expect(result).toMatchObject({ status: "gap", ready: false, selectedSkills: [], requiredFiles: [], requiredChecks: [],
        notice: { pageDelivery: { stage: "render-prototype", blocked: true } } });
      expect(result.notice.nextActions).toContainEqual(expect.objectContaining({ message: expect.stringContaining("设计") }));
    }
  });

  it.each(["生成订单查询列表代码", "根据详设生成订单查询列表代码", "开发订单列表"])("routes %s only to an applicable preset skill", task => {
    for (const profile of ["wl-jh", "robot-admin"]) {
      const result = runTaskAction("route", { projectRoot: project(profile), task });
      expect(result).toMatchObject({ status: "matched", ready: true, selectedSkills: ["page-codegen"],
        action: { mode: "apply", businessWritesAuthorized: false }, requiredChecks: ["validate"] });
      expect(result.resources.find(resource => resource.resourceId.endsWith("page-codegen/SKILL.md")).physicalPath)
        .toContain(profile === "wl-jh" ? "/files/.wl-skills/" : "/profiles/robot-admin/");
    }
    for (const profile of ["common", undefined]) {
      const result = runTaskAction("route", { projectRoot: project(profile), task });
      expect(result).toMatchObject({ status: "gap", ready: false, selectedSkills: [], requiredChecks: [] });
      if (!profile) expect(result.profileBinding.choices.map(({ id }) => id)).toEqual(["wl-jh", "robot-admin"]);
    }
  });

  it.each([
    "生成主从表的订单详情页面",
    "生成用户列表，详情需要从独立接口获取",
    "生成用户列表并跳转查看详情",
    "生成用户列表，带详情编辑",
    "生成用户列表并注册详情路由",
    "生成订单编辑页面代码",
    "生成用户管理列表页面，同时同步菜单",
    "生成用户管理列表并新建菜单",
    "生成用户管理查询列表并注册路由",
    "开发一个新页面，并生成相应 API 契约",
    "将这个 HTML 原型转成 Vue 源码",
    "生成用户查询列表，带导出按钮",
    "生成用户查询列表，有删除按钮",
    "生成用户查询列表，然后实现批量导出",
    "生成用户查询列表并发送通知",
  ])("does not offer RobotAdmin list codegen for %s", task => {
    const result = runTaskAction("route", { projectRoot: project("robot-admin"), task });
    expect(result).toMatchObject({ status: "gap", ready: false, selectedSkills: [], requiredFiles: [], requiredChecks: [] });
    expect(result.notice.summary).toContain("只读");
  });

  it.each([
    "做一个用户查询列表",
    "生成用户列表不需要导出按钮",
    "生成用户列表，带查询表单",
    "生成导出日志列表",
    "生成用户列表并实现分页",
  ])("supports the requested read-only RobotAdmin scope for %s", task => {
    const result = runTaskAction("route", { projectRoot: project("robot-admin"), task });
    expect(result).toMatchObject({ status: "matched", ready: true, selectedSkills: ["page-codegen"] });
  });

  it.each(["检查 RobotAdmin 页面规范", "审查用户列表的命名和加载状态"])("matches normal audit phrasing %s", task => {
    const result = runTaskAction("route", { projectRoot: project("robot-admin"), task });
    expect(result).toMatchObject({ status: "matched", ready: true, selectedSkills: ["convention-audit"], action: { mode: "inspect" } });
  });

  it("keeps two requested generated pages visible as distinct scopes", () => {
    const result = runTaskAction("route", { projectRoot: project("robot-admin"), task: "生成用户列表并生成角色列表" });
    expect(result).toMatchObject({ status: "ambiguous", ready: false });
  });

  it("distinguishes a platform object name from a separate platform operation", () => {
    const projectRoot = project("wl-jh");
    expect(runTaskAction("route", { projectRoot, task: "创建菜单管理列表页面" })).toMatchObject({ status: "matched", selectedSkills: ["page-codegen"] });
    expect(runTaskAction("route", { projectRoot, task: "生成用户管理列表页面，同时同步菜单" })).toMatchObject({ status: "ambiguous", ready: false });
  });

  it("keeps business flowcharts separate from explicit page extraction", () => {
    const projectRoot = project("wl-jh");
    const route = task => runTaskAction("route", { projectRoot, task });
    expect(route("整理需求设计说明书，画出销售审批流程图，暂不写代码。").selectedSkills).not.toContain("prototype-scan");
    expect(route("整理需求文档中的流程图，提取页面清单").selectedSkills).toContain("prototype-scan");
    expect(route("生成计划管理列表页").action.mode).toBe("apply");
    expect(route("根据已评审的需求生成销售订单列表页，先给前端实现计划。")).toMatchObject({
      action: { mode: "plan", checksAllowed: false }, requiredChecks: [], pageDelivery: { previewOnly: true },
    });
  });

  it("records the specification stage and its next action with the same runId without running source checks", () => {
    const projectRoot = project("wl-jh");
    const run = runTaskAction("task", { projectRoot, task: "解析已有原型，输出页面清单" });
    expect(run).toMatchObject({ selectedSkills: ["prototype-scan"], requiredChecks: [], executionStatus: "not-executed",
      notice: { pageDelivery: { stage: "parse-specification" } } });
    expect(run.notice.nextActions.map(({ code }) => code)).not.toContain("execute-required-checks");
    const status = runTaskAction("status", { projectRoot, runId: run.runId });
    expect(status).toMatchObject({ runId: run.runId, pendingChecks: [], tools: [], notice: { pageDelivery: { stage: "parse-specification" } } });
  });

  it("routes canonical spec paths to the spec parser without assuming unverified RobotAdmin coverage", () => {
    const projectRoot = project("wl-jh");
    const target = ".wl-skills/docs/spec/sales/ch1-3.md";
    fs.mkdirSync(path.join(projectRoot, path.dirname(target)), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, target), "# 仿真标准详设\n");
    const input = { projectRoot, task: "解析已有原型，输出页面清单", targets: [target] };
    expect(runTaskAction("route", input)).toMatchObject({ selectedSkills: ["spec-doc-parse"], requiredChecks: [] });
    expect(runTaskAction("route", { ...input, skill: "prototype-scan" })).toMatchObject({ status: "gap", ready: false, selectedSkills: [] });
    expect(runTaskAction("route", { projectRoot: project("robot-admin"), task: input.task })).toMatchObject({ status: "gap", selectedSkills: [] });
    expect(runTaskAction("route", { projectRoot, task: "先解析截图再生成订单查询列表页" })).toMatchObject({ status: "ambiguous", ready: false });
  });

  it.each(["wl-jh", "robot-admin", "common", undefined])("treats checking generated code as inspection under preset %s", profile => {
    const projectRoot = project(profile);
    const result = runTaskAction("route", { projectRoot, task: "校验生成的订单管理页面" });
    expect(result).toMatchObject({ status: "matched", selectedSkills: ["convention-audit"], action: { mode: "inspect", checksAllowed: true } });
    expect(runTaskAction("route", { projectRoot, task: "校验生成的订单管理页面，不要检查" })).toMatchObject({ action: { mode: "inspect", checksAllowed: false } });
    expect(runTaskAction("route", { projectRoot, task: "上次生成页面原型，本次只校验已有源码" }).notice.pageDelivery).toBeUndefined();
  });
});

describe("Kit conversational requests", () => {
  it.each([
    ["批量建菜单", "menu-sync", "backend-preview"], ["帮我建一个销售菜单", "menu-sync", "backend-preview"],
    ["建个菜单", "menu-sync", "backend-preview"], ["查看菜单", "menu-sync", "backend-query"],
    ["看一下菜单", "menu-sync", "backend-query"], ["create menu", "menu-sync", "backend-preview"],
    ["查一下有哪些角色", "permission-sync", "backend-query"], ["查询用户角色列表", "permission-sync", "backend-query"],
    ["查看角色", "permission-sync", "backend-query"], ["查询角色可分配菜单", "permission-sync", "backend-query"],
    ["给仓库管理员分配菜单", "permission-sync", "backend-preview"], ["别建菜单，帮我查字典", "dict-sync", "backend-query"],
    ["获取字典", "dict-sync", "backend-query"], ["帮我查下字典", "dict-sync", "backend-query"],
    ["新建审批流程", "approval-flow", "flow-template-generate"], ["新增审批流程", "approval-flow", "flow-template-generate"], ["给订单创建审批流", "approval-flow", "flow-template-generate"],
    ["查看审批流", "approval-flow", "backend-query"],
    ["检查已有的订单列表页", "convention-audit", "validate"], ["优化角色列表页", "code-fix", "validate"],
    ["优化现有订单管理页", "code-fix", "validate"],
    ["修复 AGGrid 列宽问题", "code-fix", "validate"], ["已有列表页加载失败时 loading 不关闭，请修复", "code-fix", "validate"],
    ["帮我做一个销售订单的列表", "page-codegen", "validate"],
  ])("preserves action and object in %s", (task, skill, check) => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task });
    expect(result.selectedSkills).toEqual([skill]);
    expect(result.requiredChecks).toContain(check);
    expect(result.action.checksAllowed).toBe(true);
  });
  it.each(["生成订单列表后请创建菜单", "生成订单列表后帮我生成审批流程", "生成订单列表后帮我建菜单", "生成订单列表后请添加菜单", "生成订单列表后批量建菜单", "新增列表页后请帮忙创建一个菜单", "生成订单列表再帮我查一下角色", "生成订单列表，然后给仓库管理员分配菜单", "批量建菜单", "查询角色列表"])("reports a RobotAdmin gap for %s", task => {
    const result = runTaskAction("route", { projectRoot: project("robot-admin"), task });
    expect(result).toMatchObject({ status: "gap", ready: false, selectedSkills: [] });
  });
  it.each(["生成订单列表并创建菜单", "生成订单列表后请创建菜单", "生成订单列表后帮我生成审批流程", "生成订单列表后帮我建菜单", "生成订单列表后请添加菜单", "生成订单列表后批量建菜单", "查询菜单和角色"])("preserves compound stages for %s", task => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task });
    expect(result).toMatchObject({ status: "ambiguous", ready: false });
  });
});

it.each(["查看角色的菜单", "删除字典", "删除角色"])("does not replace an unsupported operation with an unrelated call for %s", task => {
  const result = runTaskAction("route", { projectRoot: project("wl-jh"), task });
  expect(result).toMatchObject({ status: "gap", ready: false, selectedSkills: [], requiredChecks: [] });
});

it.each(["生成订单列表后不要创建菜单", "生成订单列表后别添加菜单", "生成售后查询列表"])("keeps list-only requests available in both profiles for %s", task => {
  for (const profile of ["wl-jh", "robot-admin"]) {
    const result = runTaskAction("route", { projectRoot: project(profile), task });
    expect(result).toMatchObject({ status: "matched", selectedSkills: ["page-codegen"] });
  }
});

describe("WL conversational checks keep their actual scope", () => {
  it.each(["检查订单列表页面的表格、按钮样式与滚动条", "只校验订单列表页，不生成代码", "核对销售管理页的布局",
    "复核订单列表页的表单样式", "检查 AGGrid 分页", "检查 Vue 页面表格和按钮样式", "查看订单列表页表格样式"])("resolves a page noun in %s as inspection", task => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task, targets: ["src/views/orders/index.vue"] });
    expect(result).toMatchObject({ selectedSkills: ["convention-audit"], action: { mode: "inspect", checksAllowed: true },
      requiredChecks: ["validate"], pageDelivery: { stage: "inspect-code" } });
    expect(result.notice.summary).not.toContain("page-codegen");
  });

  it.each([
    ["核对订单列表页面的接口契约", "api-contract"],
    ["检查订单列表页面的状态列和类型列的字典标签", "status-column-audit"],
    ["检查订单列表页并修复按钮样式", "code-fix"],
    ["创建订单列表页面", "page-codegen"],
    ["检查订单列表页，不要运行检查", "convention-audit"],
  ])("preserves explicit operation and scope for %s", (task, skill) => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task, targets: ["src/views/orders/index.vue"] });
    expect(result.selectedSkills).toEqual([skill]);
    if (task.includes("不要运行")) expect(result.action.checksAllowed).toBe(false);
  });

  it.each(["审计订单页面", "检查炼钢调度页面工单互换后主从表不同步"])("stays read-only for %s", task => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task });
    expect(result).toMatchObject({ selectedSkills: ["convention-audit"], action: { mode: "inspect", businessWritesAuthorized: false } });
  });

  it("does not infer a page audit from a SQL query hint", () => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task: "检查后端 SQL 查询提示是否正确" });
    expect(result.selectedSkills).toEqual([]);
    expect(result.requiredChecks).toEqual([]);
  });

  it.each([
    ["上次让我建菜单，这次只检查代码规范", "convention-audit"],
    ["检查订单页面代码规范", "convention-audit"],
    ["核对配料站查询提示是否遗漏", "convention-audit"],
    ["检查炼钢配料站查询反馈漏加问题", "convention-audit"],
    ["优化订单查询页，别改后端", "code-fix"],
    ["前端订单页联调，后端接口有变更", "api-contract"],
  ])("chooses the current request without activating menu tools for %s", (task, skill) => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task });
    expect(result).toMatchObject({ status: "matched", selectedSkills: [skill] });
    expect(result.backendWorkflow).toBeUndefined();
  });

  it("does not turn an ordinary interaction change into remediation of an audit report", () => {
    const result = runTaskAction("route", { projectRoot: project("wl-jh"), task: "为各个工位补齐查询反馈" });
    expect(result).toMatchObject({ selectedSkills: [], changeScope: { kind: "batch-pages" } });
    expect(result.requiredChecks).toContain("batch-page-behavior");
  });
});
