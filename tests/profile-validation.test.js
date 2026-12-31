import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runProfileValidation } from "../lib/adapters/vue-profile-validation.cjs";
import { resolveKitProfile } from "../lib/project/kit-profile.cjs";

const bin = fileURLToPath(new URL("../bin/wl-skills.js", import.meta.url));
const temporary = [];

function write(root, file, source) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, source);
}

function project(profile, page) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-validation-profile-"));
  temporary.push(root);
  write(root, "package.json", JSON.stringify({ dependencies: { vue: "^3", "@agile-team/wl-skills-kit": "2.34.0" }, wlSkills: { kit: { profile } } }));
  write(root, "src/views/table/index.vue", page);
  return root;
}

function cli(root, command, ...flags) {
  return spawnSync(process.execPath, [bin, command, ...flags, "--project", root], { encoding: "utf8", timeout: 10000 });
}

function validate(root, dir = "src/views/table") {
  const result = cli(root, "validate", dir, "--strict", "--json");
  return { exit: result.status, ...JSON.parse(result.stdout) };
}

function vue(markup, script = "defineOptions({ name: 'RobotTable' })") {
  return `<template><section>${markup}</section></template>\n<script setup lang="ts">\n${script}\n</script>\n`;
}

function robotPolicy(root) {
  write(root, "AGENTS.md", "# RobotAdmin\n");
  write(root, "src/types/auto-imports.d.ts", `export {}\n  declare global {\n    const ref: typeof import('vue').ref\n    const useLatestRequest: typeof import('../composables/useLatestRequest').useLatestRequest\n  }\n`);
}

function deliveryHeader(file, stamp = "2026-12-09 12:00:00") {
  const isView = file.endsWith(".vue");
  return [isView ? "<!--" : "/**", " * @Author: Fixture", ` * @Date: ${stamp}`, " * @LastEditors: Fixture",
    ` * @LastEditTime: ${stamp}`, ` * @FilePath: \\Robot_Admin\\${file.replace(/\//gu, "\\")}`,
    " * @Description: 业务页测试", " * Copyright (c) 2026 by Fixture.", isView ? "-->" : " */", ""].join("\n");
}

afterEach(() => {
  while (temporary.length) fs.rmSync(temporary.pop(), { recursive: true, force: true });
});

