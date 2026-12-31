"use strict";

const { fieldsOf, keyNames, writable, hasRules } = require("./form-contract.cjs");

const json = value => JSON.stringify(value);
const guarded = (doc, field) => writable(doc, field) && hasRules(field);

function fieldProps(doc, field) {
  const lines = [];
  if (!writable(doc, field)) lines.push("    disabled: true,");
  if (field.type === "number") lines.push("    logicType: BusLogicDataType.number,");
  if (guarded(doc, field)) {
    lines.push(`    rules: toElementRules(ruleMap[${json(field.name)}]) as BaseFormItemDesc["rules"],`);
  }
  return lines;
}

function constraintsOf(field) {
  const label = json(field.label);
  const constraints = field.constraints || {};
  if (field.type === "number") {
    const { minimum: min, maximum: max, ...limits } = constraints;
    return [`SPEC_RULES.numeric(${json({ ...limits, min, max })}, ${label})`];
  }
  const rules = [];
  for (const key of ["minLength", "maxLength"]) {
    if (constraints[key] !== undefined) rules.push(`SPEC_RULES.${key}(${label}, ${constraints[key]})`);
  }
  if (constraints.pattern) {
    rules.push(`createSpec("blur", value => new RegExp(${json(constraints.pattern)}).test(String(value)), ${label} + "格式不正确")`);
  }
  return rules;
}

function emitRule(field) {
  const rules = constraintsOf(field).map(rule => field.required ? rule : `optional(${rule})`);
  if (field.required) rules.unshift(`SPEC_RULES.required(${json(field.label)})`);
  return `  ${json(field.name)}: [${rules.join(", ")}],`;
}

function formValidation(fields) {
  if (!fields.length) return { imports: "", definition: "", validate: "" };
  const rules = fields.map(emitRule).join("\n");
  const names = ["validateRecord", "toElementRules", "type RuleSpec"];
  for (const helper of ["SPEC_RULES", "optional", "createSpec"]) {
    if (rules.includes(helper + (helper === "SPEC_RULES" ? "." : "("))) names.push(helper);
  }
  return {
    imports: `import { ${names.join(", ")} } from "@robot-admin/form-validate";`,
    definition: `const ruleMap: Record<string, RuleSpec[]> = {\n${rules}\n};`,
    validate: `      const error = await validateRecord(payload, ruleMap);
      if (expired(current)) return;
      if (error) {
        ElMessage.warning(error.message);
        return;
      }`,
  };
}

function recordDefinitions(doc, columns) {
  const table = doc.subTables?.[0];
  const keys = doc.query.map(q => `  { name: ${json(q.name)}, label: ${json(q.label)}, showColon: false, placeholder: ${json(q.placeholder || "请输入" + q.label)} },`);
  return `export const queryItems: BaseQueryItemDesc<any>[] = [
${keys.join("\n")}
];
const queryKeys: string[] = ${json(keyNames(doc))};
const mapping = ${json(doc.features.responseMapping)} as const;
${table ? `// @wl-scenario-subtable:${json({ name: table.name, label: table.label })}
export const bottomTableColumns: TableColumnDesc<any>[] = defineColumns([
${columns}
] as any) as TableColumnDesc<any>[];` : ""}`;
}

