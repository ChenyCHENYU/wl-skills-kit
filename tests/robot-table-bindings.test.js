import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { runProfileValidation } from "../lib/adapters/vue-profile-validation.cjs";
import { resolveKitProfile } from "../lib/project/kit-profile.cjs";

const roots = [];
afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true });
});

function page(markup, setup) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-robot-table-"));
  roots.push(root);
  function write(file, source) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  }
  write("package.json", JSON.stringify({ dependencies: { vue: "^3" }, wlSkills: { kit: { profile: "robot-admin" } } }));
  write("src/views/orders/index.vue", `<template><main>${markup}</main></template>
    <script lang="ts" setup>defineOptions({name: "Orders"})
    ${setup}</script>`);
  return { write, check: staged => runProfileValidation(root, "src/views", resolveKitProfile(root), { staged }) };
}

it("follows scoped proxyRefs and records the composable when a handler is removed", () => {
  const { write, check } = page(`<C_Table :config="{pagination: view.ledger.paging}" @pagination-change="view.ledger.changePage" />`, `
    import { useOrders as useLedger } from '@/shared/useOrders'
    const controller = useLedger()
    const view = proxyRefs(controller)
  `);
  write("src/types/auto-imports.d.ts", `export {}; declare global {
    const proxyRefs: typeof import("vue").proxyRefs
    const computed: typeof import("vue").computed
  }`);
  const source = `export function useOrders() {
    const paging = computed(() => ({ remote: true, total: rows.value.length }))
    const changePage = (page) => reload(page)
    return { ledger: proxyRefs({ paging, changePage }) }
  }`;
  const file = "src/shared/useOrders.ts";
  write(file, source);
  const initial = check();
  expect(initial.issues).toEqual([]);
  expect(initial.summary.checkedFiles).toEqual([file, "src/types/auto-imports.d.ts", "src/views/orders/index.vue"]);
  write(file, source.replace("reload(page)", "{}"));
  const changed = check(new Set([file]));
  expect(changed.summary.pages).toBe(1);
  expect(changed.issues).toMatchObject([{ rule: "ROBOT-TABLE-REMOTE-PAGE", line: 1 }]);
});

it("keeps reactive flags pending unless the pagination callback resolves to a function", () => {
  const { check } = page(`
    <C_Table :config="{ pagination }" @pagination-change="change" />
    <C_Table :config="{ pagination }" @pagination-change="() => {}" />
    <C_Table :config="{ pagination }" @pagination-change="unknown.change" />
    <C_Table :config="{ pagination: dynamic }" @pagination-change="change" />
    <C_Table :config="{ pagination: remote }" @pagination-change="change" />`, `
    import { reactive as state } from "vue"
    const pagination = state({ remote: true, total: 0 })
    const dynamic = state({ ...runtime })
    const remote = state({ remote: useServer })
    const change = (page) => { pagination.page = page; load() }
  `);
  const result = check();
  expect(result.summary.unresolvedTables.map(table => table.line)).toEqual([3, 4, 5, 6]);
  expect(result.issues.map(item => item.rule)).toEqual(["PROFILE_COVERAGE"]);
});

it("only rules out remote pagination if both conditional branches are local", () => {
  const { check } = page(`
    <C_Table :config="{ pagination: large ? {pageSize: 10} : false }" />
    <C_Table :config="{ pagination: large ? false : {remote: false} }" />
    <C_Table :config="{ pagination: large ? {remote: true} : false }" />
    <C_Table :config="{ pagination: large ? { ...opts } : false }" />`, "");
  expect(check().summary.unresolvedTables.map(table => table.line)).toEqual([4, 5]);
});

it("checks MachTable v-bind from a destructured composable and keeps inline overrides", () => {
  const { write, check } = page(`
    <Grid v-bind="options" />
    <Grid v-bind="options" row-key="id" />
    <Grid v-bind="view.grid" />`, `
    import { MachTable as Grid } from "@agile-team/mach-table-vue"
    import { proxyRefs as unwrap } from "vue"
    import { useOrders } from "./useOrders"
    const { config: options } = useOrders()
    const view = unwrap(useOrders())
  `);
  write("src/views/orders/useOrders.ts", `
    import { defineVueTableConfig as table } from "@agile-team/mach-table-vue"
    export function useOrders() {
      const config = table({ rowSelection: 'multiple' })
      const grid = table({ rowSelection: true })
      return { config, grid }
    }
  `);
  const result = check();
  expect(result.summary.unresolvedTables).toEqual([]);
  expect(result.issues.map(issue => [issue.line, issue.rule])).toEqual([[2, "ROBOT-TABLE-ROW-KEY"], [4, "ROBOT-TABLE-API"]]);
});

it("recognizes the official local controller and keeps query or dynamic workflows pending", () => {
  const { check } = page(`
    <MachTable v-bind="local.bindings.value" />
    <MachTable v-bind="remote.bindings.value" />
    <MachTable v-bind="opaque.bindings.value" />
    <MachTable v-bind="wrapper.bindings.value" />`, `
    import { MachTable } from "@agile-team/mach-table-vue"
    import { useMachTableController as make } from "@agile-team/mach-table-vue/workflows"
    import { useMachTableController } from "custom-grid"
    const config = { rowSelection: 'multiple' }
    const local = make({ config })
    const remote = make({ config, query })
    const opaque = make({ config, ...extras })
    const wrapper = useMachTableController({ config })
  `);
  const result = check();
  expect(result.summary.unresolvedTables.map(table => table.line)).toEqual([3, 4, 5]);
  expect(result.issues.filter(issue => issue.level === "error")).toMatchObject([{ rule: "ROBOT-TABLE-ROW-KEY", line: 2 }]);
});

it("keeps early returns, shadowing, mutations and caller inputs pending", () => {
  const { write, check } = page(`
    <MachTable v-bind="mixed.grid" />
    <MachTable v-bind="shadowed.grid" />
    <MachTable v-bind="param.grid" />
    <MachTable v-bind="mutated.grid" />`, `
    import { MachTable } from "@agile-team/mach-table-vue"
    import { useMixed, useShadowed, useConfigured, useMutated } from "./useOrders"
    const mixed = useMixed()
    const shadowed = useShadowed()
    const param = useConfigured(value)
    const mutated = useMutated()
  `);
  write("src/views/orders/useOrders.ts", `
    import { proxyRefs } from "vue"
    const grid = { rowSelection: true }
    export function useMixed() { if (ready) return other; return { grid } }
    export function useShadowed() { const { proxyRefs } = local; return proxyRefs({ grid }) }
    export function useConfigured(opts) { return { grid } }
    export function useMutated() { Object.assign(grid, runtime); return { grid } }
  `);
  const result = check();
  expect(result.summary.unresolvedTableBindings).toBe(4);
  expect(result.issues.map(item => item.rule)).toEqual(["PROFILE_COVERAGE"]);
});