describe("RobotAdmin delivery conventions", () => {
  const view = "src/views/table/index.vue";
  const data = "src/views/table/data.ts";

  it("checks scoped headers, actual imports and literal business buttons in the normal CLI", () => {
    const markup = '<NButton @click="query">查询</NButton><NButton><template #icon><C_Icon name="search" /></template></NButton>';
    const root = project("robot-admin", deliveryHeader(view) + vue(markup, `import { ref } from 'vue'\ndefineOptions({ name: 'RobotTable' })`));
    robotPolicy(root);
    write(root, data, deliveryHeader(data, "2026-02-30 12:00:00") + "import { useLatestRequest } from '@/composables/useLatestRequest'\n");
    write(root, "src/views/other/index.vue", vue("<NButton>查询</NButton>"));
    const result = validate(root);
    expect(result.exit).toBe(1);
    expect(result.issues.map(({ rule, dir, line }) => [rule, dir, line])).toEqual(expect.arrayContaining([
      ["ROBOT-FILE-HEADER", data, 1], ["ROBOT-AUTO-IMPORT", data, 10], ["ROBOT-AUTO-IMPORT", view, 12],
      ["ROBOT-BUSINESS-BUTTON-ICON", view, 10], ["ROBOT-BUSINESS-BUTTON-NAME", view, 10],
      ["ROBOT-BUSINESS-BUTTON-DECORATION", view, 10],
    ]));
    expect(result.issues).toHaveLength(6);
    expect(result.summary.checkedFiles).toEqual(["AGENTS.md", "src/types/auto-imports.d.ts", data, view]);
    expect(result.summary.profileChecks.map(({ status }) => status)).toEqual(["failed", "failed", "failed"]);
    const direct = validate(root, data);
    expect(direct.exit).toBe(1);
    expect(direct.issues.every(item => item.dir === data)).toBe(true);
  });

  it("allows deliberate aliases and type imports, while noting dynamic control verification", () => {
    const markup = '<NButton v-bind="buttonProps">查询</NButton><NButton aria-label="重试">'
      + '<template #icon><C_Icon name="refresh" aria-hidden="true" /></template></NButton>';
    const root = project("robot-admin", deliveryHeader(view) + vue(markup));
    robotPolicy(root);
    write(root, data, deliveryHeader(data) + `import { ref as localRef } from 'vue'\nimport type { ref } from 'vue'\n`);
    const result = validate(root);
    expect(result.exit).toBe(0);
    expect(result.issues).toEqual([]);
    expect(result.summary.profileCoverage).toBe("partial");
    expect(result.summary.profileChecks.map(({ status }) => status)).toEqual(["passed", "passed", "unverified"]);
  });

  it("checks changed private components and form actions without widening historical scans", () => {
    const root = project("robot-admin", deliveryHeader(view) + vue("<p>结果</p>"));
    robotPolicy(root);
    const component = "src/views/table/components/ApprovalPanel.vue";
    const markup = '<NButton @click="submit">确认修改</NButton>'
      + '<NButton attr-type="submit">继续</NButton>'
      + '<NButton @click="showHelp">查看帮助</NButton>';
    write(root, component, deliveryHeader(component) + vue(markup, ""));
    expect(validate(root, "src/views").issues).toEqual([]);
    expect(validate(root, component).issues.map(issue => [issue.rule, issue.dir])).toEqual([
      ["ROBOT-PAGE-NAME", component],
      ["ROBOT-BUSINESS-BUTTON-ICON", component],
      ["ROBOT-BUSINESS-BUTTON-ICON", component],
    ]);
    write(root, component, deliveryHeader(component) + vue("<NButton @click='runAction'>{{ label }}</NButton>"));
    const pending = validate(root, component);
    expect(pending.issues).toEqual([]);
    expect(pending.summary.profileChecks.find(check => check.id === "robot-business-buttons")).toMatchObject({
      status: "unverified",
      reason: expect.stringContaining("1 处按钮绑定"),
    });
  });

  it("reports missing evidence separately and does not widen a staged scan to legacy headers", () => {
    const root = project("robot-admin", vue("<NButton>查询</NButton>"));
    expect(validate(root).summary.profileChecks).toMatchObject([{ id: "robot-delivery-policy", status: "unverified" }]);
    robotPolicy(root);
    const legacy = validate(root, "src/views");
    expect(legacy.issues).toEqual([]);
    fs.unlinkSync(path.join(root, "src/types/auto-imports.d.ts"));
    write(root, data, deliveryHeader(data) + "export const count = 1\n");
    const staged = runProfileValidation(root, "src/views", resolveKitProfile(root), { staged: new Set([data]) });
    expect(staged.issues).toEqual([]);
    expect(staged.summary.profileChecks[0].evidencePaths).toEqual(["AGENTS.md", data]);
    expect(staged.summary.profileChecks.map(({ status }) => status)).toEqual(["passed", "unverified"]);
  });

  it("reports a new source file inside the same delivery directory as unchecked", () => {
    const root = project("robot-admin", deliveryHeader(view) + vue("<p>结果</p>"));
    robotPolicy(root);
    const runId = "robot-delivery-scope";
    const dir = "src/views/table";
    const task = cli(root, "task", "生成用户管理列表页面", "--target", dir, "--run-id", runId, "--json");
    expect(task.status).toBe(0);
    expect(cli(root, "validate", dir, "--run-id", runId, "--json").status).toBe(0);
    expect(JSON.parse(cli(root, "status", "--run-id", runId, "--json").stdout).scopeGaps).toEqual([]);
    write(root, data, deliveryHeader(data) + "export const count = 1\n");
    expect(JSON.parse(cli(root, "status", "--run-id", runId, "--json").stdout).scopeGaps)
      .toContainEqual({ path: data, reason: "task-target-not-checked" });
  });
});