function emitData(doc, ctx, { helpers, columns, items }) {
  const record = doc.pattern === "record-form";
  const { rejectedCodes = [], conflictCodes = [] } = doc.features?.writeResult || {};
  const fields = fieldsOf(doc);
  const editable = fields.filter(field => writable(doc, field));
  const validation = formValidation(editable.filter(hasRules));
  const defaults = Object.fromEntries(editable.filter(f => f.defaultValue !== undefined).map(f => [f.name, f.defaultValue]));
  const api = helpers.buildApiConfig(doc);
  const endpoints = record ? ["getByKey", "saveOrUpdate"] : ["getById", "save", "update"];
  return [
    emitImports(doc, record, fields),
    validation.imports,
    `export const ${record ? "BOTTOM" : "FORM"}_TABLE_CID = ${json(ctx.tableCid)};`,
    `export const API_CONFIG = {\n${endpoints.map(k => `  ${k}: ${json(api[k])},`).join("\n")}\n} as const;`,
    validation.definition,
    `type EditorItem = BaseFormItemDesc<any> & { required?: boolean };
export const formItems: EditorItem[] = [\n${items}\n];`,
    record ? recordDefinitions(doc, columns) : "",
    `type Row = Record<string, any>;
const defaults: Row = ${json(defaults)};
const editable: string[] = ${json(editable.map(f => f.name))};
const visible: string[] = ${json(fields.map(f => f.name))};
const validKey = (v: unknown) => typeof v === "number" ? Number.isFinite(v) : typeof v === "string" && !!v.trim();
const sameKey = (a: unknown, b: unknown) => validKey(a) && validKey(b) && String(a) === String(b);
const pick = (source: Row, names: string[]): Row =>
  Object.fromEntries(names.filter(name => Object.prototype.hasOwnProperty.call(source, name)).map(name => [name, source[name]]));
const accepted = (response: Row) => validKey(response?.code) && String(response.code) === "2000" && response.data !== false;
const rejectedCodes: string[] = ${json(rejectedCodes.map(String))};
const conflictCodes: string[] = ${json(conflictCodes.map(String))};
const revision = (value: unknown) => {
  const n = typeof value === "string" && /^\\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
};
const sameDraft = (a: Row, b: Row) => editable.every(name => Object.is(a[name], b[name]));`,
    lifecycle(record, validation.validate),
    record ? recordActions() : routeActions(),
    "}\n",
    record ? "" : routeBindings(),
  ].filter(Boolean).join("\n");
}

function pageTypes(record, logical, detail) {
  const types = record ? ["type BaseQueryItemDesc", "type ActionButtonDesc"] : [];
  if (record && detail) types.push("type TableColumnDesc");
  if (logical) types.push("BusLogicDataType");
  return types.length ? `import { ${types.join(", ")} } from "@/types/page";` : "";
}

function emitImports(doc, record, fields) {
  const logical = fields.some(field => ["number", "dict"].includes(field.type));
  return [
    `import { computed, h, onActivated, onDeactivated, onScopeDispose, ref${record ? "" : ", watch"} } from "vue";`,
    !record ? 'import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from "vue-router";' : "",
    record && doc.subTables?.length ? 'import { defineColumns } from "@agile-team/wl-skills-ui/runtime";' : "",
    pageTypes(record, logical, doc.subTables?.length),
    'import type { BaseFormItemDesc } from "@jhlc/common-core/src/components/form/common/type";',
    'import c_spliterTitle from "@/components/local/c_spliterTitle/index.vue";',
    `import { getAction, postAction${record ? "" : ", putAction"} } from "@jhlc/common-core/src/api/action";`,
    `import { ElMessage, ElMessageBox } from "element-plus";`,
  ].filter(Boolean).join("\n");
}

function writeGuards(record) {
  return `  function unchanged(payload: Row) {
    return sameDraft(form.value, payload)${record ? " && queryKeys.every(name => sameKey(key.value[name], queryParam.value[name]))" : ""};
  }

  function handleRejected(error: Row, current: number) {
    if (expired(current)) return;
    const result = error?.response?.data ?? error?.data;
    if (!rejected(result)) handleFailure();
  }
`;
}

