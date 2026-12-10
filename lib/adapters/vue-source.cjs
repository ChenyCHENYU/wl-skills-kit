"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { isWithin, resolveProjectPath } = require("../project-path");
const { isNestedProject } = require("../project/target-scope.cjs");

function tryLoad(loader, name) {
  try { return loader(name); } catch { return null; }
}

function loadParsers(root) {
  const projectRequire = createRequire(path.join(root, "package.json"));
  const sfc = tryLoad(require, "@vue/compiler-sfc") || tryLoad(projectRequire, "@vue/compiler-sfc");
  const babel = tryLoad(require, "@babel/parser") || tryLoad(projectRequire, "@babel/parser");
  return typeof sfc?.parse === "function" && typeof babel?.parse === "function" ? { sfc, babel } : null;
}

function parseProgram(babel, src, lang) {
  const plugins = ["importAttributes", "decorators-legacy"];
  if (lang === "ts" || lang === "tsx" || lang === "mts" || lang === "cts") plugins.push("typescript");
  if (lang === "jsx" || lang === "tsx") plugins.push("jsx");
  return babel.parse(src, { sourceType: "unambiguous", plugins }).program;
}

function sourceError(error, offset = 0) {
  const line = error.loc?.start?.line || error.loc?.line || 1;
  return { line: line + offset, text: error.message || String(error) };
}

function parseScript(programs, scriptStartLines, errors, block, parsers) {
  if (!block?.content || block.src) return;
  try {
    const program = parseProgram(parsers.babel, block.content, block.lang || "js");
    programs.push(program);
    scriptStartLines.push(block.loc.start.line);
  } catch (error) {
    errors.push(sourceError(error, block.loc.start.line - 1));
  }
}

function readVue(parsers, file, source) {
  const parsed = parsers.sfc.parse(source, { filename: file });
  const { descriptor } = parsed;
  const errors = parsed.errors.map((error) => sourceError(error));
  const programs = [];
  const scriptStartLines = [];
  parseScript(programs, scriptStartLines, errors, descriptor.script, parsers);
  parseScript(programs, scriptStartLines, errors, descriptor.scriptSetup, parsers);
  return {
    programs,
    scriptStartLines,
    templateAst: descriptor.template?.ast,
    external: [descriptor.template, descriptor.script, descriptor.scriptSetup].some((block) => block?.src),
    errors,
  };
}

function readScript(parsers, file, source) {
  try {
    return { programs: [parseProgram(parsers.babel, source, path.extname(file).slice(1))], errors: [] };
  } catch (error) {
    return { programs: [], errors: [sourceError(error)] };
  }
}

function sourceReader(root, parsers) {
  const entries = new Map();
  return (file) => {
    const absolute = resolveProjectPath(root, file);
    if (entries.has(absolute)) return entries.get(absolute);
    const source = fs.readFileSync(absolute, "utf8");
    const snapshot = absolute.endsWith(".vue") ? readVue(parsers, absolute, source) : readScript(parsers, absolute, source);
    const entry = { ...snapshot, source, file: absolute, relative: path.relative(root, absolute).split(path.sep).join("/") };
    entries.set(absolute, entry);
    return entry;
  };
}

function staticProgramSources(entry) {
  return entry.programs.flatMap((program) => program.body);
}

function importBinding(entry, name) {
  for (const statement of staticProgramSources(entry)) {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
    const specifier = statement.specifiers.find((item) => item.local.name === name && item.importKind !== "type");
    if (specifier) return { source: statement.source.value, imported: specifier.imported?.name || specifier.imported?.value || "default" };
  }
  return null;
}

function declarations(entry) {
  return staticProgramSources(entry).flatMap((statement) => {
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    return declaration?.type === "VariableDeclaration" && declaration.kind === "const" ? declaration.declarations : [];
  });
}

function moduleInCurrentProject(root, file) {
  if (!isWithin(root, file)) return false;
  for (let current = path.dirname(file); current !== root; current = path.dirname(current)) {
    if (isNestedProject(root, current)) return false;
  }
  return true;
}

function isProjectSource(root, file) {
  if (!/\.[cm]?[jt]sx?$/u.test(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  return moduleInCurrentProject(root, file) && moduleInCurrentProject(fs.realpathSync(root), fs.realpathSync(file));
}

function projectModule(root, file, specifier) {
  if (!/^(?:@\/|\.)/.test(specifier)) return null;
  const base = specifier.startsWith("@/") ? path.join(root, "src", specifier.slice(2)) : path.resolve(path.dirname(file), specifier);
  for (const candidate of [base, ...[".ts", ".js", ".tsx", ".mts"].map((ext) => base + ext), path.join(base, "index.ts")]) {
    try {
      const resolved = resolveProjectPath(root, candidate);
      if (isProjectSource(root, resolved)) return resolved;
    } catch (error) {
      if (error.code === "EACCES" || error.code === "EPERM") throw error;
    }
  }
  return null;
}

function unwrapExpression(node) {
  while (node && ["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "ParenthesizedExpression"].includes(node.type)) node = node.expression;
  return node;
}

function objectValues(node) {
  if (node?.type === "ObjectExpression") return node.properties;
  return [];
}

function propertyName(node) {
  if (!node || node.computed) return undefined;
  return node.key?.name || node.key?.value;
}

function staticTemplateNodes(node) {
  const pending = node ? [node] : [];
  const elements = [];
  while (pending.length) {
    const current = pending.pop();
    if (current.type === 1) elements.push(current);
    if (Array.isArray(current.children)) pending.push(...current.children.slice().reverse());
  }
  return elements;
}

function templateProps(element) {
  return element.props.map((item) => ({
    name: item.name,
    key: item.type === 6 ? item.name : item.arg?.isStatic === true ? item.arg.content : undefined,
    text: item.type === 6 ? item.value?.content : item.exp?.content,
    isAttribute: item.type === 6,
  }));
}

module.exports = {
  loadParsers, sourceReader, parseProgram, projectModule, declarations, importBinding,
  staticProgramSources, unwrapExpression, objectValues, propertyName, staticTemplateNodes, templateProps,
};
