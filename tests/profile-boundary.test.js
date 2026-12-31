import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, expect, test } from "vitest";

const bin = require.resolve("../bin/wl-skills.js");
const roots = [];
const page = "src/views/users/index.vue";
const header = `<!--
 * @Author: Fixture
 * @Date: 2026-12-10 10:20:00
 * @LastEditors: Fixture
 * @LastEditTime: 2026-12-10 10:20:00
 * @FilePath: \\src\\views\\users\\index.vue
 * @Description: Project profile fixture
 * Copyright (c) 2026 by Fixture.
-->
`;

function put(root, file, content) {
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
}

function fixture(profile, source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-profile-boundary-"));
  roots.push(root);
  put(root, "package.json", JSON.stringify({
    dependencies: { vue: "*", "@agile-team/wl-skills-kit": "*", "@jhlc/jh-ui": "*", "@robot-admin/naive-ui-components": "*" },
    wlSkills: { kit: { profile } },
  }));
  put(root, "AGENTS.md", "# 项目规则\n");
  put(root, page, header + source);
  const blockHeader = (file) => "/*\n" + header.split("\n").slice(1, -2).join("\n").replace("index.vue", file) + "\n*/\n";
  put(root, "src/views/users/data.ts", blockHeader("data.ts") + "export const rows = []\n");
  put(root, "src/views/users/index.scss", blockHeader("index.scss") + ".list { display: flex; }\n");
  put(root, "src/types/auto-imports.d.ts", "export {}\ndeclare global {\n  const ref: typeof import('vue').ref\n}\n");
  return root;
}

function run(root, ...args) {
  const child = spawnSync(process.execPath, [bin, ...args, "--json"], { cwd: root, encoding: "utf8" });
  return { exit: child.status, report: JSON.parse(child.stdout) };
}

afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

test.each([
  ["robot-admin", "BaseTable", "@jhlc/jh-ui"],
  ["wl-jh", "C_Table", "@robot-admin/naive-ui-components/C_Table"],
])("%s 拦截明确属于另一预设的运行时导入", (profile, component, foreign) => {
  const root = fixture(profile, `<template><main><ListTable /></main></template>
<script setup lang="ts">
import { ${component} as ListTable } from '${foreign}'
defineOptions({ name: 'UsersList' })
</script>\n`);
  const { exit, report } = run(root, "validate-page", page, "--strict");
  expect(exit).toBe(1);
  expect(report.issues).toContainEqual(expect.objectContaining({
    rule: "PROFILE-FOREIGN-IMPORT", dir: page, line: expect.any(Number), text: expect.stringContaining(foreign),
  }));
});

test("共享组件和类型导入可以保留在独立预设的页面中", () => {
  const root = fixture("robot-admin", `<template><main /></template>
<script setup lang="ts">
import type { Column } from '@jhlc/jh-ui'
import { MachTable } from '@agile-team/mach-table-vue'
defineOptions({ name: 'UsersList' })
</script>\n`);
  expect(run(root, "validate-page", page, "--strict")).toMatchObject({ exit: 0, report: { issues: [] } });
});

test("页面校验不把嵌套工程的 data.ts 或样式写入检查依据", () => {
  const root = fixture("wl-jh", `<template><main /></template>
<style lang="scss">@use "../nested/foreign.scss";</style>\n`);
  put(root, "src/views/nested/package.json", JSON.stringify({ name: "nested-robot" }));
  put(root, "src/views/nested/index.vue", "<template><main /></template>\n");
  put(root, "src/views/nested/data.ts", "import { C_Table } from '@robot-admin/naive-ui-components'\nexport const rows = [C_Table]\n");
  put(root, "src/views/nested/foreign.scss", ".foreign { overflow: auto; }\n");
  fs.unlinkSync(path.join(root, "src/views/users/data.ts"));
  fs.symlinkSync("../nested/data.ts", path.join(root, "src/views/users/data.ts"));
  const { report } = run(root, "validate-page", page);
  expect(report.summary.checkedFiles).toContain(page);
  expect(report.summary.checkedFiles).not.toContain("src/views/users/data.ts");
  expect(report.summary.checkedFiles.some(file => file.includes("/nested/"))).toBe(false);
  expect(report.issues.some(issue => issue.rule === "PROFILE-FOREIGN-IMPORT")).toBe(false);
  const independentAst = require("../lib/ast-rules").runAstRules(root, "src/views", { cache: false });
  expect(independentAst.pages).toBe(1);
  expect(independentAst.checkedFiles).toEqual(report.summary.checkedFiles);
});

test.each([
  ["robot-admin", "生成基于 BaseTable 和 AG Grid 的用户查询列表"],
  ["wl-jh", "生成使用 RobotAdmin C_Table 的用户查询列表"],
])("%s 的页面生成拒绝明确的跨预设组件请求", (profile, task) => {
  const root = fixture(profile, "<template><main /></template>\n");
  expect(run(root, "route", task, "--target", page).report).toMatchObject({
    status: "gap", ready: false, pageDelivery: { stage: "produce-code", blocked: true },
  });
});

test("排除旧组件的查询列表仍能使用当前预设", () => {
  const root = fixture("robot-admin", "<template><main /></template>\n");
  expect(run(root, "route", "生成不使用 BaseTable 的用户查询列表", "--target", page).report)
    .toMatchObject({ status: "matched", selectedSkills: ["page-codegen"] });
});
