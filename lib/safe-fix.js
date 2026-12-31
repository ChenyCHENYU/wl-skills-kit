"use strict";

// Rules are mechanical. Semantic review belongs to the profile's normal validator.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { atomicWriteFile } = require("./atomic-write.cjs");
const { createPlanHash } = require("./plan-hash");
const { staticModalBindings } = require("./form-field-analysis");
const { resolveProjectPath } = require("./project-path");
const { assertTargetProject, assertProjectOwnership, isNestedProject } = require("./project/target-scope.cjs");
const { loadParsers, staticTemplateNodes, templateProps } = require("./adapters/vue-source.cjs");

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "demo", ".wl-skills", "coverage", "target"]);

function walk(dir, root, out = []) {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) return out;
  if (stat.isFile() && /\.(vue|ts|scss)$/.test(dir)) out.push(dir);
  if (!stat.isDirectory() || isNestedProject(root, dir)) return out;
  return walkDirectory(dir, root, out);
}

function walkDirectory(dir, root, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), root, out);
    if (entry.isFile() && /\.(vue|ts|scss)$/.test(entry.name)) out.push(path.join(dir, entry.name));
  }
  return out;
}

function needsToggle(props, options) {
  if (props.some(p => ["show-required-toggle", "showRequiredToggle"].includes(p.key))) return false;
  if (options.enableFormToggle === true) return true;
  const spread = props.filter(p => p.name === "bind" && !p.key);
  return spread.length === 1 && options.formToggleBindings?.includes(spread[0].text);
}

function attribute(element, options) {
  const props = templateProps(element);
  if (element.tag === "BaseTable" && !props.some(p => ["render-type", "renderType"].includes(p.key) || (p.name === "bind" && !p.key))) {
    return [' render-type="agGrid"', 'F1: BaseTable 补 render-type="agGrid"'];
  }
  if (element.props.some(p => p.name === "bind" && p.arg && !p.arg.isStatic)) return null;
  if (["c_formModal", "CFormModal", "c-form-modal"].includes(element.tag) && needsToggle(props, options)) {
    return [" show-required-toggle", "F6: c_formModal 补 show-required-toggle"];
  }
}