function lifecycle(record, validation) {
  return `
export function useEditor() {
  const form = ref<Row>({ ...defaults });
  const loading = ref(false);
  const saving = ref(false);
  const recovery = ref("");
  const writing = ref(false);
  const busy = computed(() => loading.value || saving.value || writing.value);
  const blocked = computed(() => busy.value || !!recovery.value);
  const key = ref<Row>({});
  let identity: Row = {};
  let request = 0;
  let disposed = false;
  let inactive = false;
  let pending: Row | undefined;
  let verified: Row | undefined;
  let receipt: "unknown" | "conflict" | "accepted" = "unknown";
  let expectedRevision: number | undefined;
  let session = 0;
  const expired = (id: number) => disposed || inactive || id !== session;
  onScopeDispose(() => {
    disposed = true;
    request++;
  });
  onDeactivated(() => {
    inactive = true;
    session++;
    request++;
    if (pending) recovery.value = "提交结果仍需核对，请先重新读取或返回列表确认。";
    else if (loading.value) recovery.value = "读取已中断，请重新读取。";
    loading.value = false;
    saving.value = false;
  });
  onActivated(() => { inactive = false; });
${record ? `  const queryParam = ref<Row>({});
  const bottomTableData = ref<Row[]>([]);
  recovery.value = "请先查询主记录。";` : `  const router = useRouter();
  const isEdit = computed(() => validKey(key.value.id));`}

  function clear() {
    request++;
    key.value = {};
    identity = {};
    pending = verified = undefined;
    receipt = "unknown";
    expectedRevision = undefined;
    recovery.value = "";
    loading.value = false;
    form.value = { ...defaults };${record ? "\n    bottomTableData.value = [];" : ""}
  }

  async function refresh() {
    if (disposed || inactive || busy.value || !recovery.value) return;
    if (receipt === "conflict") {
      const current = session;
      loading.value = true;
      const discard = await ElMessageBox.confirm("载入最新记录会放弃当前草稿，请先保留需要的内容。", "版本冲突")
        .then(() => true, () => false);
      if (expired(current)) return;
      loading.value = false;
      if (!discard) return;
    }
    return read();
  }

  function matches(row: Row, selected: Row) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return false;
    if (!Object.keys(selected).every(name => sameKey(row[name], selected[name]))) return false;
    if (validKey(identity.id) && !sameKey(identity.id, row.id)) return false;
    if (Object.prototype.hasOwnProperty.call(row, "revision") && revision(row.revision) === undefined) return false;
    return true;
  }

  function freshVersion(row: Row) {
    const actual = revision(row.revision);
    if (expectedRevision !== undefined && actual !== expectedRevision) return false;
    const before = revision(identity.revision);
    return before === undefined || (actual !== undefined && actual > before);
  }

  function applyRead(res: Row, selected: Row) {
    if (!accepted(res)) throw new Error();
    const row = ${record ? "res.data?.[mapping.main]" : "res.data"};
    if (!matches(row, selected)) throw new Error();
    const submitted = pending;
    if (submitted && !matchesWrite(row, submitted)) return;
${record ? `    const lines = res.data[mapping.details];
    if (lines != null && !Array.isArray(lines)) throw new Error();
    bottomTableData.value = lines ?? [];` : ""}
    return applyValues(row, submitted);
  }

  function matchesWrite(row: Row, submitted: Row) {
    if (!freshVersion(row)) {
      recovery.value = "回读版本尚未更新或与提交回执不一致，请重新读取或核对最新记录。";
      return;
    }
    if (receipt !== "conflict" && editable.some(name => submitted[name] !== undefined && !Object.is(submitted[name], row[name]))) {
      recovery.value = "回读内容与提交不一致，已保留输入。请重新读取或从列表核对。";
      return;
    }
    return true;
  }

  function applyValues(row: Row, submitted?: Row) {
    const next = pick(row, visible);
    const changed = !!submitted && receipt !== "conflict" && !sameDraft(submitted, form.value);
    if (submitted) verified = pick(next, editable);
    if (changed) {
      for (const name of editable) {
        if (!Object.is(form.value[name], submitted[name])) next[name] = form.value[name];
      }
      ElMessage.warning("提交后又有修改，已保留新输入，请核对后保存。");
    } else if (submitted && receipt === "unknown") {
      ElMessage.warning("当前记录已匹配，但未收到原始保存确认。");
    }
    pending = undefined;
    identity = pick(row, ["id", "revision"]);
    form.value = next;
    recovery.value = "";
    return !changed && receipt === "accepted";
  }

  async function read() {
    if (disposed || loading.value || !Object.keys(key.value).length) return;
    const current = ++request;
    const selected = { ...key.value };
    loading.value = true;
    try {
${record ? `      const res = await getAction(API_CONFIG.getByKey, selected);` : `      const path = API_CONFIG.getById.replace("{id}", encodeURIComponent(String(selected.id)));
      const res = await getAction(path, {});`}
      if (request === current) return applyRead(res, selected);
    } catch {
      if (request !== current) return;
      recovery.value = pending
        ? "提交后未能核对记录，已保留输入。请重新读取，勿重复提交。"
        : "未能读取对应记录，请核对查询条件或重新读取。";
      ElMessage.warning(recovery.value);
    } finally {
      if (request === current) loading.value = false;
    }
  }

  function rejected(result: Row) {
    if (!validKey(result?.code)) return false;
    const code = String(result.code);
    if (conflictCodes.includes(code)) {
      receipt = "conflict";
      recovery.value = "版本冲突，未覆盖服务器数据。请先保留草稿，再读取最新版本。";
      return true;
    }
    if (rejectedCodes.includes(code) || (code === "2000" && result.data === false)) {
      pending = undefined;
      ElMessage.error("保存未成功，已保留输入，请核对后再试。");
      return true;
    }
    return false;
  }

  function acceptWrite(response: Row) {
    if (rejected(response)) return false;
    if (!accepted(response)) throw new Error();
    const row = response.data;
    if (row && typeof row === "object" && Object.prototype.hasOwnProperty.call(row, "affectedRows") && row.affectedRows !== 1) {
      throw new Error();
    }
    bindWriteId(row);
    if (row?.revision !== undefined) {
      expectedRevision = revision(row.revision);
      if (expectedRevision === undefined) throw new Error();
    }
    receipt = "accepted";
    return true;
  }

  function bindWriteId(row: Row) {
    if (row?.id !== undefined && validKey(identity.id) && !sameKey(row.id, identity.id)) throw new Error();
${record ? `    if (row?.id !== undefined) {
      if (!validKey(row.id)) throw new Error();
      identity.id = row.id;
    }` : `    if (!isEdit.value) {
      const id = row?.id ?? row;
      if (!validKey(id)) throw new Error();
      key.value = { id };
    }`}
  }

  function handleFailure() {
    if (disposed) return;
    if (!pending) {
      ElMessage.warning("校验未完成，已保留输入，请重试。");
      return;
    }
    recovery.value = Object.keys(key.value).length
      ? "保存结果待核对，已保留输入。请重新读取，勿重复提交。"
      : "未获得新增记录编号，请返回列表核对结果，勿重复新增。";
    ElMessage.warning(recovery.value);
  }

${writeGuards(record)}
  async function submit(payload: Row, current: number) {
    if (expired(current)) return;
    if (!unchanged(payload)) {
      ElMessage.warning("输入或查询条件已变化，请重新核对后保存。");
      return;
    }
    pending = payload;
    expectedRevision = undefined;
    receipt = "unknown";
    let response;
    writing.value = true;
    try {
${record ? `      response = await postAction(API_CONFIG.saveOrUpdate, { ...payload });` : `      response = isEdit.value
        ? await putAction(API_CONFIG.update, { ...payload })
        : await postAction(API_CONFIG.save, { ...payload });`}
    } catch (error) {
      handleRejected(error as Row, current);
      return;
    } finally {
      writing.value = false;
    }
    if (expired(current) || !acceptWrite(response)) return;
    if (await read() && !expired(current)) ElMessage.success("已保存并重新读取记录。");
  }

  function canSave() {
    if (disposed || inactive || blocked.value) return false;
${record ? `    if (!queryKeys.every(name => sameKey(key.value[name], queryParam.value[name]))) {
      ElMessage.warning("查询条件已变化，请先查询要保存的记录。");
      return false;
    }` : ""}
    if (verified && sameDraft(form.value, verified)) {
      ElMessage.warning("当前内容没有新的修改，无需重复提交。");
      return false;
    }
    return true;
  }

  async function handleSave() {
    if (!canSave()) return;
    const current = session;
    saving.value = true;
    try {
      const payload: Row = { ...pick(form.value, editable), ...key.value, ...identity };
${validation}
${record ? `      const confirmed = await ElMessageBox.confirm("确认保存当前实绩？", "保存").then(() => true, () => false);
      if (!confirmed) return;` : ""}
      await submit(payload, current);
    } catch {
      if (!expired(current)) handleFailure();
    } finally {
      if (!expired(current)) saving.value = false;
    }
  }
`;
}

