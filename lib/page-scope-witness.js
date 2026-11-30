"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseScriptAst, parseVueScript } = require("./ast-rules");
const { parse } = require("jsonc-parser");
const { analyzeTask } = require("./task-intent.cjs");

function property(node, key) {
  return node?.properties?.find(item => !item.computed && (item.key?.name || item.key?.value) === key)?.value;
}

function pageNames(ast) {
  const declarations = (ast?.program?.body || []).flatMap(node => node.declaration?.declarations || []);
  let value = declarations.find(node => node.id?.name === "pageDefinition")?.init;
  while (["TSAsExpression", "TSSatisfiesExpression", "CallExpression"].includes(value?.type)) value = value.expression || value.arguments[0];
  return [property(value, "name")?.value, property(value, "code")?.value];
}

function localFile(file, specifier, hashes, aliases) {
  if (typeof specifier !== "string") return null;
  const relative = specifier.startsWith(".") ? path.posix.join(path.posix.dirname(file), specifier) : aliases(specifier);
  if (!relative) return null;
  const candidates = [relative, ...[".ts", ".js", ".vue", "/index.ts", "/index.js", "/index.vue"].map(suffix => relative + suffix)];
  return candidates.find(item => Object.hasOwn(hashes, item));
}

function projectAliases(root) {
  let options;
  try { options = parse(fs.readFileSync(path.join(root, "tsconfig.json"), "utf8"))?.compilerOptions; }
  catch { return () => null; }
  const pairs = Object.entries(options?.paths || {}).filter(([alias, targets]) =>
    /^[\w@-]+\/\*$/.test(alias) && Array.isArray(targets) && targets.length === 1 && typeof targets[0] === "string" && targets[0].endsWith("/*"));
  const base = typeof options?.baseUrl === "string" ? options.baseUrl : ".";
  return value => {
    const match = pairs.find(([alias]) => value.startsWith(alias.slice(0, -1)));
    return match ? path.posix.join(base, match[1][0].slice(0, -1), value.slice(match[0].length - 1)) : null;
  };
}

function astFor(root, file) {
  const full = path.join(root, file);
  const source = file.endsWith(".vue") ? parseVueScript(full)?.content : fs.readFileSync(full, "utf8");
  return source ? parseScriptAst(source) : null;
}

function directImports(ast) {
  return (ast?.program?.body || []).filter(node => /^ImportDeclaration$|^Export(All|Named)Declaration$/.test(node.type))
    .filter(node => node.importKind !== "type" && node.exportKind !== "type").map(node => node.source?.value);
}

function addNames(output, page, names) {
  for (const name of names) {
    if (typeof name !== "string" || name.length < 3) continue;
    const alias = name.replace(/(?:业务)?实绩(?:管理|查询|录入|维护)?$|(?:管理|查询|录入|维护)(?:页面)?$|页面$/u, "");
    for (const candidate of new Set([name, ...(alias.length >= 3 ? [alias] : [])])) {
      if (!output.names.has(candidate)) output.names.set(candidate, new Set());
      output.names.get(candidate).add(page);
    }
  }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { node.forEach(item => walk(item, visit)); return; }
  if (typeof node.type !== "string") return;
  visit(node);
  for (const value of Object.values(node)) walk(value, visit);
}

function literalImport(component) {
  if (component?.type === "ImportExpression") return component.source?.value;
  if (component?.callee?.type === "Import") return component.arguments[0]?.value;
  return null;
}

function routeObjectNames(node, state) {
  const importPath = literalImport(property(node, "component")?.body);
  const name = property(node, "name")?.value;
  const key = importPath ? state.resolve(state.file, importPath) : name;
  const target = state.pagePaths.get(key);
  if (!target) return;
  const meta = property(node, "meta");
  addNames(state.output, target, [property(node, "label")?.value, property(meta, "title")?.value, name]);
}

