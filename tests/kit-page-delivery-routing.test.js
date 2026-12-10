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
  it.each(["根据截图生成原型界面，先不改业务源码", "输出低保真原型界面", "输出订单管理页面的设计稿"])("reports a design gap for %s across presets", task => {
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