describe("profile-specific validation and fix", () => {
  it("flags C_Table actions on the wrong prop but leaves local wrappers and config.actions alone", () => {
    const root = project("robot-admin", vue(`<C_Table :actions="actions" />
      <C_Table :config="{ actions }" /><OwnTable :actions="actions" />`));
    expect(validate(root).issues).toEqual([expect.objectContaining({ rule: "ROBOT-TABLE-API", text: expect.stringContaining("config.actions") })]);
    write(root, "src/views/table/index.vue", vue('<C_Table :actions="actions" />',
      "import C_Table from './Custom.vue'\ndefineOptions({ name: 'LocalTable' })"));
    expect(validate(root).issues).toEqual([]);
  });
  it("finds missing component name and actual table defects without applying WL rules", () => {
    const root = project("robot-admin", vue(
      `<C_Table :row-key="() => 'same'" :config="{ pagination: { remote: true } }" /><MachTable row-selection="multiple" />`,
      `import { MachTable } from '@agile-team/mach-table-vue'`,
    ));
    const result = validate(root);
    expect(result.exit).toBe(1);
    expect(result.summary.profile.id).toBe("robot-admin");
    expect(result.summary.tables).toEqual({ C_Table: 1, MachTable: 1 });
    expect(result.issues.map(({ rule }) => rule)).toEqual([
      "ROBOT-PAGE-NAME", "ROBOT-TABLE-ROW-KEY", "ROBOT-TABLE-REMOTE-PAGE", "ROBOT-TABLE-ROW-KEY",
    ]);
    expect(result.issues[0]).toMatchObject({ dir: "src/views/table/index.vue", line: 1 });
  });

  it("checks MachTable options and pagination event against the Vue adapter, including async and v-bind", () => {
    const root = project("robot-admin", vue(`
      <Grid v-bind="controls" @pagination-change="reload" />
      <AsyncGrid :config="config" row-selection="multi" />
      <C_Table :row-data="rows" :column-defs="columns" />
      <Plugin />`, `
      import Plugin, { MachTable as Grid, defineVueTableConfig } from '@agile-team/mach-table-vue'
      import { AsyncMachTable as AsyncGrid } from '@agile-team/mach-table-vue/async'
      const controls = defineVueTableConfig({ data: rows, columns, rowSelection: true, pagination: { remote: true } })
      defineOptions({ name: 'BusinessTable' })
    `));
    const result = validate(root);
    expect(result.summary.tables).toEqual({ MachTable: 2, C_Table: 1 });
    expect(result.issues.map(issue => issue.rule)).toEqual(Array(10).fill("ROBOT-TABLE-API"));
    expect(result.issues.map(issue => issue.line)).toEqual([2, 2, 2, 2, 2, 3, 3, 4, 4, 5]);
    const messages = result.issues.map(issue => issue.text).join("\n");
    for (const term of ["rowData", "columnDefs", "@pagination-changed", "event.page", "pagination.mode", "rowSelection", "默认导出插件"]) {
      expect(messages).toContain(term);
    }
  });

  it("separates project wrappers, runtime options, synchronous and async components", () => {
    const root = project("robot-admin", vue(`
      <MachTable :row-data="rows" :column-defs="columns" :pagination="{ mode: 'server', total }" @pagination-changed="handle" row-key="id" row-selection="multiple" />
      <lazy-table v-bind="{ rowData, columnDefs, rowSelection: 'none' }" />
      <C_Table row-key="" :row-data="rows" />
      <local-grid :config="options" />
      <MachTable :row-selection="selection" />`, `
      import { MachTable } from '@agile-team/mach-table-vue'
      import { AsyncMachTable as LazyTable } from '@agile-team/mach-table-vue/async'
      import LocalGrid from './MachTableWrapper.vue'
      defineOptions({ name: 'BusinessTable' })
    `));
    write(root, "src/types/components.d.ts", `export {}; declare module "vue" {
      interface GlobalComponents { C_Table: typeof import('../Custom.vue')['default'] }
    }`);
    const result = validate(root);
    expect(result.summary.tables).toEqual({ MachTable: 3 });
    expect(result.summary.unresolvedTables).toMatchObject([{ line: 6, table: "MachTable" }]);
    expect(result.issues.map(issue => issue.rule)).toEqual(["PROFILE_COVERAGE"]);
  });

  it("recognizes imported app registration and tracks table configuration from a separate module", () => {
    const root = project("robot-admin", vue(`<C_Table :config="{ pagination: { remote: true } }" @pagination-change="load" />
      <MachTable v-bind="grid" row-selection="multiple" />`, `
      import { grid } from './table-options'
      defineOptions({ name: 'RobotTable' })
    `));
    write(root, "src/main.ts", `import { setupMachTable } from './plugins/mach-table'; setupMachTable(app);`);
    write(root, "src/plugins/mach-table.ts", `import plugin from '@agile-team/mach-table-vue/async'; export function setupMachTable(app) { app.use(plugin, {}); }`);
    write(root, "src/views/table/table-options.ts", `export const grid = { rowKey: 'orderId' } as const;`);
    const result = validate(root);
    expect(result.exit).toBe(0);
    expect(result.issues).toEqual([]);
    expect(result.summary.tables).toEqual({ C_Table: 1, MachTable: 1 });
    expect(result.summary.checkedFiles).toEqual([
      "src/main.ts", "src/plugins/mach-table.ts", "src/views/table/index.vue", "src/views/table/table-options.ts",
    ]);
  });

  it("uses the active MachTable plugin presets and keeps inline rowKey precedence", () => {
    const root = project("robot-admin", vue(`
      <MachTable :preset="['list', 'detailGrid']" row-selection="multiple" />
      <MachTable v-bind="grid" row-selection="multiple" />
      <MachTable row-selection="multiple" />
      <MachTable :preset="['detailGrid', 'badKey']" row-selection="multiple" />
      <MachTable :preset="['badKey', 'detailGrid']" row-selection="multiple" />
      <MachTable preset="detailGrid" row-key="" row-selection="multiple" />
      <MachTable preset="badKey" row-key="id" row-selection="multiple" />
      <MachTable :preset="false" row-selection="multiple" />
      <MachTable :preset="selectedScene" row-selection="multiple" />`, `
      import { defineVueTableConfig } from '@agile-team/mach-table-vue'
      defineOptions({ name: 'RobotTable' })
      const grid = defineVueTableConfig({ preset: ['list', 'detailGrid'] })
    `));
    write(root, "src/main.ts", `import App from './App.vue'; import { setupMachTable } from './plugins/mach-table'; setupMachTable(app);`);
    write(root, "src/App.vue", vue("<section />", `
      import { provideMachTableConfig } from '@agile-team/mach-table-vue'
      provideMachTableConfig(() => ({ defaults: { theme: themeStore.isDark ? 'dark' : 'light' } }))
    `));
    write(root, "src/plugins/mach-table.ts", `
      import plugin from '@agile-team/mach-table-vue/async';
      import options from '@/config/mach-table';
      export function setupMachTable(app) { app.use(plugin, options); }
    `);
    write(root, "src/config/mach-table.ts", `
      const shared = { rowKey: 'id' };
      export default { defaultPreset: 'detailGrid', presets: { detailGrid: { ...shared }, badKey: { rowKey: '' } } };
    `);
    const result = validate(root);
    expect(result.issues.filter(issue => issue.rule === "ROBOT-TABLE-ROW-KEY").map(issue => issue.line)).toEqual([5, 7, 9]);
    expect(result.summary.unresolvedTables).toMatchObject([{ line: 10, table: "MachTable" }]);
    expect(result.summary.checkedFiles).toContain("src/config/mach-table.ts");
    expect(result.summary.checkedFiles).toContain("src/App.vue");
  });

  it("keeps unverified MachTable scope overrides pending", () => {
    const root = project("robot-admin", vue(`
      <MachTable preset="fromApp" row-selection="multiple" />
      <MachTable preset="fromApp" row-key="id" row-selection="multiple" />`, `
      import { provideMachTableConfig } from '@agile-team/mach-table-vue'
      defineOptions({ name: 'RobotTable' })
      provideMachTableConfig(runtimeContext)
    `));
    write(root, "src/main.ts", `
      import plugin from '@agile-team/mach-table-vue/async';
      app.use(plugin, { presets: { fromApp: { rowKey: 'id' } } });
    `);
    const result = validate(root);
    expect(result.issues.map(issue => issue.rule)).toEqual(["PROFILE_COVERAGE"]);
    expect(result.summary.unresolvedTables).toMatchObject([{ line: 2, table: "MachTable" }]);
  });

  it("checks remote pagination according to the active C_Table pagination mode", () => {
    const root = project("robot-admin", vue(`
      <C_Table remote :pagination="false" />
      <C_Table :config="{ pagination: { remote: true, enabled: false } }" />
      <C_Table :config="remoteTable" @pagination-change="changePage" />
      <C_Table remote :pagination="{ 'onUpdate:page': changePage, onUpdatePageSize: changeSize, showSizePicker: true }" />
      <C_Table remote :pagination="{ onUpdatePage: changePage, showSizePicker: true }" />
      <C_Table :config="remoteTable" @pagination-change="() => {}" />
      <C_Table :config="remoteTable" :crud="{ data, loading, columns }" />
      <C_Table :config="remoteTable" :crud="{ data, loading, columns, handlePaginationChange: changePage }" />
      <C_Table :config="remoteTable" :crud="unknownTable" />`, `
      import { defineTableConfig } from '@robot-admin/naive-ui-components/C_Table'
      defineOptions({ name: 'RobotTable' })
      const remoteTable = defineTableConfig({ pagination: { remote: true } })
    `));
    const result = validate(root);
    expect(result.exit).toBe(1);
    expect(result.issues.filter(issue => issue.rule === "ROBOT-TABLE-REMOTE-PAGE").map(({ line }) => line)).toEqual([6, 7, 8]);
    expect(result.summary.unresolvedTableBindings).toBe(1);
  });

  it("keeps disabled built-in pagination out of gaps and reports dynamic remote flags as pending", () => {
    const root = project("robot-admin", vue(`
      <C_Table :config="{ pagination: false }" />
      <C_Table :config="{ pagination: true }" />
      <C_Table :config="{ pagination: mode }" />`));
    const result = validate(root);
    expect(result.issues.map(issue => issue.rule)).toEqual(["PROFILE_COVERAGE"]);
    expect(result.summary.unresolvedTables).toMatchObject([{ table: "C_Table", line: 4 }]);
    write(root, "src/views/table/index.vue", vue('<C_Table :config="{ pagination: { remote: useServer } }" />'));
    expect(validate(root).summary.unresolvedTables).toHaveLength(1);
  });

  it("rejects empty, void and constant row keys but preserves dynamic and default id keys", () => {
    const root = project("robot-admin", vue(`
      <C_Table :row-key="() => undefined" />
      <C_Table :row-key="() => { return null }" />
      <C_Table :row-key="() => { return }" />
      <C_Table :row-key="() => void 0" />
      <C_Table :row-key="() => { track(); return row.id }" />
      <C_Table :row-key="row => row.id" />
      <C_Table />`));
    const result = validate(root);
    expect(result.issues.map(({ line, rule }) => [line, rule])).toEqual([2, 3, 4, 5].map(line => [line, "ROBOT-TABLE-ROW-KEY"]));
  });

  it("rejects the rendered C_Density provider as a route root while preserving nested providers and custom aliases", () => {
    const root = project("robot-admin", vue("<C_Density />"));
    write(root, "src/views/table/index.vue", `<template>
      <DensityProvider density="compact"><main /></DensityProvider>
    </template>
    <script setup lang="ts">
      import { C_Density as DensityProvider } from '@robot-admin/naive-ui-components/C_Density'
      defineOptions({ name: 'RobotTable' })
    </script>`);
    const invalid = validate(root);
    expect(invalid.issues).toMatchObject([{ rule: "ROBOT-PAGE-TRANSITION-ROOT", line: 2 }]);
    write(root, "src/views/table/index.vue", vue('<C_Density density="compact" />'));
    write(root, "src/views/table/components/Demo/index.vue", vue("<C_Density />").replace(/<section>|<\/section>/g, ""));
    expect(validate(root).issues).toEqual([]);
    write(root, "src/views/table/index.vue", `<template><c-density /></template><script setup>
      import CDensity from "./CustomPanel.vue"
      defineOptions({ name: "RobotTable" })
    </script>`);
    expect(validate(root).issues).toEqual([]);
  });

  it("accepts statically named components and reports unresolved names as partial", () => {
    const root = project("robot-admin", vue("<div />", `
      const name = "OrderList"
      defineOptions({ ["name"]: name })
    `));
    expect(validate(root).issues).toEqual([]);
    write(root, "src/views/table/index.vue", vue("<div />", `
      import { name } from "./metadata"
      defineOptions({ name })
    `));
    write(root, "src/views/table/metadata.ts", 'export const name = "Report";');
    expect(validate(root).summary.checkedFiles).toContain("src/views/table/metadata.ts");
    write(root, "src/views/table/metadata.ts", 'export const name = loadPageName();');
    const result = validate(root);
    expect(result.summary.unresolvedComponentNames).toBe(1);
    expect(result.validationStatus).toBe("partial");
    expect(result.issues.map(issue => issue.rule)).toEqual(["PROFILE_COVERAGE"]);
  });

  it("checks table fields behind proven computed and member bindings", () => {
    const root = project("robot-admin", vue(`
      <C_Table :config="controls.active" @pagination-change="skip" />
      <C_Table :config="remoteConfig" :row-key="controls.rowKey" @pagination-change="load" />`, `
      import { computed as derive } from 'vue'
      defineOptions({ name: 'RobotTable' })
      const controls = { active: { pagination: { remote: true } }, rowKey: () => undefined }
      const skip = () => {}
      const remoteConfig = derive(() => ({ pagination: { remote: true }, density: currentDensity.value }))
    `));
    const result = validate(root);
    expect(result.issues.map(issue => issue.rule)).toEqual(["ROBOT-TABLE-REMOTE-PAGE", "ROBOT-TABLE-ROW-KEY"]);
    expect(result.summary.unresolvedTableBindings).toBe(0);
  });

  it("uses auto-import evidence for computed but leaves a local binding unverified", () => {
    const root = project("robot-admin", vue('<C_Table :config="cfg" />', `
      defineOptions({ name: 'RobotTable' })
      const cfg = computed(() => ({ pagination: { remote: true } }))
    `));
    write(root, "src/types/auto-imports.d.ts", `export {}; declare global { const computed: typeof import('vue').computed }`);
    const supported = validate(root);
    expect(supported.issues).toMatchObject([{ rule: "ROBOT-TABLE-REMOTE-PAGE" }]);
    expect(supported.summary.checkedFiles).toContain("src/types/auto-imports.d.ts");
    write(root, "src/views/table/index.vue", vue('<C_Table :config="cfg" />', `
      defineOptions({ name: 'RobotTable' })
      function computed(fn) { return new Proxy(fn(), handlers) }
      const cfg = computed(() => ({ pagination: { remote: true } }))
    `));
    const partial = validate(root);
    expect(partial.issues).toMatchObject([{ rule: "PROFILE_COVERAGE" }]);
    expect(partial.summary.unresolvedTables).toMatchObject([{ file: "src/views/table/index.vue", line: 1, table: "C_Table" }]);
  });

  it("revalidates consumers of a staged shared table config without reporting unrelated pages", () => {
    const root = project("robot-admin", vue('<C_Table v-bind="opts" />', `
      import { tableProps as opts } from '@/shared/tables'
      defineOptions({ name: 'RobotTable' })
    `));
    write(root, "src/shared/tables.ts", 'const local = { config: { pagination: { remote: true } } }; export { local as tableProps };');
    write(root, "src/views/unrelated/index.vue", vue('<C_Table :row-key="() => 0" />'));
    const result = runProfileValidation(root, "src/views", resolveKitProfile(root), { staged: new Set(["src/shared/tables.ts"]) });
    expect(result.summary.pages).toBe(1);
    expect(result.summary.checkedFiles).toEqual(["src/shared/tables.ts", "src/views/table/index.vue"]);
    expect(result.issues).toMatchObject([{ rule: "ROBOT-TABLE-REMOTE-PAGE", dir: "src/views/table/index.vue" }]);
  });

  it("runs fixture-only CLI checks with separate receipts and accepts exact non-index Vue targets", () => {
    const root = project("robot-admin", vue('<C_Table :row-key="() => 0" />'));
    const fixture = "src/assets/data/dynamicRouter.json";
    const direct = "src/views/table/Summary.vue";
    write(root, direct, vue("<div />"));
    const exact = validate(root, direct);
    expect(exact.exit).toBe(0);
    expect(exact.summary.checkedFiles).toEqual([direct]);
    const missing = validate(root, fixture);
    expect(missing.validationStatus).toBe("failed");
    expect(missing.issues[0].text).toContain("指定的本地模拟路由文件不存在");
    write(root, fixture, JSON.stringify({ data: [{ name: "summary", path: "/summary", component: "/table/Summary" }] }));
    const valid = validate(root, fixture);
    expect(valid.exit).toBe(0);
    expect(valid.summary.pages).toBe(0);
    expect(valid.summary.checkedFiles).toEqual([fixture, direct]);
    expect(valid.checks).toContainEqual(expect.objectContaining({ id: "robot-route-fixture", status: "passed" }));
    expect(valid.validationStatus).toBe("partial");
    write(root, fixture, JSON.stringify({ data: [{ name: "bad", path: "/bad", component: "/missing/index" }] }));
    const bad = validate(root, fixture);
    expect(bad.validationStatus).toBe("failed");
    expect(bad.checks).toContainEqual(expect.objectContaining({ id: "robot-route-fixture", status: "failed" }));
  });

  it("returns partial coverage when only RobotAdmin route and cache inputs changed", () => {
    const root = project("robot-admin", vue("<div />"));
    const profile = resolveKitProfile(root);
    const staged = new Set(["src/assets/data/dynamicRouter.json", "src/utils/d_routeComponent.ts"]);
    const result = runProfileValidation(root, "src/views", profile, { staged });
    expect(result.summary).toMatchObject({ pages: 0, profileCoverage: "partial", checkedFiles: [] });
    expect(result.summary.profileChecks).toMatchObject([{ id: "profile-coverage", status: "unverified" }]);
    expect(result.issues.some(issue => /标签页切换/.test(issue.text))).toBe(true);
  });

  it("does not read a nested project's config through an in-root symlink", () => {
    const root = project("robot-admin", vue('<C_Table v-bind="foreign" />', `
      import { foreign } from './linked-config'
      defineOptions({ name: 'RobotTable' })
    `));
    write(root, "src/views/table/another/package.json", JSON.stringify({ name: "independent" }));
    write(root, "src/views/table/another/config.ts", 'export const foreign = { rowKey: "" };');
    fs.symlinkSync(path.join(root, "src/views/table/another/config.ts"), path.join(root, "src/views/table/linked-config.ts"));
    const result = validate(root);
    expect(result.issues.map(issue => issue.rule)).toEqual(["PROFILE_COVERAGE"]);
    expect(result.summary.checkedFiles).toEqual(["src/views/table/index.vue"]);
  });

  it("marks unresolved dynamic bindings and common syntax-only scans as partial", () => {
    const robot = project("robot-admin", vue(`<C_Table v-bind="runtimeTable" />`));
    const common = project("common", vue(`<C_Table />`, "const unrelated = 1"));
    for (const [root, expected] of [[robot, "robot-admin"], [common, "common"]]) {
      const result = validate(root);
      expect(result.exit).toBe(0);
      expect(result.summary.profile.id).toBe(expected);
      expect(result.validationStatus).toBe("partial");
      expect(result.issues.map((issue) => issue.rule)).toEqual(["PROFILE_COVERAGE"]);
    }
  });

  it("restricts fixes to the selected stack and skips unknown spread bindings", () => {
    const markup = `<BaseTable /><BaseTable v-bind="props" /><!-- <BaseTable /> -->`;
    const source = vue(markup, `const quoted = '<BaseTable />'`);
    const robot = project("robot-admin", source);
    const wl = project("wl-jh", source);
    // Even with no mechanical changes, the Robot page still needs its component name.
    const untouched = cli(robot, "fix", "src/views/table", "--json");
    expect(untouched.status).toBe(1);
    expect(JSON.parse(untouched.stdout)).toMatchObject({
      repair: { fixedCount: 0 }, issues: [{ rule: "ROBOT-PAGE-NAME" }],
    });
    expect(cli(wl, "fix", "src/views/table").status).toBe(0);
    const file = "src/views/table/index.vue";
    const robotSource = fs.readFileSync(path.join(robot, file), "utf8");
    const wlSource = fs.readFileSync(path.join(wl, file), "utf8");
    expect(robotSource).toBe(source);
    expect(wlSource).toContain('<BaseTable render-type="agGrid" /><BaseTable v-bind="props" />');
    expect(wlSource).toContain("<!-- <BaseTable /> -->");
    expect(wlSource).toContain("const quoted = '<BaseTable />'");
  });

  it("rejects an explicitly empty approved baseline rather than using the working configuration", () => {
    const root = project("robot-admin", vue(`<C_Table />`));
    for (const flag of ["--profile-base", "--profile-base="]) {
      const result = cli(root, "validate", "src/views/table", flag, "--json");
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/--profile-base/);
    }
  });

  it("marks the previous plan and scan stale after a preset switch", () => {
    const root = project("robot-admin", vue(`<C_Table />`));
    const runId = "profile-migrates";
    expect(cli(root, "task", "检查现有页面", "--target", "src/views/table", "--run-id", runId, "--json").status).toBe(0);
    expect(cli(root, "validate", "src/views/table", "--run-id", runId, "--json").status).toBe(0);
    const config = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    config.wlSkills.kit.profile = "common";
    write(root, "package.json", JSON.stringify(config));
    const result = cli(root, "status", "--run-id", runId, "--json");
    expect(JSON.parse(result.stdout)).toMatchObject({ stale: true, validationStatus: "stale" });
  });

  it("requires an explicit nested project root and prunes nested projects in broad scans", () => {
    const root = project("robot-admin", vue(`<C_Table />`));
    const child = path.join(root, "src/views/child");
    write(child, "package.json", JSON.stringify({ wlSkills: { kit: { profile: "wl-jh" } } }));
    write(child, "src/views/table/index.vue", vue(`<BaseTable />`, ""));
    const nested = validate(root, "src/views/child/src/views/table");
    expect(nested.exit).toBe(1);
    expect(nested.issues[0].text).toMatch(/项目边界/);
    expect(validate(root, "src/views").summary.checkedFiles).toEqual(["src/views/table/index.vue"]);
    expect(cli(root, "fix", "src/views/child/src/views/table").status).toBe(1);
    expect(fs.readFileSync(path.join(child, "src/views/table/index.vue"), "utf8")).toContain("<BaseTable />");
  });
});
