"use strict";

// 修订 5 只接受可直接绑定到 BaseForm 的标量契约。旧修订照原生成及核验。
const { PACKAGE_NAME, MINIMUM_VERSION, versionCompatibility } = require("../../../lib/form-validation-guidance.js");

function validName(name) {
  return typeof name === "string" && /^[a-zA-Z_$][\w$-]*$/.test(name)
    && !["constructor", "prototype", "__proto__"].includes(name);
}

const fieldsOf = doc => doc.formSections.flatMap(section => section.fields);
const keyNames = doc => doc.pattern === "record-form" ? doc.query.map(item => item.name) : [];
const isIdentity = (doc, field) => ["id", "revision", ...keyNames(doc)].includes(field.name);
const writable = (doc, field) => !field.readonly && !isIdentity(doc, field) && field.contractField !== false;
const hasRules = field => field.required || field.constraints || field.type === "number";

function validateField(field, names, errs) {
  const label = "表单字段「" + field.label + "」";
  if (!validName(field.name) || names.has(field.name)) errs.push(label + "需要唯一的直接字段名，请检查分区和字段名。");
  names.add(field.name);
  if (field.multiple || !["input", "number", "dict"].includes(field.type || "input")) {
    errs.push(label + "需要按项目核对控件和提交结构，当前支持文本、数值和单选字典。");
  }
  if (field.constraints?.step !== undefined) errs.push(label + "的 step 需要确认步长起点与精度，请按项目实现。");
  if (field.defaultValue != null && typeof field.defaultValue === "object") errs.push(label + "需要标量默认值。");
}

function validateKeys(doc, errs) {
  const keys = new Set();
  for (const item of doc.query || []) {
    if (!validName(item.name) || keys.has(item.name) || item.name === "revision") errs.push("录入查询需要唯一的业务键字段名。");
    if (![undefined, "input"].includes(item.type) || item.multiple || item.constraints || item.defaultValue !== undefined) {
      errs.push("查询主键「" + item.label + "」需要按项目实现筛选控件、默认值或校验。");
    }
    keys.add(item.name);
  }
}

function validateRecord(doc, errs) {
  validateKeys(doc, errs);
  const mapping = doc.features?.responseMapping;
  if (!validName(mapping?.main) || !validName(mapping?.details) || mapping.main === mapping.details) {
    errs.push("responseMapping.main 和 details 需要两个不同的直接字段名。");
  }
  validateDetail(doc.subTables || [], errs);
}

function validateDetail(tables, errs) {
  if (tables.length > 1) errs.push("当前录入模板支持一个只读明细表。");
  for (const table of tables) {
    if (["editable", "inlineEdit", "linkage", "toolbar", "operations", "query"].some(key =>
      Array.isArray(table[key]) ? table[key].length : table[key])) {
      errs.push("录入明细包含可编辑行或独立操作，请按接口实现，不能按只读表生成。");
    }
    for (const col of table.columns || []) {
      if (!validName(col.name) || (col.minWidth !== undefined && !Number.isFinite(col.minWidth))) {
        errs.push("明细列请用直接字段名和数值 minWidth。");
      }
    }
  }
}

function validateForm(doc, errs) {
  if (!["form-route", "record-form"].includes(doc.pattern) || doc.renderRevision === 1) {
    errs.push("wl-jh 生成器 revision 5 仅支持 form-route 和 record-form，使用 renderRevision 2。");
    return;
  }
  const { validateSchema } = require("../../../lib/schema-validation.cjs");
  const schema = require("../../../files/.wl-skills/contracts/wl-scenario-template.schema.json");
  const shape = validateSchema(schema, doc);
  if (!shape.valid) return errs.push(...shape.errors);
  if (doc.pattern === "record-form") validateRecord(doc, errs);
  else if (doc.subTables?.length || doc.query?.length) errs.push("独立表单的查询和明细请按项目实现。");
  validateEditorFields(doc, errs);
  validateWriteResult(doc.features?.writeResult, errs);
}

function invalidCodes(codes, seen) {
  return !Array.isArray(codes) || new Set(codes.map(String)).size !== codes.length
    || codes.some(code => !validCode(code) || seen.has(String(code)));
}

function validCode(code) {
  return Number.isSafeInteger(code) || (typeof code === "string" && code.trim() === code && code !== "");
}

// 如果项目区分业务拒绝和版本冲突，只采信已确认的业务码，绝不把网关错误当成拒绝。
function validateWriteResult(value, errs) {
  if (value === undefined) return;
  const supported = ["rejectedCodes", "conflictCodes"];
  if (!value || Array.isArray(value) || typeof value !== "object" || Object.keys(value).some(key => !supported.includes(key))) {
    errs.push("features.writeResult 仅接受 rejectedCodes 和 conflictCodes。");
    return;
  }
  const seen = new Set(["2000"]);
  for (const key of supported) {
    if (!Object.hasOwn(value, key)) continue;
    const codes = value[key];
    if (invalidCodes(codes, seen)) {
      errs.push("features.writeResult." + key + " 需要互斥的业务码数组，不能与成功码重复。");
      continue;
    }
    for (const code of codes) seen.add(String(code));
  }
}

function validateEditorFields(doc, errs) {
  if (["toolbar", "operations", "extensions", "columns"].some(name => doc[name]?.length)) {
    errs.push("表单修订 5 实现保存、重查、取消或重置。自定义动作、列和扩展需单独实现。");
  }
  const sections = doc.formSections || [];
  const names = new Set(sections.map((_, i) => "divider" + (i + 1)));
  for (const section of sections) {
    if (!/^[\w-]+$/.test(section.name)) errs.push("分区标识支持字母、数字、下划线和短横线。");
    for (const field of section.fields) validateField(field, names, errs);
  }
}

function validationGap(source) {
  const metadata = JSON.parse(source);
  const spec = metadata.dependencies?.[PACKAGE_NAME] || metadata.devDependencies?.[PACKAGE_NAME];
  return spec && versionCompatibility(spec, "") === true
    ? null : "请核实项目已声明兼容的 " + PACKAGE_NAME + " " + MINIMUM_VERSION + "+ 后再生成表单。";
}

function formRequirements(doc) {
  const requirements = [{ label: "分区标题组件 c_spliterTitle", candidates: ["src/components/local/c_spliterTitle/index.vue"] }];
  const fields = fieldsOf(doc);
  if (fields.some(item => writable(doc, item) && hasRules(item))) {
    requirements.push({ label: PACKAGE_NAME, candidates: ["package.json"], inspect: validationGap });
  }
  if (fields.length >= 10 && fields.some(field => field.required) && fields.some(field => !field.required)) {
    requirements.push({ label: "仅必填切换 useFormRequiredOnly", candidates: ["src/hooks/useFormRequiredOnly.ts"] });
  }
  return requirements;
}

module.exports = { validateForm, formRequirements, fieldsOf, keyNames, writable, hasRules };
