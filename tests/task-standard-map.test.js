import { describe, it, expect } from "vitest";
const { decideTask, taskCatalog } = require("../lib/task-integration.js");
const mapping = require("../files/.wl-skills/standards/task-map.json");
const writeChecks = ["backend-preview", "backend-apply", "backend-postverify"];
describe("canonical task standard mapping", () => {
  it("covers every skill with specialized rules", () => {
    const catalog = taskCatalog();
    expect(Object.keys(mapping.skills).sort()).toEqual(catalog.map((item) => item.id).sort());
    expect(catalog.find((item) => item.id === "page-codegen").rules).toContain("01-toolchain");
    expect(catalog.find((item) => item.id === "menu-sync").rules.every((id) => id.startsWith("07-"))).toBe(true);
    expect(Object.keys(mapping.skillPolicies).sort()).toEqual(catalog.map((item) => item.id).sort());
    expect(catalog.every((item) => item.domain && item.baselinePolicy && item.checks.length)).toBe(true);
  });
  it("adds form/state constraints and isolates Git-only operations", () => {
    const form = decideTask({ task: "创建页面包含表单和 Pinia 状态管理", targets: ["src/Foo.vue"], skill: "page-codegen" });
    expect(form.requiredRules.some((id) => id.startsWith("11-"))).toBe(true);
    expect(form.requiredRules.some((id) => id.startsWith("10-"))).toBe(true);
    expect(form.ruleDetails.every((rule) => rule.source.endsWith(".md"))).toBe(true);
    const git = decideTask({ task: "git push 当前分支", targets: ["src/Foo.vue"] });
    expect(git.requiredRules.every((id) => id.startsWith("08-"))).toBe(true);
    expect(git.requiredChecks).toEqual([]);
  });
  it.each([
    ["创建菜单", "menu-sync"], ["批量创建 10 个菜单，先预览", "menu-sync"], ["批量新增三个字典", "dict-sync"],
    ["批量创建2个角色", "permission-sync"], ["创建五个权限码", "permission-sync"], ["给 3 个角色分配菜单", "permission-sync"],
    ["不要创建页面，只创建菜单", "menu-sync"], ["创建菜单后提交", "menu-sync"], ["创建菜单并校验 planHash", "menu-sync"],
    ["为 Vue 项目创建 10 个菜单", "menu-sync"], ["为生产台账创建菜单", "menu-sync"],
    ["导航里的质检放到库存前面。菜单 502 顺序改成 5，菜单 501 保持 10。只看排序预览，页面、路由、权限和后端数据都先别动。", "menu-sync"],
    ["查一下当前菜单，再把菜单 502 顺序改成 5", "menu-sync"],
    ["把质检菜单置顶，先做实际预览", "menu-sync"],
  ])("routes %s by its capability domain without page checks", (task, expected) => {
    const decision = decideTask({ task, targets: [] });
    expect(decision.status).toBe("matched");
    expect(decision.selectedSkills).toEqual([expected]);
    expect(decision.baselineRules).toEqual([]);
    expect(decision.requiredChecks).toEqual(task.includes("只看排序预览") ? ["backend-preview"] : writeChecks);
    expect(decision.requiredRules.every((id) => /^(06|07)-/.test(id))).toBe(true);
    expect(decision.backendWorkflow.applyRequires).toBe("explicit-confirmation-and-matching-planHash");
  });
  it.each([
    ["可用角色有哪些", "wls_role_query"], ["角色列表查一下", "wls_role_query"],
    ["Do not create menus. Just query the roles.", "wls_role_query"],
    ["打开 index.vue，帮我看看角色", "wls_role_query"], ["帮我看下菜单", "wls_menu_query"],
    ["帮我看一眼字典", "wls_dict_query"], ["看看审批流", "wls_flow_query"],
    ["查询可分配菜单", "wls_assignable_menus_query"], ["查看可授权菜单", "wls_assignable_menus_query"],
    ["看下这个页面的权限码", "wls_action_query"],
  ])("%s is a standalone query even with a host-provided source target", (task, tool) => {
    const decision = decideTask({ task, targets: ["src/views/demo/index.vue"], context: { signals: ["Vue", "表单"] } });
    expect(decision).toMatchObject({ status: "matched", baselineRules: [], requiredChecks: ["backend-query"],
      backendWorkflow: { goal: "query", tools: [tool] }, action: { checksAllowed: true, businessWritesAuthorized: false } });
  });
  it.each(["预览删除菜单", "只做一次新增菜单的预览", "预览一下创建菜单，先别实际创建", "创建菜单，不落库", "创建菜单预览"])("respects preview as the terminal goal for %s", task => {
    expect(decideTask({ task })).toMatchObject({ requiredChecks: ["backend-preview"],
      backendWorkflow: { goal: "preview" }, action: { mode: "inspect", businessWritesAuthorized: false } });
  });
  it.each(["查看角色有哪些菜单", "查看角色菜单", "帮我看下角色绑定了哪些菜单", "查询角色已经授权的菜单", "职员角色有哪些权限"])("%s never substitutes an unrelated role or menu query", task => {
    const decision = decideTask({ task });
    expect(decision).toMatchObject({ status: "gap", requiredChecks: [], selectedSkills: [] });
    expect(decision.backendWorkflow).toBeUndefined();
  });
  it.each(["不要创建菜单，只创建角色", "不要删除菜单，只新增菜单", "不要创建菜单，只建一个字典", "只创建菜单，不删除菜单"])("keeps the requested write stages independent of an excluded action in %s", task => {
    expect(decideTask({ task })).toMatchObject({ requiredChecks: writeChecks, backendWorkflow: { goal: "apply" } });
  });
  it("separates contextual page names from explicit source work", () => {
    expect(decideTask({ task: "为订单页面创建菜单" }).requiredChecks).toEqual(writeChecks);
    expect(decideTask({ task: "查询角色，并检查前端" }).requiredChecks).toEqual(["validate", "backend-query"]);
    expect(decideTask({ task: "查询角色，并修改 src/index.vue" }).requiredChecks).toEqual(["validate", "backend-query"]);
    expect(decideTask({ task: "查询角色，别调用MCP" }).action.checksAllowed).toBe(false);
    expect(decideTask({ task: "查询角色，禁用MCP" }).action.checksAllowed).toBe(false);
    expect(decideTask({ task: "角色有哪些字段" }).backendWorkflow).toBeUndefined();
  });
  it("keeps query, negation and mixed page work separate", () => {
    const query = decideTask({ task: "只查询 5 个菜单，不要创建菜单", targets: [] });
    expect(query.selectedSkills).toEqual(["menu-sync"]);
    expect(query.requiredChecks).toEqual(["backend-query"]);
    const negated = decideTask({ task: "不要创建菜单，只创建页面", targets: [] });
    expect(negated.selectedSkills).toEqual(["page-codegen"]);
    expect(negated.requiredChecks).toEqual(["validate"]);
    const pageSorting = decideTask({ task: "调整菜单页面里的按钮显示顺序，只改组件", targets: ["src/views/demo/index.vue"] });
    expect(pageSorting.selectedSkills).not.toContain("menu-sync");
    expect(pageSorting.requiredChecks).not.toContain("backend-preview");
    for (const task of ["调整菜单页的按钮显示顺序，只改 Vue 组件", "调整侧边导航栏图标的显示顺序，只改 CSS"]) {
      const frontend = decideTask({ task, targets: ["src/views/demo/index.vue"] });
      expect(frontend.selectedSkills).not.toContain("menu-sync");
      expect(frontend.requiredChecks).not.toContain("backend-preview");
    }
    const explain = decideTask({ task: "我只想了解如何调整菜单顺序，请不要调用工具", targets: [] });
    expect(explain.action).toMatchObject({ mode: "explain", checksAllowed: false, businessWritesAuthorized: false });
    const mixed = decideTask({ task: "创建菜单，并修改页面文字", targets: [] });
    expect(mixed.selectedSkills).toEqual(["menu-sync"]);
    expect(mixed.baselineRules.length).toBeGreaterThan(0);
    expect(mixed.requiredChecks).toEqual(["validate", ...writeChecks]);
    const ambiguous = decideTask({ task: "创建页面并创建菜单", targets: [] });
    expect(ambiguous.status).toBe("ambiguous");
    expect(ambiguous.selectedSkills).toEqual([]);
  });

  it.each([
    ["生成审批流模板", "flow-template-generate"], ["校验审批流模板", "flow-template-validate"],
    ["对比审批流模板", "flow-template-diff"], ["查询审批流模板", "backend-query"],
    ["部署审批流模板", "backend-preview"], ["生成审批流模板然后部署", "backend-preview"],
  ])("routes %s independently of page checks", (task, check) => {
    const decision = decideTask({ task, targets: [] });
    expect(decision.selectedSkills).toEqual(["approval-flow"]);
    expect(decision.baselineRules).toEqual([]);
    expect(decision.requiredChecks).toEqual(check === "backend-preview" ? writeChecks : [check]);
  });

  it("keeps an approval-template page and a negated flow outside the platform workflow", () => {
    expect(decideTask({ task: "创建审批流模板管理页面" }).selectedSkills).toEqual(["page-codegen"]);
    expect(decideTask({ task: "不要部署审批流模板，只创建菜单" }).selectedSkills).toEqual(["menu-sync"]);
  });
});
