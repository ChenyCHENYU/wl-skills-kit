"use strict";

const PLACEHOLDER = "TODO: wl-api-contract 确认 operation 后实现";
const LIST_PATTERNS = new Set(["list", "tree-list", "master-detail"]);
const CREATE_LABEL_RE = /^(?:新增|新建|添加|创建)/;

function needsModal(item) {
  if (!item) return false;
  return ["openModal", "edit", "view"].includes(item.action) || (!item.action && CREATE_LABEL_RE.test(item.label));
}

function hasContent(value) {
  return Array.isArray(value) ? value.length > 0 : !!value;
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
  if (doc.generator?.revision !== 2) return [];
  const fields = (doc.formSections || []).flatMap(section => section?.fields || []);
  return fields.filter(field => {
    const supportedType = field?.type === undefined || field.type === "input";
    return !supportedType || field.defaultValue !== undefined || ["readonly", "multiple", "constraints"].some(key => hasContent(field[key]));
  }).map(field => `表单字段「${field.label}」包含当前模板未实现的控件或约束。请按项目组件实现并复扫。`);
}

function generationGaps(doc) {
  const actions = [...(doc.toolbar || []), ...(doc.operations || [])].filter(Boolean);
  const gaps = actions.filter(item => String(item.handler || "").includes(PLACEHOLDER)).map(
    item => `「${item.label}」还没有实际操作。请根据已核对的接口实现 handler，或从场景中移除此动作。`,
  );
  if (doc.renderTrack !== "codegen" || !LIST_PATTERNS.has(doc.pattern)) return gaps;
  const modalActions = actions.filter(needsModal).map(item => item.label);
  if (doc.pattern === "master-detail") return gaps.concat(masterDetailGaps(doc, modalActions));
  if (modalActions.length && !(doc.formSections || []).some(section => section?.fields?.length)) {
    gaps.push(`「${modalActions.join("、")}」需要表单。请在 formSections 中声明实际字段，或移除这些动作。`);
  }
  return gaps.concat(modalFieldGaps(doc));
}

module.exports = { generationGaps };
