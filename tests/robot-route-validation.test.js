import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { FIXTURE, RULES, inspectRoutes } = require("../profiles/robot-admin/route-validation.cjs");
const roots = [];

function write(root, file, content) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function project(data) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "robot-route-fixture-"));
  roots.push(root);
  if (data) write(root, FIXTURE, JSON.stringify({ data }));
  write(root, "src/views/production/orders/index.vue", "<script setup>defineOptions({ name: 'SalesOrderWorkbench' })</script>\n<template><main /></template>");
  write(root, "src/views/iframe/blank-docs.vue", "<template><div /></template>");
  return root;
}

afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

describe("RobotAdmin local Mock route contract", () => {
  it("accepts independent SFC and route identities, relative and absolute children, and non-index aliases", () => {
    const root = project([{
      path: "/production/",
      component: "layout",
      redirect: "/production/orders?view=today",
      children: [
        { path: "orders/", name: "robot-menu:sales-orders", component: "/production/orders/index", meta: { keepAlive: true } },
        { path: "/old/orders", name: "production-old-orders", component: "production/orders/index", meta: { keepAlive: false } },
        { path: "docs", name: "iframe-docs", component: "/iframe/blank-docs" },
      ],
    }]);
    const result = inspectRoutes({ root });
    expect(result.issues).toEqual([]);
    expect(result.checkedFiles).toEqual([FIXTURE, "src/views/iframe/blank-docs.vue", "src/views/production/orders/index.vue"]);
    expect(result.checks).toEqual([expect.objectContaining({ id: "robot-route-fixture", status: "passed", evidencePaths: result.checkedFiles })]);
    expect(result.notices[0]).toContain("登录后菜单");
  });

  it("finds identity and path collisions after matching the host normalizer", () => {
    const root = project([{
      path: "/Production/",
      component: "layout",
      children: [
        { path: "Orders//", name: "duplicate", component: "/production/orders/index" },
        { path: "/production/orders", name: "duplicate", component: "/production/orders/index" },
      ],
    }, { path: "/unnamed", component: "/production/orders/index" }]);
    const { issues, checks } = inspectRoutes({ root, scanPath: FIXTURE });
    expect(issues).toMatchObject([
      { rule: RULES.name, text: expect.stringContaining("data[0].children[1]") },
      { rule: RULES.path, text: expect.stringContaining("data[0].children[0]") },
      { rule: RULES.name, text: expect.stringContaining("data[1]") },
    ]);
    expect(issues.every(({ check, dir }) => check === "robot-route-fixture" && dir === FIXTURE)).toBe(true);
    expect(checks[0].status).toBe("failed");
  });

  it("finds undefined local component references, mis-typed cache metadata and missing group redirects", () => {
    const root = project([{
      path: "/production",
      component: "layout",
      redirect: "/production/missing",
      children: [
        { path: "orders", name: "active-orders", component: "/production/orders/index", meta: { keepAlive: "true" } },
        { path: "private", name: "hidden-detail", component: "/production/orders/components/Detail/index" },
        { path: "missing", name: "missing-view", component: "/production/does-not-exist/index" },
      ],
    }]);
    write(root, "src/views/production/orders/components/Detail/index.vue", "<template><div /></template>");
    const { issues, checkedFiles } = inspectRoutes({ root, staged: new Set([FIXTURE]) });
    expect(issues.map(({ rule }) => rule)).toEqual([RULES.cache, RULES.component, RULES.component]);
    expect(checkedFiles).not.toContain("src/views/production/orders/components/Detail/index.vue");
    const fixturePath = path.join(root, FIXTURE);
    const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
    fixture.data[0].children.pop();
    fs.writeFileSync(fixturePath, JSON.stringify(fixture));
    expect(inspectRoutes({ root }).issues[0]).toMatchObject({ rule: RULES.redirect, text: expect.stringContaining("/production/missing") });
  });

  it("reports redirects beyond the local fixture as pending and leaves narrow page checks isolated", () => {
    const root = project([{ path: "/account", name: "account-redirect", redirect: "/account/profile" }]);
    expect(inspectRoutes({ root })).toMatchObject({ issues: [], checks: [{ status: "unverified" }],
      notices: [expect.any(String), expect.stringContaining("/account/profile")] });
    expect(inspectRoutes({ root, scanPath: "src/views/production/orders", staged: new Set([FIXTURE]) })).toBeNull();
    expect(inspectRoutes({ root, staged: new Set(["src/router/dynamicRouter.ts"]) })).toBeNull();
  });

  it("keeps symlinked targets and nested projects out of static route evidence", () => {
    const other = project();
    const root = project([
      { path: "/outside", name: "external", component: "/external" },
      { path: "/child", name: "nested", component: "/nested/index" },
      { path: "/traversal", name: "unsafe", component: "/../../other" },
    ]);
    fs.symlinkSync(path.join(other, "src/views/iframe/blank-docs.vue"), path.join(root, "src/views/external.vue"));
    write(root, "src/views/nested/package.json", '{"name":"nested-workspace"}');
    write(root, "src/views/nested/index.vue", "<template><div /></template>");
    const result = inspectRoutes({ root });
    expect(result.issues.map(({ rule }) => rule)).toEqual(Array(3).fill(RULES.component));
    expect(result.checkedFiles).toEqual([FIXTURE]);
  });

  it("notices a removed non-index route view even when the JSON itself was not staged", () => {
    const root = project([{ path: "/summary", name: "summary", component: "/iframe/blank-docs" }]);
    const file = "src/views/iframe/blank-docs.vue";
    expect(inspectRoutes({ root, staged: new Set([file]) })).toBeNull();
    fs.rmSync(path.join(root, file));
    const deletedRoute = inspectRoutes({ root, staged: new Set([file]) });
    expect(deletedRoute.issues).toMatchObject([{ rule: RULES.component, text: expect.stringContaining("/summary") }]);
    expect(deletedRoute.checks).toMatchObject([{ id: "robot-route-fixture", status: "failed" }]);
  });

  it("distinguishes missing optional assets from malformed or removed route fixtures", () => {
    const root = project();
    expect(inspectRoutes({ root })).toBeNull();
    expect(inspectRoutes({ root, scanPath: FIXTURE })).toMatchObject({ checkedFiles: [],
      issues: [{ rule: RULES.fixture, text: expect.stringContaining("指定的本地模拟路由文件不存在") }], checks: [{ status: "failed" }] });
    expect(inspectRoutes({ root, staged: new Set([FIXTURE]) })).toMatchObject({ issues: [], checks: [], notices: [expect.stringContaining("移除")] });
    write(root, FIXTURE, '{ "data": {');
    expect(inspectRoutes({ root })).toMatchObject({ issues: [{ rule: RULES.fixture }], checks: [{ status: "failed" }] });
    fs.rmSync(path.join(root, FIXTURE));
    const other = project([]);
    fs.symlinkSync(path.join(other, FIXTURE), path.join(root, FIXTURE));
    expect(inspectRoutes({ root })).toMatchObject({ checkedFiles: [], issues: [{ rule: RULES.fixture }] });
  });
});