function recordActions() {
  return `  function reset() {
    if (saving.value || pending || disposed || inactive) return;
    clear();
    queryParam.value = {};
    recovery.value = "请先查询主记录。";
  }

  function select() {
    if (saving.value || disposed || inactive) return;
    if (pending) {
      if (queryKeys.every(name => sameKey(key.value[name], queryParam.value[name]))) return refresh();
      ElMessage.warning("请先核对上次提交结果，再切换记录。");
      return;
    }
    const selected = pick(queryParam.value, queryKeys);
    if (!queryKeys.every(name => validKey(selected[name]))) {
      ElMessage.warning("请填写完整的查询主键。");
      return;
    }
    clear();
    key.value = selected;
    return read();
  }

  const toolbars: ActionButtonDesc[] = [
    { name: "save", label: "保存", type: "primary", disabled: () => blocked.value, loading: () => saving.value, onClick: handleSave },
    { name: "reset", label: "重置", disabled: () => saving.value || !!pending, onClick: reset },
  ];
  const canRefresh = computed(() => !!recovery.value && !!Object.keys(key.value).length);
  return { form, busy, blocked, recovery, canRefresh, refresh, queryParam, select, reset, bottomTableData, toolbars, handleSave };`;
}

function routeActions() {
  return `  function loadDetail(id: unknown) {
    if (saving.value || disposed || inactive) return;
    if (pending && (sameKey(key.value.id, id) || id === undefined)) return refresh();
    clear();
    if (id === undefined) return;
    if (!validKey(id)) {
      recovery.value = "记录编号不正确，请从列表重新打开。";
      return;
    }
    key.value = { id };
    return read();
  }

  function handleCancel() {
    if (!saving.value) router.back();
  }

  const canRefresh = computed(() => !!recovery.value && isEdit.value);
  return { form, busy, blocked, saving, recovery, canRefresh, refresh, isEdit, loadDetail, handleSave, handleCancel };`;
}

