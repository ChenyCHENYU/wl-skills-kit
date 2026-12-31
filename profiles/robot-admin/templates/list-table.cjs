"use strict";

const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { requestedTable, rejected } = require("../../../lib/project/profile-boundary.cjs");

const MACH_PACKAGE = "@agile-team/mach-table-vue";
const MACH_PATTERN = "mach[ -]?table";

// Resolve entry points relative to the consumer without executing its adapter.
function machDependencyGap(root) {
  if (!root) return "请在目标工程核对 MachTable 的 Vue 适配器。";
  const file = join(root, "package.json");
  try {
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (!pkg.dependencies?.[MACH_PACKAGE] && !pkg.devDependencies?.[MACH_PACKAGE]) {
      return `项目未声明 ${MACH_PACKAGE}。`;
    }
    const project = createRequire(file);
    for (const entry of ["", "/async", "/styles.css"]) project.resolve(MACH_PACKAGE + entry);
    return null;
  } catch {
    return `无法解析 ${MACH_PACKAGE}、/async 或 /styles.css 入口，请核对项目的安装版本。`;
  }
}

function chooseListTable(text, root) {
  const pair = "(?:C_Table|mach[ -]?table)\\s*(?:和|与|或|以及|、|/)\\s*(?:C_Table|mach[ -]?table)";
  if (requestedTable(text, pair)) {
    return { error: "请为当前列表选定 C_Table 或 MachTable，两个组件的分页协议不同。" };
  }
  const other = requestedTable(text, "base-?table|ag[ -]?grid|el-?table|n-?data-?table|(?:jh|el|n)-?pagination");
  if (other) return { error: `RobotAdmin 只读列表支持 C_Table 和 MachTable 的内置分页，无法生成指定的 ${other}。` };
  if (requestedTable(text, MACH_PATTERN)) {
    if (requestedTable(text, "C_Table") || rejected(text, MACH_PATTERN)) {
      return { error: "表格要求冲突，请为当前列表选定 C_Table 或 MachTable。" };
    }
    const gap = machDependencyGap(root);
    return gap ? { error: "请保留组件选择，不能用 C_Table 代替 MachTable。" + gap } : { component: "MachTable" };
  }
  if (rejected(text, "C_Table")) return { error: "已排除默认的 C_Table，请明确是否使用 MachTable。" };
  return { component: "C_Table" };
}

function listTable(doc) {
  return doc.tableComponent === "MachTable" ? mach : standard;
}

const standard = {
  bindings: "columns, actions",
  detailBindings: "return { columns, actions: { render } }",
  typeImport: "import type { StrictTableColumn } from '@robot-admin/naive-ui-components/C_Table'",
  columnType: "StrictTableColumn<Row>[]",
  column: (name, label) => ({ key: name, title: label }),
  viewImport: "",
  eventImport: "",
  changePage: "function changePage(nextPage: number, nextPageSize: number) {",
  markup: withDetail => `      <C_Table
        v-else
        :columns="columns"
        :data="rows"
        :loading="loading"
        :row-key="rowKey"
        :config="{ ${withDetail ? "actions, " : ""}pagination: { remote: true, page, pageSize, total } }"
        @pagination-change="changePage"
      />`,
};

const mach = {
  bindings: "columns",
  detailBindings: `const action: VueColDef<Row> = {
    colId: '_actions', headerName: '操作', width: 120, render,
  }
  return { columns: [...columns, action] }`,
  typeImport: `import type { VueColDef } from '${MACH_PACKAGE}'`,
  columnType: "(VueColDef<Row> & { field: keyof Row })[]",
  column: (name, label) => ({ field: name, headerName: label }),
  viewImport: `  import { AsyncMachTable as MachTable } from '${MACH_PACKAGE}/async'
  import '${MACH_PACKAGE}/styles.css'
`,
  eventImport: `import type { PaginationChangedEvent } from '${MACH_PACKAGE}'\n`,
  changePage: `function changePage(event: PaginationChangedEvent<Row>) {
    const { page: nextPage, pageSize: nextPageSize } = event
    if (event.source === 'options') return
    if (nextPage === page.value && nextPageSize === pageSize.value) return`,
  markup: () => `      <MachTable
        v-else
        :column-defs="columns"
        :row-data="rows"
        :loading="loading"
        :row-key="rowKey"
        :grid-aria-label="title"
        :default-col-def="{ sortable: false, filter: false }"
        dom-layout="autoHeight"
        :pagination="{ mode: 'server', page, pageSize, total }"
        @pagination-changed="changePage"
      />`,
};

module.exports = { chooseListTable, machDependencyGap, listTable };
