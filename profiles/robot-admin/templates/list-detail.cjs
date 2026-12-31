"use strict";

// A read-only projection of an existing row. No detail endpoint or route is implied.
const enabled = doc => doc.generator?.revision === 5;

function columns(doc, table, data, values) {
  const base = `const columns = ${data(values)} satisfies ${table.columnType}`;
  if (!enabled(doc)) return "export " + base;
  const output = table.detailBindings;
  return `${base}
export const detailFields = ${data(doc.detailFields)} satisfies { name: keyof Row; label: string }[]

/** 只在用户点击时展示当前行。 */
export function makeTable(open: (row: Row) => void) {
  const render = (row: Row) => h(NButton, {
    text: true,
    type: 'primary',
    onClick: () => open(row),
    renderIcon: () => h('svg', {
      viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      'aria-hidden': 'true', width: 16, height: 16,
    }, [
      h('path', { d: 'M2 12Q12 -3 22 12Q12 27 2 12Z' }),
      h('circle', { cx: 12, cy: 12, r: 3 }),
    ]),
  }, { default: () => '查看详情' })
  ${output}
}`;
}

const selection = `
  const selectedRow = shallowRef<Row>()

  /** 翻页和刷新期间不能重新打开上一页的记录。 */
  function openDetail(row: Row) {
    if (loading.value) return
    selectedRow.value = rows.value.find(item => item[rowKey] === row[rowKey])
  }

  function closeDetail() {
    selectedRow.value = undefined
  }

  onDeactivated(closeDetail)
`;

function viewSetup(table) {
  return `  const { ${table.bindings} } = makeTable(openDetail)\n`;
}

const markup = `
  <NDrawer
    :show="!!selectedRow"
    width="min(420px, 100vw)"
    @update:show="closeDetail"
  >
    <NDrawerContent title="详情" closable>
      <NDescriptions v-if="selectedRow" :column="1" bordered>
        <NDescriptionsItem
          v-for="item in detailFields"
          :key="item.name"
          :label="item.label"
        >
          {{ selectedRow[item.name] ?? '—' }}
        </NDescriptionsItem>
      </NDescriptions>
    </NDrawerContent>
  </NDrawer>`;

function pageGuards(doc, member, literal) {
  const checks = ["pageRows.length > pageSize.value", "(pageRows.length > 0 && (page.value - 1) * pageSize.value + pageRows.length > count)"];
  if (doc.robotApi.page) {
    for (const key of ["page", "pageSize"]) checks.push(`${member(doc.robotApi[key], literal)} !== ${key}.value`);
  }
  // Never stringify an unexpected nested object in the detail drawer.
  checks.push("pageRows.some(row => detailFields.some(({ name }) => {\n          const value = row[name]\n          return value != null && !['string', 'number', 'boolean'].includes(typeof value)\n        }))");
  return checks;
}

module.exports = { enabled, columns, selection, viewSetup, markup, pageGuards };
