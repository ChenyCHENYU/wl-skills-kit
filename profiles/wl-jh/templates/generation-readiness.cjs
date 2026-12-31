"use strict";

const PLACEHOLDER = "TODO: wl-api-contract 确认 operation 后实现";
const { LIST_PATTERNS } = require("../../../lib/scenario-template");
const CREATE_LABEL_RE = /^(?:新增|新建|添加|创建)/;

function needsModal(item) {
  if (!item) return false;
  return ["openModal", "edit", "view"].includes(item.action) || (!item.action && CREATE_LABEL_RE.test(item.label));
}

function hasContent(value) {
  return Array.isArray(value) ? value.length > 0 : !!value;
}

function hasFields(doc) {
  return doc.formSections?.some(section => section.fields?.length);
}

function masterDetailGaps(doc, modalActions) {
  const gaps = [];
  if (!doc.subTables?.length) gaps.push("主从表缺少从表。请声明从表资源和列，或改用普通列表。");
  if (modalActions.length) gaps.push(`主从表模板尚未接入表单操作：${modalActions.join("、")}。请按项目页面实现并复扫。`);
  for (const table of doc.subTables || []) {
    const fields = ["query", "toolbar", "operations", "editable", "inlineEdit"].filter(key => hasContent(table?.[key]));
    if (fields.length) gaps.push(`从表「${table.name || table.label}」的 ${fields.join("、")} 尚无对应实现。请按项目页面实现并复扫。`);
  }
  return gaps;
}

function modalFieldGaps(doc) {
  if (!(doc.generator?.revision >= 2)) return [];
  const fields = (doc.formSections || []).flatMap(section => section?.fields || []);
  return fields.filter(field => {
    const supportedType = field?.type === undefined || field.type === "input";
    return !supportedType || field.defaultValue !== undefined || ["readonly", "multiple", "constraints"].some(key => hasContent(field[key]));
  }).map(field => `表单字段「${field.label}」包含当前模板未实现的控件或约束。请按项目组件实现并复扫。`);
}

const usable = value => typeof value === "string" && !!value.trim() && !/【[^】]+】|(?:^|\/)(?:undefined|null)(?:\/|$)/.test(value);

function endpointGaps(doc) {
  const gaps = [];
  const requireEndpoint = (key, resource, byId = false) => {
    const path = doc.apiConfig?.[key];
    if (path === undefined && usable(doc.serviceShort) && usable(resource)) return;
    if (!usable(path)) gaps.push(`请补齐 apiConfig.${key} 或用于推导该接口的服务和资源名。`);
    else if (byId && path.split("{id}").length !== 2) gaps.push(`apiConfig.${key} 需要一个 {id} 占位符，确保按当前记录请求。`);
  };
  if (doc.pattern === "change-history") {
    for (const key of ["changeHistoryList", "getById", "getDiffById"]) requireEndpoint(key, doc.resourceName, key !== "changeHistoryList");
  } else if (doc.pattern === "record-form") {
    for (const key of ["getByKey", "saveOrUpdate"]) requireEndpoint(key);
  } else {
    if (LIST_PATTERNS.has(doc.pattern)) checkListEndpoints(doc, requireEndpoint);
    if (doc.pattern === "form-route" || hasFields(doc)) {
      for (const key of ["getById", "save", "update"]) requireEndpoint(key, doc.resourceName, key === "getById" && doc.pattern === "form-route");
    }
  }
  return gaps;
}

function checkListEndpoints(doc, requireEndpoint) {
  requireEndpoint("list", doc.resourceName);
  if (doc.pattern === "tree-list") requireEndpoint("tree", doc.treeResource);
  if (doc.pattern === "master-detail") requireEndpoint("bottomList", doc.subTables?.[0]?.resource);
  if (doc.operations?.some(op => op.action === "del")) requireEndpoint("remove", doc.resourceName, true);
}

function queryFieldGap(field, revision) {
  if (field.type === "dateRange" && (!usable(field.startName) || !usable(field.endName) || field.startName === field.endName)) {
    return "需要不同的 startName 和 endName，请按接口核对起止字段。";
  }
  if (field.type !== "select") return "";
  if (!field.options?.length) return "缺少静态选项 options，请提供真实可选值或使用字典。";
  if (!(revision >= 3) && field.options.some(option => typeof option.value !== "string")) {
    return "需要保留非字符串选项值，请确认升级到 wl-jh 生成器 revision 3。";
  }
  return "";
}

function queryGaps(doc) {
  const gaps = [];
  for (const field of doc.query || []) {
    const name = `查询项「${field.label}」`;
    const reason = queryFieldGap(field, doc.generator?.revision);
    if (reason) gaps.push(name + reason);
    const unsupported = ["readonly", "multiple", "required", "constraints"].filter(key => hasContent(field[key]));
    if (field.type === "number" || field.defaultValue !== undefined || unsupported.length) {
      gaps.push(`${name}含当前列表模板未实现的控件或约束，请按项目组件实现并复扫。`);
    }
  }
  return gaps;
}

function generationGaps(doc) {
  const { validateSchema } = require("../../../lib/schema-validation.cjs");
  const schema = require("../../../files/.wl-skills/contracts/wl-scenario-template.schema.json");
  const shape = validateSchema(schema, doc);
  if (!shape.valid) return shape.errors;
  const actions = [...(doc.toolbar || []), ...(doc.operations || [])].filter(Boolean);
  const gaps = actions.filter(item => String(item.handler || "").includes(PLACEHOLDER)).map(
    item => `「${item.label}」还没有实际操作。请根据已核对的接口实现 handler，或从场景中移除此动作。`,
  );
  if (doc.renderTrack !== "codegen") return gaps;
  if (doc.pattern !== "change-history" && !usable(doc.tableCid)) gaps.push("请在场景中固定 tableCid，避免生成后无法逐字复验。");
  gaps.push(...endpointGaps(doc));
  if (!LIST_PATTERNS.has(doc.pattern)) return gaps;
  gaps.push(...queryGaps(doc));
  return gaps.concat(listActionGaps(doc, actions));
}

function listActionGaps(doc, actions) {
  const gaps = [];
  if (doc.generator?.revision !== 4 && doc.subTables?.some(table => table.linkage)) {
    gaps.push("从表 linkage 需要使用 wl-jh 主从表生成器 revision 4。");
  }
  const modalActions = actions.filter(needsModal).map(item => item.label);
  if (doc.pattern === "master-detail") return gaps.concat(masterDetailGaps(doc, modalActions));
  if (modalActions.length && !hasFields(doc)) {
    gaps.push(`「${modalActions.join("、")}」需要表单。请在 formSections 中声明实际字段，或移除这些动作。`);
  }
  return gaps.concat(modalFieldGaps(doc));
}

module.exports = { generationGaps };
