"use strict";

const { inspectExport, inspectTemplateBindings } = require("./list-project-readiness.cjs");
const { listTable, machDependencyGap } = require("./list-table.cjs");
const detail = require("./list-detail.cjs");

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;
const API_MODULE = /^@\/api\/(?:[A-Za-z0-9][\w.-]*\/)*[A-Za-z0-9][\w.-]*$/;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ROW_FIELDS = new Set(["name", "label", "width"]);
const QUERY_FIELDS = new Set(["name", "label", "type"]);
const UNSUPPORTED = ["toolbar", "operations", "formSections", "subTables", "extensions", "features"];
const SCENARIO_FIELDS = new Set(["kind", "schemaVersion", "generator", "pattern", "renderTrack", "page", "pageId", "componentName", "createdOn", "author",
  "dir", "rowKey", "pageSize", "query", "columns", "robotApi", "tableComponent", "detailFields", ...UNSUPPORTED]);
const API_FIELDS = new Set(["module", "export", "rows", "total"]);

function validIdentifier(value) {
  return typeof value === "string" && IDENTIFIER.test(value) && !RESERVED_KEYS.has(value);
}

function present(value) {
  return typeof value === "string" && Boolean(value.trim());
}

function validPageSize(value) {
  return value === undefined || (Number.isInteger(value) && value > 0 && value <= 200);
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function usesProjectConventions(doc) {
  return [3, 4, 5].includes(doc.generator?.revision);
}

function validTimestamp(value) {
  return typeof value === "string" && value.length === 19 && validDate(value.slice(0, 10)) &&
    /^ (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u.test(value.slice(10));
}

function validPageDirectory(value) {
  return typeof value === "string" && value.startsWith("src/views/") &&
    value.split("/").every(segment => /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(segment) && segment === segment.trim());
}

function validateProjectHeaderMetadata(doc, errors) {
  if (!validTimestamp(doc.createdOn)) errors.push("createdOn 必须声明文件头时间，格式 YYYY-MM-DD HH:mm:ss");
  if (!validPageDirectory(doc.dir)) errors.push("dir 必须是 src/views/ 下的项目相对页面目录");
  if (doc.author !== undefined && !present(doc.author)) errors.push("author 应为非空文本");
}

function validateHeaderMetadata(doc, errors) {
  if (usesProjectConventions(doc)) return validateProjectHeaderMetadata(doc, errors);
  if (!validDate(doc.createdOn)) errors.push("createdOn 必须声明文件头日期，格式 YYYY-MM-DD");
  if (doc.author !== undefined && !present(doc.author)) errors.push("author 应为非空文本");
  if (doc.dir !== undefined && !present(doc.dir)) errors.push("dir 应为非空页面目录");
}

function validateMetadata(doc, errors) {
  if (doc.kind !== "wl-scenario" || doc.schemaVersion !== 1) errors.push("场景必须声明 kind=wl-scenario 和 schemaVersion=1");
  if (detail.enabled(doc)) {
    if (doc.pattern !== "list-detail" || doc.renderTrack !== "codegen") errors.push("RobotAdmin 修订 5 仅支持 list-detail/codegen 只读行详情");
  } else if (doc.pattern !== "list" || doc.renderTrack !== "codegen") {
    errors.push("RobotAdmin 生成器支持 list/codegen 普通查询列表");
  }
  if (!validPageSize(doc.pageSize)) errors.push("pageSize 必须是 1～200 的整数");
}

function validateIdentity(doc, errors) {
  for (const field of ["page", "pageId"]) {
    if (!present(doc[field])) errors.push(`缺少 ${field}`);
  }
  if (typeof doc.componentName !== "string" || !COMPONENT_NAME.test(doc.componentName)) {
    errors.push("componentName 必须是 PascalCase，如 UserList");
  }
  if (!validIdentifier(doc.rowKey)) errors.push("rowKey 必须声明真实数据里的稳定字段");
}

function validateTableChoice(doc, errors) {
  if (doc.tableComponent !== undefined && (![4, 5].includes(doc.generator?.revision) || !["C_Table", "MachTable"].includes(doc.tableComponent))) {
    errors.push("tableComponent 仅支持 RobotAdmin 修订 4 或 5 的 C_Table 或 MachTable");
  }
  if (doc.generator?.tableComponent !== undefined) {
    errors.push("generator 只包含 profile 和 revision，表格请用场景顶层的 tableComponent 指定");
  }
}

function validateShape(doc, errors) {
  validateTableChoice(doc, errors);
  for (const field of UNSUPPORTED) {
    const value = doc[field];
    if (value !== undefined && (!value || typeof value !== "object" || Object.keys(value).length)) {
      errors.push(`RobotAdmin 普通查询列表暂未实现 ${field}`);
    }
  }
  for (const field of Object.keys(doc)) {
    if (!SCENARIO_FIELDS.has(field)) errors.push(`RobotAdmin 场景不支持 ${field}，请核对字段名或模板范围`);
  }
}

function validResponsePath(value) {
  return Array.isArray(value) && value.length > 0 && value.every(validIdentifier);
}

function validateApi(doc, errors) {
  const api = doc.robotApi;
  if (!api || typeof api !== "object" || Array.isArray(api)) {
    errors.push("请声明 robotApi.module、robotApi.export 以及列表与总数的真实响应路径");
    return;
  }
  if (typeof api.module !== "string" || !API_MODULE.test(api.module)) {
    errors.push("robotApi.module 必须是项目内已有的 @/api/... 模块");
  }
  if (!validIdentifier(api.export)) errors.push("robotApi.export 必须是实际导出的查询函数");
  const paging = detail.enabled(doc) && (api.page !== undefined || api.pageSize !== undefined);
  validateResponseFields(api, errors, paging ? ["page", "pageSize"] : []);
}

function validateResponseFields(api, errors, echo) {
  const mapped = new Set();
  for (const field of Object.keys(api)) {
    if (!API_FIELDS.has(field) && !echo.includes(field)) errors.push(`RobotAdmin robotApi 不支持 ${field}，请核对接口映射字段名`);
  }
  for (const field of ["rows", "total", ...echo]) {
    if (!validResponsePath(api[field])) {
      errors.push(`robotApi.${field} 必须是响应字段路径数组，例如 ["data", "list"]`);
    } else if (echo.length && mapped.has(api[field].join("."))) {
      errors.push(`robotApi.${field} 与其他返回字段指向同一路径，请分别核对页码、页容量与总数`);
    } else {
      mapped.add(api[field].join("."));
    }
  }
}

function validateField(item, label, allowed, errors) {
  if (!item || typeof item !== "object" || !validIdentifier(item.name) || !present(item.label)) {
    errors.push(`${label} 每项必须包含字段名 name 和显示名 label`);
    return false;
  }
  for (const key of Object.keys(item)) {
    if (!allowed.has(key)) errors.push(`RobotAdmin ${label} 暂未实现属性 ${key}`);
  }
  return true;
}

function validateQueryField(item, errors) {
  if (["page", "pageSize"].includes(item.name) || (item.type !== undefined && item.type !== "input")) {
    errors.push(`query.${item.name} 仅支持独立的文本字段，page/pageSize 由分页控制`);
  }
}

function validateColumn(item, errors) {
  if (item.width !== undefined && (!Number.isFinite(item.width) || item.width <= 0)) {
    errors.push(`columns.${item.name}.width 必须是正数`);
  }
}

function validateFields(items, label, allowed, errors) {
  const names = new Set();
  for (const item of items) {
    if (!validateField(item, label, allowed, errors)) continue;
    if (names.has(item.name)) errors.push(`${label} 出现重复字段 ${item.name}`);
    const validateProperties = label === "query" ? validateQueryField : validateColumn;
    validateProperties(item, errors);
    names.add(item.name);
  }
}

function validateScenario(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return ["场景必须为 JSON 对象"];
  const errors = [];
  validateMetadata(doc, errors);
  validateIdentity(doc, errors);
  validateHeaderMetadata(doc, errors);
  validateShape(doc, errors);
  validateApi(doc, errors);
  validateDetails(doc, errors);
  if (!Array.isArray(doc.columns) || !doc.columns.length) errors.push("columns 必须声明至少一个显示列");
  else validateFields(doc.columns, "columns", ROW_FIELDS, errors);
  if (doc.query !== undefined && !Array.isArray(doc.query)) errors.push("query 必须是数组");
  else validateFields(doc.query || [], "query", QUERY_FIELDS, errors);
  return errors;
}

function validateDetails(doc, errors) {
  if (!detail.enabled(doc)) {
    if (doc.detailFields !== undefined) errors.push("detailFields 需要修订 5 的 list-detail 场景");
    return;
  }
  if (!Array.isArray(doc.detailFields) || !doc.detailFields.length) errors.push("detailFields 至少声明一个允许展示的详情字段");
  else validateFields(doc.detailFields, "detailFields", new Set(["name", "label"]), errors);
  if (Array.isArray(doc.columns) && doc.columns.some(c => c?.name === "_actions")) errors.push("_actions 已用于查看详情，请调整显示列");
}

function quotedTypeScript(value) {
  const body = JSON.stringify(value).slice(1, -1).replace(/\\["\\]|'/gu, (token) => {
    if (token === "\\\"") return '"';
    return token === "'" ? "\\'" : token;
  }).replace(/[\u2028\u2029]/gu, (char) => `\\u${char.charCodeAt(0).toString(16)}`);
  return `'${body}'`;
}

function typeScriptData(value, depth = 0) {
  if (typeof value === "string") return quotedTypeScript(value);
  if (typeof value === "number") return String(value);
  const array = Array.isArray(value);
  const entries = array ? value.map(item => typeScriptData(item, depth + 1)) :
    Object.entries(value).map(([key, member]) => `${key}: ${typeScriptData(member, depth + 1)}`);
  const [open, close] = array ? ["[", "]"] : ["{", "}"];
  if (entries.length === 0) return open + close;
  const indent = "  ".repeat(depth);
  return `${open}\n${entries.map(entry => `${indent}  ${entry},`).join("\n")}\n${indent}${close}`;
}

function emitData(doc) {
  const { module, export: exported, rows } = doc.robotApi;
  const modern = usesProjectConventions(doc);
  const literal = modern ? quotedTypeScript : JSON.stringify;
  const data = modern ? typeScriptData : value => JSON.stringify(value, null, 2);
  const rowType = `Awaited<ReturnType<typeof fetchList>>${rows.map(key => `[${literal(key)}]`).join("")}[number]`;
  const query = doc.query || [];
  const table = listTable(doc);
  const columns = doc.columns.map(({ name, label, width }) => ({ ...table.column(name, label), ...(width === undefined ? {} : { width }) }));
  const stableRowKey = [2, 3, 4, 5].includes(doc.generator?.revision);
  const keyType = stableRowKey ? "StableRowKey" : "keyof Row";
  const keyDefinition = stableRowKey ? stableRowKeyType(modern) : "";
  const filters = Object.fromEntries(query.map(({ name }) => [name, ""]));
  const filterDeclaration = modern ? projectFilterDeclaration(filters) : ` (${data(filters)} satisfies SearchFilters)`;
  const filtersType = "Omit<Parameters<typeof fetchList>[0], 'page' | 'pageSize'>";
  const searchFilters = modern ? `Partial<\n  ${filtersType}\n>` : `Partial<${filtersType}>`;
  return `${table.typeImport}
import type { ${exported} as fetchList } from ${literal(module)}

export type Row = ${rowType}
type SearchFilters = ${searchFilters}${keyDefinition}

export const title = ${literal(doc.page)}
export const rowKey = ${literal(doc.rowKey)} satisfies ${keyType}
export const defaultPageSize = ${doc.pageSize || 20}
${detail.columns(doc, table, data, columns)}
export const labels = ${data(Object.fromEntries(query.map(({ name, label }) => [name, label])))}
export const makeFilters = () =>${filterDeclaration}
`;
}

function stableRowKeyType(modern) {
  const type = "[Key in keyof Row]-?: Row[Key] extends string | number ? Key : never";
  return modern ? `\ntype StableRowKey = {\n  ${type}\n}[keyof Row]` : `\ntype StableRowKey = { ${type} }[keyof Row]`;
}

function projectFilterDeclaration(filters) {
  if (Object.keys(filters).length === 0) return " ({}) satisfies SearchFilters";
  return `\n  (${typeScriptData(filters, 1)}) satisfies SearchFilters`;
}

function templateOpenTag(tag, attributes, indent, modern) {
  if (!modern || attributes.length === 1) return `${indent}<${tag} ${attributes.join(" ")}>`;
  const props = attributes.map(attribute => `${indent}  ${attribute}`).join("\n");
  return `${indent}<${tag}\n${props}\n${indent}>`;
}

function actionIcon(indent, icon, local) {
  if (!local) return `${indent}<C_Icon
${indent}  name="material-symbols:${icon}"
${indent}  :size="16"
${indent}  aria-hidden="true"
${indent}/>`;
  const shape = {
    search: "M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Z",
    "restart-alt": "M3 4v6h6M3 10a9 9 0 1 1 2 8",
    refresh: "M21 4v6h-6M21 10A9 9 0 0 0 5 6M3 20v-6h6M3 14a9 9 0 0 0 16 4",
  }[icon];
  return `${indent}<NIcon :size="16" aria-hidden="true">
${indent}  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
${indent}    <path d="${shape}" />
${indent}  </svg>
${indent}</NIcon>`;
}

function actionButton(modern, indent, attributes, label, icon, local) {
  const start = templateOpenTag("NButton", attributes, indent, modern);
  if (!modern) return `${start}${label}</NButton>`;
  return `${start}
${indent}  <template #icon>
${actionIcon(indent + "    ", icon, local)}
${indent}  </template>
${indent}  ${label}
${indent}</NButton>`;
}

function emitFilterForm(query, modern, local) {
  if (!query.length) return "";
  const indent = modern ? "          " : "            ";
  const fields = query.map(({ name }) => `${indent}<label>
${indent}  <span>{{ labels.${name} }}</span>
${indent}  <NInput v-model:value="filters.${name}" />
${indent}</label>`).join("\n");
  const buttonIndent = local ? "            " : "          ";
  const actions = [
    actionButton(modern, buttonIndent, ['attr-type="submit"', 'type="primary"'], "查询", "search", local),
    actionButton(modern, buttonIndent, ['@click="reset"'], "重置", "restart-alt", local),
  ].join("\n");
  return `      <form @submit.prevent="search">
        <NSpace align="end">
${fields}
${local ? `          <NSpace>\n${actions}\n          </NSpace>` : actions}
        </NSpace>
      </form>
`;
}

function listBindings(doc, hasQuery, modern) {
  const fields = [...(hasQuery ? ["filters", "search", "reset"] : []), "rows", "loading", "error", "page", "pageSize", "total", "loadList", "changePage"];
  if (detail.enabled(doc)) fields.push("selectedRow", "openDetail", "closeDetail");
  return modern && (hasQuery || detail.enabled(doc)) ? `\n${fields.map(field => `    ${field},`).join("\n")}\n  ` : ` ${fields.join(", ")} `;
}

function emitViewScript(doc, hasQuery, modern) {
  const indent = modern ? "  " : "";
  const literal = modern ? quotedTypeScript : JSON.stringify;
  const fieldsText = listBindings(doc, hasQuery, modern);
  const call = modern && !hasQuery ? "\n    useList()" : " useList()";
  return `<script setup lang="ts">
${listTable(doc).viewImport}${indent}import { ${detail.enabled(doc) ? "detailFields, makeTable" : "columns"}, ${hasQuery ? "labels, " : ""}rowKey, title } from './data'
${indent}import { useList } from './useList'

${indent}defineOptions({ name: ${literal(doc.componentName)} })

${indent}const {${fieldsText}} =${call}
${detail.enabled(doc) ? detail.viewSetup(listTable(doc)) : ""}${indent}onMounted(loadList)
</script>`;
}

function emitView(doc) {
  const query = doc.query || [];
  const modern = usesProjectConventions(doc);
  const local = [4, 5].includes(doc.generator?.revision);
  const alert = templateOpenTag("NAlert", ['v-if="error"', 'type="error"', 'title="列表加载失败"'], "      ", modern);
  const card = `  <NCard :title="title">
    <NSpace vertical>
${emitFilterForm(query, modern, local)}${alert}
${actionButton(modern, "        ", ['size="small"', '@click="loadList"'], "重试", "refresh", local)}
      </NAlert>
${listTable(doc).markup(detail.enabled(doc))}
    </NSpace>
  </NCard>${detail.enabled(doc) ? detail.markup : ""}`;
  return `${emitViewScript(doc, Boolean(query.length), modern)}

<template>
${local ? `  <section>\n${card.replace(/^/gmu, "  ")}\n  </section>` : card}
</template>
`;
}

function responseMember(path, literal) {
  return `response${path.map(key => `[${literal(key)}]`).join("")}`;
}

function controllerLayout(modern, doc) {
  const call = modern ? `run(signal =>
        fetchList(
          { ...appliedFilters, page: page.value, pageSize: pageSize.value },
          signal
        )
      )` : "run(signal => fetchList({ ...appliedFilters, page: page.value, pageSize: pageSize.value }, signal))";
  const guards = ["!Array.isArray(pageRows)", "!hasStableRowKeys(pageRows)", "!Number.isSafeInteger(count)", "count < 0"];
  if (detail.enabled(doc)) guards.push(...detail.pageGuards(doc, responseMember, quotedTypeScript));
  const fields = ["filters", "search", "reset", "rows", "loading", "error", "page", "pageSize", "total", "loadList", "changePage"];
  return {
    call,
    check: modern ? `\n        ${guards.join(" ||\n        ")}\n      ` : guards.join(" || "),
    result: modern ? `\n    ${fields.join(",\n    ")},\n  ` : ` ${fields.join(", ")} `,
    guardBreak: modern ? "\n      " : " ",
  };
}

function emitController(doc) {
  const api = doc.robotApi;
  const modern = usesProjectConventions(doc);
  const literal = modern ? quotedTypeScript : JSON.stringify;
  const vue = modern ? "" : "import { reactive, ref, shallowRef } from 'vue'\n";
  const composable = modern ? "" : "import { useLatestRequest } from '@/composables/useLatestRequest'\n";
  const layout = controllerLayout(modern, doc);
  const table = listTable(doc);
  return `${vue}${table.eventImport}import { ${api.export} as fetchList } from ${literal(api.module)}
${composable}import { defaultPageSize, ${detail.enabled(doc) ? "detailFields, " : ""}makeFilters, rowKey, type Row } from './data'

/** 校验当前页的行键，避免重复标识导致选择与渲染错乱。 */
function hasStableRowKeys(rows: Row[]) {
  const keys = new Set<string | number>()
  for (const row of rows) {
    const key = row?.[rowKey]
    if (typeof key !== 'string' && typeof key !== 'number') return false
    if (typeof key === 'string' ? !key.trim() : !Number.isFinite(key))${layout.guardBreak}return false
    if (keys.has(key)) return false
    keys.add(key)
  }
  return true
}

/** 管理查询、分页及可取消的列表请求。 */
export function useList() {
  const filters = reactive(makeFilters())
  let appliedFilters = makeFilters()
  const rows = shallowRef<Row[]>([])
  const page = ref(1)
  const pageSize = ref(defaultPageSize)
  const total = ref(0)
  const error = ref(false)
  const { loading, run } = useLatestRequest()
  let requestSequence = 0${detail.enabled(doc) ? detail.selection : ""}

  /** 从项目 API 加载当前分页，只有最新响应可以更新页面。 */
  async function loadList() {
    const request = ++requestSequence
    error.value = false${detail.enabled(doc) ? "\n    closeDetail()" : ""}
    try {
      const response = await ${layout.call}
      if (request !== requestSequence || response === undefined) return
      const pageRows = ${responseMember(api.rows, literal)}
      const count = ${responseMember(api.total, literal)}
      if (${layout.check}) {
        throw new Error('列表响应的行键或分页总数不符合接口约定')
      }
      rows.value = pageRows
      total.value = count
    } catch {
      if (request !== requestSequence) return
      error.value = true
      rows.value = []
    }
  }

  /** 应用查询草稿并回到第一页。 */
  function search() {
    appliedFilters = { ...filters }
    page.value = 1
    return loadList()
  }

  /** 恢复默认查询条件并刷新列表。 */
  function reset() {
    Object.assign(filters, makeFilters())
    return search()
  }

  /** 保持已提交的条件，只更新分页。 */
  ${table.changePage}
    page.value = nextPage
    pageSize.value = nextPageSize
    return loadList()
  }

  return {${detail.enabled(doc) ? "\n    selectedRow,\n    openDetail,\n    closeDetail," : ""}${layout.result}}
}
`;
}

function commentText(value) {
  return value.replace(/[\r\n\u2028\u2029]+/g, " ").replace(/\*\//g, "* /").replace(/-{2,}/g, (run) => run.split("").join(" "));
}

function header(doc, file, description) {
  if (usesProjectConventions(doc)) return projectHeader(doc, file, description);
  const lines = [
    ` * @Author: ${commentText(doc.author || "@agile-team/wl-skills-kit")}`,
    ` * @Date: ${doc.createdOn}`,
    ` * @FilePath: ${commentText(doc.dir ? `${doc.dir}/${file}` : file)}`,
    ` * @Description: ${description}`,
  ];
  const [open, close] = file.endsWith(".vue") ? ["<!--", "-->"] : ["/*", " */"];
  return [open, ...lines, close, ""].join("\n");
}

function projectHeader(doc, file, description) {
  const author = commentText(doc.author || "@agile-team/wl-skills-kit");
  const filePath = commentText(`\\${doc.dir.replaceAll("/", "\\")}\\${file}`);
  const [open, close] = file.endsWith(".vue") ? ["<!--", "-->"] : ["/**", " */"];
  return `${open}
 * @Author: ${author}
 * @Date: ${doc.createdOn}
 * @LastEditors: ${author}
 * @LastEditTime: ${doc.createdOn}
 * @FilePath: ${filePath}
 * @Description: ${description}
 * Copyright (c) ${doc.createdOn.slice(0, 4)} by CHENY, All Rights Reserved 😎.
${close}

`;
}

function compileScenario(doc, options = {}) {
  const errors = validateScenario(doc);
  if (options.track && options.track !== "codegen") errors.push("RobotAdmin 普通列表只支持 codegen");
  if (usesProjectConventions(doc || {}) && options.outputDir && options.outputDir !== doc.dir) {
    errors.push(`页面实际目录 ${options.outputDir} 与场景 dir ${doc.dir} 不一致，请先同步场景 dir 和文件头路径`);
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    track: "codegen",
    files: {
      "index.vue": header(doc, "index.vue", "查询列表页面") + emitView(doc),
      "data.ts": header(doc, "data.ts", "查询字段、表格列和主键约定") + emitData(doc),
      "useList.ts": header(doc, "useList.ts", "列表请求和分页控制") + emitController(doc),
    },
  };
}

function projectRequirements(doc, { projectRoot } = {}) {
  const module = `src/${doc.robotApi.module.slice(2)}`;
  const candidates = /\.[cm]?[jt]s$/.test(module) ? [module] : [`${module}.ts`, `${module}.js`, `${module}/index.ts`, `${module}/index.js`];
  const requirements = [
    { candidates, label: doc.robotApi.module, inspect: (source, file, readSource) => inspectExport(source, file, doc.robotApi.export, { scenario: doc, readSource }) },
    { candidates: ["src/composables/useLatestRequest.ts", "src/composables/useLatestRequest.js"], label: "@/composables/useLatestRequest",
      inspect: (source, file) => inspectExport(source, file, "useLatestRequest") },
  ];
  if (usesProjectConventions(doc)) {
    requirements.push(...templateRequirements(doc, projectRoot));
  }
  return requirements;
}

function templateRequirements(doc, projectRoot) {
  const local = [4, 5].includes(doc.generator.revision);
  const components = doc.tableComponent === "MachTable" ? [] : ["C_Table"];
  if (!local) components.unshift("C_Icon");
  if (detail.enabled(doc)) components.push("NDrawer", "NDrawerContent", "NDescriptions", "NDescriptionsItem");
  const globals = ["onMounted", "reactive", "ref", "shallowRef", "useLatestRequest",
    "NAlert", "NButton", "NCard", "NSpace", ...(doc.query?.length ? ["NInput"] : []), ...(local ? ["NIcon"] : [])];
  if (detail.enabled(doc)) globals.push("h", "onDeactivated");
  const requirements = [
    {
      candidates: ["src/types/auto-imports.d.ts"],
      label: "自动导入声明 src/types/auto-imports.d.ts（先运行 bun run typecheck 生成）",
      inspect: (source, file) => inspectTemplateBindings(source, file, "global", globals),
    },
  ];
  if (components.length) requirements.push({
    candidates: ["src/types/components.d.ts"],
    label: "组件声明 src/types/components.d.ts（先运行 bun run typecheck 生成）",
    inspect: (source, file, readSource) => inspectTemplateBindings(source, file, "components", components, { projectRoot, readSource }),
  });
  return requirements;
}

function generationGaps(doc, { projectRoot } = {}) {
  return doc.tableComponent === "MachTable" ? [machDependencyGap(projectRoot)].filter(Boolean) : [];
}

module.exports = { compileScenario, validateScenario, projectRequirements, generationGaps };