function tupleNames(node, state) {
  if (node.type !== "ObjectProperty" || node.computed || node.value?.type !== "ArrayExpression") return;
  const group = node.key.name || node.key.value;
  for (const item of node.value.elements) {
    addTupleName(item, group, state);
  }
}

function addTupleName(item, group, state) {
  if (item?.type !== "ArrayExpression") return;
  const [entry, label] = item.elements;
  if (typeof entry?.value !== "string" || typeof label?.value !== "string") return;
  const page = state.lookup.get(`${group}/${entry.value}`);
  if (page) addNames(state.output, page, [label.value]);
}

function registrationNames(ast, state) {
  walk(ast, node => {
    if (node.type === "ObjectExpression") routeObjectNames(node, state);
    // A registry's group key and literal [page, label] must identify a unique candidate.
    tupleNames(node, state);
  });
}

function pagePaths(pages) {
  const pageNamesByPath = new Map();
  for (const page of pages) {
    pageNamesByPath.set(page, page);
    pageNamesByPath.set(page + "/index.vue", page);
    const relative = page.replace(/^(?:src\/)?(?:views|pages)\//, "") + "/index.vue";
    pageNamesByPath.set(relative, pageNamesByPath.has(relative) ? null : page);
  }
  return pageNamesByPath;
}

function uniqueSuffixes(pages) {
  const lookup = new Map();
  for (const page of pages) {
    const suffix = page.split("/").slice(-2).join("/");
    lookup.set(suffix, lookup.has(suffix) ? null : page);
  }
  return lookup;
}

function addPageSources(root, page, hashes, resolve, output) {
  for (const file of [page + "/index.vue", page + "/data.ts"]) {
    if (!Object.hasOwn(hashes, file)) continue;
    const ast = astFor(root, file);
    addNames(output, page, pageNames(ast));
    for (const imported of directImports(ast)) {
      const source = resolve(file, imported);
      if (!source || source.startsWith(page + "/")) continue;
      if (!output.sources.has(source)) output.sources.set(source, new Set());
      output.sources.get(source).add(page);
    }
  }
}

function collectPageWitnesses(root, pages, hashes) {
  const aliases = projectAliases(root);
  const resolve = (file, value) => localFile(file, value, hashes, aliases);
  const output = { names: new Map(), sources: new Map() };
  for (const page of pages) addPageSources(root, page, hashes, resolve, output);
  const state = { lookup: uniqueSuffixes(pages), output, resolve, pagePaths: pagePaths(pages) };
  for (const file of Object.keys(hashes).filter(name => /(?:^|\/)pages\.(?:[cm]?[jt]s)$|^(?:src\/)?(?:router|routes)\/.*\.[cm]?[jt]s$/.test(name))) {
    registrationNames(astFor(root, file), { ...state, file });
  }
  return output;
}

function mentioned(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return /[\p{Script=Han}]/u.test(name) ? text.includes(name) : new RegExp(`(?:^|[^a-z0-9_./-])${escaped}(?=$|/index\\.vue(?:$|[^a-z0-9_./-])|[^a-z0-9_./-])`, "i").test(text);
}

function scopeWitnesses(root, pages, hashes, input) {
  const { activeText } = analyzeTask(input.task);
  const known = collectPageWitnesses(root, pages, hashes);
  const targets = new Set((input.targets || []).map(file => path.relative(root, path.resolve(root, file)).split(path.sep).join("/")));
  const named = [];
  for (const page of pages) if (targets.has(page) || targets.has(`${page}/index.vue`) || mentioned(activeText, page)) named.push({ page, witness: page });
  for (const [name, matches] of known.names) {
    if (matches.size === 1 && mentioned(activeText, name)) named.push({ page: [...matches][0], witness: name });
  }
  const sources = [...known.sources].map(([file, references]) => ({ file, sha256: hashes[file],
    requested: targets.has(file) || mentioned(activeText, file), pages: [...references] }));
  return { named, sources };
}

module.exports = { scopeWitnesses };