function emitHeading(doc, toggle, title) {
  const record = doc.pattern === "record-form";
  const toggleTag = toggle ? '\n    <ElCheckbox v-model="showRequiredOnly" :disabled="busy">只看必填项</ElCheckbox>' : "";
  return record ? `    <BaseQuery :form="queryParam" :items="queryItems" :columns="${doc.queryColumns || 4}" :auto-select="false"
      @select="select" @reset="reset" />
    <BaseToolbar size="small" :items="toolbars" />${toggleTag}` :
    `    <div class="page-header">
      <span class="page-title">${title}</span>
      <span class="page-tag page-tag--add">{{ isEdit ? "编辑" : "新增" }}</span>${toggleTag}
    </div>
    <div class="page-toolbar">
      <ElButton type="primary" size="small" :loading="saving" :disabled="blocked" @click="handleSave">保存</ElButton>
      <ElButton size="small" :disabled="saving" @click="handleCancel">取消</ElButton>
    </div>`;
}

function routeBindings() {
  return `export function useRouteEditor() {
  const editor = useEditor();
  const route = useRoute();
  const { path } = route;
  onBeforeRouteUpdate(() => !editor.saving.value);
  onBeforeRouteLeave(() => !editor.saving.value);
  let previous: unknown = Symbol();
  let active = true;
  function syncRoute() {
    const { id } = route.query;
    if (!active || route.path !== path || id === previous) return;
    previous = id;
    void editor.loadDetail(id);
  }
  onDeactivated(() => { active = false; });
  onActivated(() => { active = true; syncRoute(); });
  watch(() => [route.path, route.query.id], syncRoute, { immediate: true });
  return editor;
}
`;
}

function emitSetup(record, detail, toggle) {
  const extras = detail ? ", bottomTableColumns, BOTTOM_TABLE_CID" : "";
  const bindings = record ? `queryParam, select, reset, toolbars${detail ? ", bottomTableData" : ""}` : "saving, isEdit, handleSave, handleCancel";
  const viewMode = toggle ? `import { ref } from "vue";
import { useFormRequiredOnly } from "@/hooks/useFormRequiredOnly";
const formRef = ref();
const { visibleItems, showRequiredOnly } = useFormRequiredOnly(formItems, formRef);` : "";
  const entry = record ? "useEditor" : "useRouteEditor";
  return `<script setup lang="ts">
import { ${entry}, formItems${record ? ", queryItems" : ""}${extras} } from "./data";
${viewMode}
const { form, busy, blocked, recovery, canRefresh, refresh, ${bindings} } = ${entry}();
</script>`;
}

function emitVue(doc, toggle, title) {
  const record = doc.pattern === "record-form";
  const detail = record && doc.subTables?.length;
  const heading = emitHeading(doc, toggle, title);
  return `<template>
  <div class="app-container app-page-container" v-loading="busy">
${heading}
    <div v-if="recovery" role="alert">
      {{ recovery }}
      <ElButton v-if="canRefresh" size="small" :disabled="busy" @click="refresh">重新读取</ElButton>
    </div>
    <div class="${record ? "form-table-content" : "form-body"}">
      <BaseForm${toggle ? ' ref="formRef"' : ""} :form="form" :disabled="blocked" :items="${toggle ? "visibleItems" : "formItems"}" :columns="4" label-width="110px" />
${detail ? `      <BaseTable render-type="agGrid" :cid="BOTTOM_TABLE_CID" :columns="bottomTableColumns" :data="bottomTableData" :height="300" />\n` : ""}    </div>
  </div>
</template>

${emitSetup(record, detail, toggle)}

<style scoped lang="scss">
@import "./index.scss";
</style>
`;
}

module.exports = { emitData, emitVue, fieldProps };
