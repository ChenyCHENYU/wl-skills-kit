"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { assertProjectOwnership } = require("../../lib/project/target-scope.cjs");
const { declarations, importBinding, staticTemplateNodes, templateProps } = require("../../lib/adapters/vue-source.cjs");

const AGENTS = "AGENTS.md";
const AUTO_IMPORTS = "src/types/auto-imports.d.ts";
const RULES = {
  header: "ROBOT-FILE-HEADER",
  autoImport: "ROBOT-AUTO-IMPORT",
  buttonIcon: "ROBOT-BUSINESS-BUTTON-ICON",
  accessibleName: "ROBOT-BUSINESS-BUTTON-NAME",
  decorativeIcon: "ROBOT-BUSINESS-BUTTON-DECORATION",
};
const CHECKS = { header: "robot-file-headers", autoImport: "robot-auto-imports", button: "robot-business-buttons" };
const FIELDS = ["Author", "Date", "LastEditors", "LastEditTime", "FilePath", "Description"];
const PROJECT_WIDE_SCOPES = new Set([".", "src", "src/views"]);
const ACTION_LABELS = new Set([
  "查询", "搜索", "重置", "重试", "刷新", "提交", "确定", "确认", "取消", "关闭",
  "保存", "新建", "添加", "新增", "编辑", "删除", "批量删除", "导入", "导出",
]);
const CONFIRMATION = /^(?:确认|确定)(?:修改|保存|提交|删除|撤销|关闭|导入|导出|授权|启用|停用|发布)$/u;
const SUBMIT_HANDLER = /^(?:submit|handleSubmit|onSubmit)(?:\(\s*\))?$/u;

function isDeliveryFile(file) {
  return /^src\/.+\.(?:vue|[cm]?[jt]sx?|scss)$/u.test(file) && !file.endsWith(".d.ts");
}

function localEvidence(root, relative) {
  try {
    const target = assertProjectOwnership(root, relative);
    return fs.lstatSync(target, { throwIfNoEntry: false })?.isFile() ? target : null;
  } catch (error) {
    if (error.code === "EACCES" || error.code === "EPERM") throw error;
    return null;
  }
}

function issue(check, rule, file, text, line = 1) {
  return { check, level: "error", rule, dir: file, text, line };
}

function validTimestamp(value) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u.test(value)) return false;
  const utc = `${value.replace(" ", "T")}.000Z`;
  const instant = new Date(utc);
  return Number.isFinite(instant.getTime()) && instant.toISOString() === utc;
}

function validHeaderPath(value, file) {
  const parts = value.replace(/^[/\\]/u, "").split(/[/\\]/u);
  return parts.join("/") === file || parts[0].length > 0 && ![".", ".."].includes(parts[0])
    && parts.slice(1).join("/") === file;
}

function headerProblems(source, file) {
  const format = file.endsWith(".vue") ? /^<!--[\s\S]*?-->/u : /^\/\*[\s\S]*?\*\//u;
  const header = source.trimStart().match(format)?.[0];
  if (!header) return ["文件起始位置缺少头注释"];
  const matches = [...header.matchAll(/^\s*\*?\s*@([A-Za-z]+):[ \t]*(\S[^\r\n]*)/gmu)];
  const fields = new Map(matches.map(([, key, value]) => [key, value.trim()]));
  const problems = FIELDS.filter(field => !fields.get(field)).map(field => `缺少 @${field}`);
  for (const field of ["Date", "LastEditTime"].filter(field => fields.has(field))) {
    if (!validTimestamp(fields.get(field))) problems.push(`@${field} 必须是有效的 YYYY-MM-DD HH:mm:ss`);
  }
  if (fields.has("FilePath") && !validHeaderPath(fields.get("FilePath"), file)) problems.push("@FilePath 与当前文件不一致");
  if (!/^\s*\*?\s*Copyright\b.+$/imu.test(header)) problems.push("缺少 Copyright");
  return problems;
}