// Only a single, simple selector can safely be wrapped without changing
// descendant scoping. Skip comments, strings, complex selectors and scripts.
function deepSelector(source, changes) {
  if (!/::v-deep|\/deep\//u.test(source)) return source;
  const pattern = /\/\*[\s\S]*?(?:\*\/|(?![\s\S]))|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|^([ \t]*(?:[.#][\w-]+[ \t]+)?)(?:::v-deep|\/deep\/)[ \t]+([.#][\w-]+)(?=[ \t]*\{)/gmu;
  const fixed = source.replace(pattern, (match, before, selector) => selector ? before + ":deep(" + selector + ")" : match);
  if (source !== fixed) changes.push("F2: 深度选择器改为 :deep()");
  return fixed;
}

function fixVue(content, changes, options) {
  const compiler = options.sfc === undefined ? loadParsers(options.root || process.cwd())?.sfc : options.sfc;
  if (!compiler) return content;
  const { descriptor, errors } = compiler.parse(content);
  if (errors.length) return content;
  const edits = [];
  styleEdits(descriptor, edits, changes);
  attributeEdits(descriptor, edits, changes, options);
  let result = content;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) result = result.slice(0, start) + text + result.slice(end);
  return result;
}

function styleEdits(descriptor, edits, changes) {
  for (const style of descriptor.styles) {
    if (!style.scoped || style.src || ![undefined, "scss", "css"].includes(style.lang)) continue;
    const text = deepSelector(style.content, changes);
    if (style.content !== text) edits.push([style.loc.start.offset, style.loc.end.offset, text]);
  }
}

function attributeEdits(descriptor, edits, changes, options) {
  if (options.platformFixes !== false) {
    for (const node of staticTemplateNodes(descriptor.template?.ast)) {
      const insert = attribute(node, options);
      if (!insert) continue;
      const offset = node.loc.start.offset + node.tag.length + 1;
      edits.push([offset, offset, insert[0]]);
      changes.push(insert[1]);
    }
  }
}

function fixContent(content, ext, options = {}) {
  const changes = [];
  let fixed = content;
  if (ext === ".vue") fixed = fixVue(content, changes, options);
  if (ext === ".scss") fixed = deepSelector(content, changes);
  // Preserve significant spaces in template literals, continued strings and preformatted text.
  if (!/\x60|\\[ \t]*\r?\n|<(?:pre|textarea)\b/i.test(fixed)) {
    const trimmed = fixed.replace(/[ \t]+$/gm, "");
    if (trimmed !== fixed) changes.push("F4: 清除行尾空白");
    fixed = trimmed;
  }
  if (fixed && !fixed.endsWith("\n")) {
    changes.push("F5: 补文件末尾换行");
    fixed += fixed.includes("\r\n") ? "\r\n" : "\n";
  }
  return { content: fixed, changes };
}

function fileFixOptions(abs, content, options) {
  if (options.platformFixes === false || !abs.endsWith(".vue") || options.enableFormToggle === false) return options;
  if (!/<(?:c_formModal|CFormModal|c-form-modal)\b/.test(content)) return options;
  const dataFile = path.join(path.dirname(abs), "data.ts");
  if (!fs.lstatSync(dataFile, { throwIfNoEntry: false })?.isFile()) return options;
  const data = fs.readFileSync(dataFile, "utf8");
  return { ...options, formToggleBindings: staticModalBindings(data, options.babel) };
}

function proposal(abs, options) {
  const original = fs.readFileSync(abs, "utf8");
  if (original.includes("\u0000") || original.includes("\uFFFD")) return null;
  const result = fixContent(original, path.extname(abs), fileFixOptions(abs, original, options));
  if (!result.changes.length) return null;
  return { ...result, abs, original, rel: path.relative(options.root, abs).split(path.sep).join("/") };
}

const digest = value => createHash("sha256").update(value).digest("hex");

function verifySource(item, root, expected) {
  const file = assertProjectOwnership(root, item.abs);
  if (!fs.lstatSync(file).isFile() || fs.readFileSync(file, "utf8") !== expected) throw new Error(item.rel + " 已变化，请重新预览");
}

function restore(item, root) {
  try {
    verifySource(item, root, item.content);
    atomicWriteFile(item.abs, item.original);
    return true;
  } catch { return false; }
}

function apply(pending, options) {
  const written = [];
  try {
    for (const item of pending) {
      verifySource(item, options.root, item.original);
      atomicWriteFile(item.abs, item.content);
      written.push(item);
    }
    for (const item of written) {
      verifySource(item, options.root, item.content);
      if (proposal(item.abs, options)) throw new Error(item.rel + " 二次检查仍有机械偏差");
    }
  } catch (error) {
    const conflicts = written.reverse().filter(item => !restore(item, options.root)).map(item => item.rel);
    const message = conflicts.length ? "以下文件未回滚，请核对 " + conflicts.join("、") : "本次写入已撤销";
    throw new Error(error.message + "。" + message, { cause: error });
  }
}

function runSafeFix(targetDir, scanRel, options = {}) {
  const scanDir = resolveProjectPath(targetDir, scanRel || "src/views", { allowRoot: true });
  assertTargetProject(targetDir, scanDir);
  if (!fs.existsSync(scanDir)) throw new Error("未找到修复目标 " + scanRel);
  const files = walk(scanDir, targetDir).sort();
  const parsers = loadParsers(targetDir);
  const context = { ...options, root: targetDir, sfc: parsers?.sfc ?? null, babel: parsers?.babel };
  const pending = files.map(abs => proposal(abs, context)).filter(Boolean);
  const planHash = createPlanHash("safe-fix", {
    root: fs.realpathSync(targetDir), target: path.relative(targetDir, scanDir), profile: options.profile,
    edits: pending.map(({ rel, original, content }) => [rel, digest(original), digest(content)]),
  });
  if (options.expectedPlanHash && options.expectedPlanHash !== planHash) throw new Error("修复计划已变化，请重新预览");
  if (!options.dryRun) apply(pending, context);
  return { files: pending.map(({ rel, changes }) => ({ rel, changes })), planHash,
    fixedCount: pending.reduce((total, item) => total + item.changes.length, 0), fileCount: files.length };
}

module.exports = { runSafeFix, fixContent };