function moduleId(file, specifier) {
  if (specifier.startsWith("@/")) return path.posix.join("src", specifier.slice(2)).replace(/\.[cm]?[jt]sx?$/u, "");
  if (specifier.startsWith(".")) return path.posix.join(path.posix.dirname(file), specifier).replace(/\.[cm]?[jt]sx?$/u, "");
  return specifier;
}

function declaredAutoImports(source) {
  const globals = /^[ \t]*declare global\s*\{([\s\S]*?)^[ \t]*\}/mu.exec(source)?.[1];
  if (!globals) return new Map();
  const fields = /^\s*const\s+(\w+):\s*typeof import\(['"]([^'"]+)['"]\)(?:\.(\w+)|\[['"](\w+)['"]\])\s*;?$/gmu;
  return new Map([...globals.matchAll(fields)].map(([, name, specifier, dot, index]) => [name, { source: moduleId(AUTO_IMPORTS, specifier), imported: dot || index }]));
}

function collisions(statement, declared, file) {
  if (statement.type !== "ImportDeclaration" || statement.importKind === "type") return [];
  return statement.specifiers.filter(specifier => {
    if (specifier.type !== "ImportSpecifier" || specifier.importKind === "type") return false;
    const actual = declared.get(specifier.local.name);
    return actual?.source === moduleId(file, statement.source.value) && actual.imported === (specifier.imported.name || specifier.imported.value);
  });
}

function autoImportIssues(entry, declared) {
  return entry.programs.flatMap((program, index) => program.body.flatMap(statement => (
    collisions(statement, declared, entry.relative).map(specifier => issue(CHECKS.autoImport, RULES.autoImport, entry.relative,
      `${specifier.local.name} 已在项目自动导入声明中从 ${statement.source.value} 注册，请使用自动导入。`,
      (entry.scriptStartLines?.[index] || 1) + specifier.loc.start.line - 1))
  )));
}

function isNativeButton(element, entry) {
  if (element.tag !== "NButton" && element.tag !== "n-button") return false;
  const binding = importBinding(entry, "NButton");
  if (binding) return binding.imported === "NButton" && /^naive-ui(?:\/|$)/u.test(binding.source);
  return !declarations(entry).some(({ id }) => id?.name === "NButton");
}

function hasSlot(element, key) {
  return element.tag === "template" && templateProps(element).some(prop => prop.name === "slot" && prop.key === key);
}

function iconComponent(node) {
  return node.type === 1 && ["C_Icon", "c-icon", "NIcon", "n-icon"].includes(node.tag);
}

function buttonBody(children) {
  const text = [];
  let dynamic = false;
  for (const node of children) {
    if (node.type === 2) text.push(node.content);
    else if (node.type === 1 && ["span", "strong", "b", "small"].includes(node.tag)) {
      const nested = buttonBody(node.children);
      text.push(nested.text);
      dynamic ||= nested.dynamic;
    } else if (node.type !== 3 && !iconComponent(node) && !(node.type === 1 && hasSlot(node, "icon"))) {
      dynamic = true;
    }
  }
  return { text: text.join("").trim().replace(/\s+/gu, ""), dynamic };
}

function runtimeButtonProps(element) {
  return templateProps(element).some(prop => prop.name === "bind" && !prop.isAttribute && !prop.key)
    || element.children.some(child => child.type === 1 && child.tag === "template"
      && templateProps(child).some(prop => prop.name === "slot" && !prop.key));
}

function nameAttribute(prop) {
  if (!prop?.text?.trim()) return "missing";
  if (prop.isAttribute) return "present";
  const literal = /^(['"])([\s\S]*)\1$/u.exec(prop.text.trim());
  return literal ? (literal[2].trim() ? "present" : "missing") : "runtime";
}

function buttonFacts(element) {
  const iconSlots = element.children.filter(child => child.type === 1 && hasSlot(child, "icon"));
  const props = templateProps(element);
  const renderIcon = props.some(prop => prop.name === "bind" && ["render-icon", "renderIcon"].includes(prop.key) && prop.text?.trim());
  const defaultContent = buttonBody(element.children);
  const explicitName = nameAttribute(props.find(prop => prop.key === "aria-label"));
  const icon = renderIcon || iconSlots.some(slot => slot.children.some(node => node.type !== 3 && (node.type !== 2 || node.content.trim())));
  return { iconSlots, icon, defaultContent, explicitName, runtimeProps: runtimeButtonProps(element),
    directIcon: element.children.some(iconComponent), submit: props.some(isSubmitAction) };
}

function isSubmitAction(prop) {
  return prop.isAttribute && prop.key === "attr-type" && prop.text === "submit"
    || prop.name === "on" && prop.key === "click" && SUBMIT_HANDLER.test(prop.text?.trim() || "");
}

function knownAction(facts) {
  const { text, dynamic } = facts.defaultContent;
  if (facts.submit && (text || dynamic)) return "labelled";
  if (dynamic) return null;
  if (ACTION_LABELS.has(text) || CONFIRMATION.test(text)) return "labelled";
  if (!text && (facts.icon || facts.directIcon)) return "icon-only";
  return null;
}

function checkDecoration(icon, report) {
  const props = templateProps(icon);
  const hidden = props.find(prop => prop.key === "aria-hidden");
  if (hidden?.text?.trim() === "true") return 0;
  if (hidden?.name === "bind" || props.some(prop => prop.name === "bind" && !prop.key)) return 1;
  report(RULES.decorativeIcon, '按钮图标为装饰内容，请添加 aria-hidden="true"。', icon);
  return 0;
}

function checkButton({ element, file, issues }) {
  const facts = buttonFacts(element);
  const action = knownAction(facts);
  if (!action) return Number(facts.defaultContent.dynamic);
  const report = (rule, message, node = element) => issues.push(issue(CHECKS.button, rule, file, message, node.loc.start.line));
  if (!facts.icon && !facts.runtimeProps) report(RULES.buttonIcon, "业务操作 NButton 请通过 #icon 或 renderIcon 提供语义图标。");
  const iconOnly = action === "icon-only";
  if (!facts.runtimeProps && iconOnly && facts.explicitName === "missing") {
    report(RULES.accessibleName, "仅图标 NButton 缺少非空 aria-label，请提供明确的操作名称。");
  }
  const icons = facts.iconSlots.flatMap(slot => slot.children.filter(iconComponent));
  const dynamicIcons = icons.map(icon => checkDecoration(icon, report)).reduce((sum, count) => sum + count, 0);
  return Number(facts.defaultContent.dynamic || facts.runtimeProps || iconOnly && facts.explicitName === "runtime") + dynamicIcons;
}

function checkResult(id, issues, reason, evidencePaths, unverifiedReason) {
  const failure = issues.find(item => item.check === id);
  return { id, status: failure ? "failed" : unverifiedReason ? "unverified" : "passed",
    reason: failure?.text || unverifiedReason || reason, evidencePaths };
}

function isScript(file) {
  return !file.endsWith(".scss");
}

function readHeader(file, { root, read, issues }) {
  const target = assertProjectOwnership(root, file);
  const entry = isScript(file) ? read?.(target) : null;
  const problems = headerProblems(entry?.source ?? fs.readFileSync(target, "utf8"), file);
  if (problems.length) issues.push(issue(CHECKS.header, RULES.header, file, problems.join("，")));
  return { file, entry };
}

function availableEntry(entry) {
  return entry && !entry.external && !entry.errors.length;
}

function checkScriptSyntax(scripts, issues) {
  for (const { entry, file } of scripts.filter(({ file }) => !file.endsWith(".vue"))) {
    for (const error of entry?.errors || []) issues.push(issue(CHECKS.autoImport, "AST_PARSE", file, error.text, error.line));
  }
}

function inspectAutoImports(scripts, declaredFrom, issues) {
  if (!scripts.length) return null;
  const declared = declaredFrom ? declaredAutoImports(fs.readFileSync(declaredFrom, "utf8")) : new Map();
  const checked = scripts.filter(({ entry }) => availableEntry(entry));
  checkScriptSyntax(scripts, issues);
  if (declared.size) for (const { entry } of checked) issues.push(...autoImportIssues(entry, declared));
  const unchecked = scripts.length - checked.length;
  const evidence = [...(declaredFrom ? [AUTO_IMPORTS] : []), ...scripts.map(({ file }) => file)];
  const missing = !declared.size ? `缺少可解析的 ${AUTO_IMPORTS} 项目自动导入声明。` : "";
  const pending = missing || (unchecked ? `${unchecked} 个选定脚本的语法或外部脚本待核验。` : "");
  return checkResult(CHECKS.autoImport, issues, `已对照项目实际声明核对 ${checked.length} 个选定脚本。`, evidence, pending);
}

function policyPending(reason) {
  return { issues: [], checkedFiles: [], checks: [{ id: "robot-delivery-policy", status: "unverified", reason }] };
}

function runtimeButtonsInView({ entry, file }, issues) {
  const buttons = staticTemplateNodes(entry.templateAst).filter(node => isNativeButton(node, entry));
  return buttons.map(element => checkButton({ element, file, issues })).reduce((sum, count) => sum + count, 0);
}

function inspectBusinessButtons(views, issues) {
  if (!views.length) return null;
  const checked = views.filter(({ entry }) => availableEntry(entry) && entry.templateAst);
  const pending = [];
  const unchecked = views.length - checked.length;
  const dynamic = checked.map(view => runtimeButtonsInView(view, issues)).reduce((sum, count) => sum + count, 0);
  if (unchecked) pending.push(`${unchecked} 个组件的模板待核验。`);
  if (dynamic) pending.push(`${dynamic} 处按钮绑定需要在实际页面验证。`);
  return checkResult(CHECKS.button, issues, `已核对 ${checked.length} 个选定组件内可静态定位的直接 NButton 业务操作。`,
    views.map(({ file }) => file), pending.join(" "));
}

function inspectDeliveryPolicy({ root, scanPath, staged, candidates, read }) {
  const files = candidates.filter(file => isDeliveryFile(file) && (!staged || staged.has(file)));
  if (!files.length) return null;
  const agents = localEvidence(root, AGENTS);
  const scope = path.relative(root, path.resolve(root, scanPath)).split(path.sep).join("/") || ".";
  if (!staged && PROJECT_WIDE_SCOPES.has(scope)) {
    return agents ? policyPending("当前为项目范围扫描。文件头、自动导入和按钮交付约定请使用目标文件、页面目录或暂存改动范围验证。") : null;
  }
  if (!agents) return policyPending("缺少当前项目内的 AGENTS.md，RobotAdmin 交付约定未核验。");
  const issues = [];
  const sources = files.map(file => readHeader(file, { root, read, issues }));
  const scripts = sources.filter(({ file }) => isScript(file));
  const views = scripts.filter(({ file }) => file.endsWith(".vue"));
  scanNonVueImports(scripts, issues);
  const declaredFrom = scripts.length && localEvidence(root, AUTO_IMPORTS);
  const checks = [checkResult(CHECKS.header, issues, `已核对 ${files.length} 个选定源码文件头。`, [AGENTS, ...files]),
    inspectAutoImports(scripts, declaredFrom, issues), inspectBusinessButtons(views, issues)].filter(Boolean);
  return { issues, checkedFiles: [AGENTS, ...(declaredFrom ? [AUTO_IMPORTS] : []), ...files], checks };
}

function scanNonVueImports(scripts, issues) {
  const { profileImportFindings } = require("../../lib/project/profile-boundary.cjs");
  for (const { file, entry } of scripts.filter(source => !source.file.endsWith(".vue") && source.entry)) {
    for (const issue of profileImportFindings("robot-admin", entry.programs.map(program => ({ program })))) {
      issues.push({ ...issue, level: "error", dir: file, check: "ast" });
    }
  }
}

module.exports = { inspectDeliveryPolicy, isDeliveryFile, PROJECT_WIDE_SCOPES, RULES };
