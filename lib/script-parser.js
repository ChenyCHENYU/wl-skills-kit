"use strict";

const path = require("node:path");

let _compilerSfc = null;
let _babelParser = null;
let _astChecked = false;

function ensureAst() {
  if (_astChecked) return _compilerSfc && _babelParser;
  _astChecked = true;
  _compilerSfc = tryRequire(require, "@vue/compiler-sfc");
  _babelParser = tryRequire(require, "@babel/parser");
  if (!_compilerSfc || !_babelParser) loadAstFromProject();
  return _compilerSfc && _babelParser;
}

function tryRequire(loader, name) {
  try {
    return loader(name);
  } catch {
    return null;
  }
}

function loadAstFromProject() {
  try {
    const { createRequire } = require("module");
    const cwd = process.env.WL_PROJECT_ROOT || process.cwd();
    const projectRequire = createRequire(path.join(cwd, "package.json"));
    if (!_compilerSfc) _compilerSfc = tryRequire(projectRequire, "@vue/compiler-sfc");
    if (!_babelParser) _babelParser = tryRequire(projectRequire, "@babel/parser");
  } catch {
    // 业务项目不是可解析 Node 项目时保持优雅降级
  }
}

/**
 * 验证 @vue/compiler-sfc 的 API 是否兼容（parse 函数存在且返回 descriptor）
 * 防止 v2.x 等不兼容版本加载成功但实际无法工作
 */
function isAstFunctionallyUsable() {
  if (!ensureAst()) return false;
  try {
    const testResult = _compilerSfc.parse("<template><div/></template>", {
      filename: "test.vue",
    });
    return Boolean(testResult && testResult.descriptor);
  } catch {
    return false;
  }
}

function hasAstAvailable() {
  return Boolean(ensureAst());
}

function parseVueDescriptor(source, absPath) {
  try {
    const result = _compilerSfc.parse(source, { filename: absPath });
    return { descriptor: result.descriptor, errors: (result.errors || []).map(parserMessage) };
  } catch (error) {
    return { descriptor: null, errors: [parserMessage(error)] };
  }
}

/**
 * 用 babel/parser 解析 script 为 AST（复用给 extractScriptInfo / 圈复杂度计算）
 */
function parseScriptAst(scriptContent) {
  return parseScriptResult(scriptContent).ast;
}

function parserMessage(error) {
  return typeof error === "string" ? error : error.message || String(error);
}

function scriptPlugins(language) {
  if (!language) return ["typescript", "jsx"];
  const plugins = [];
  if (language === "ts" || language === "tsx") plugins.push("typescript");
  if (language === "jsx" || language === "tsx") plugins.push("jsx");
  return plugins;
}

function parseScriptResult(scriptContent, language) {
  if (!ensureAst() || !scriptContent) return { ast: null, errors: [] };
  const result = parseWithPlugins(scriptContent, scriptPlugins(language));
  // Legacy inference helpers lack SFC lang metadata; valid TS assertions are not JSX.
  if (!language && result.errors.length) {
    const typescript = parseWithPlugins(scriptContent, ["typescript"]);
    if (!typescript.errors.length) return typescript;
  }
  return result;
}

function parseWithPlugins(scriptContent, plugins) {
  try {
    const ast = _babelParser.parse(scriptContent, {
      sourceType: "module",
      plugins,
      errorRecovery: true,
    });
    return { ast, errors: (ast.errors || []).map(parserMessage) };
  } catch (error) {
    return { ast: null, errors: [parserMessage(error)] };
  }
}

module.exports = { ensureAst, isAstFunctionallyUsable, hasAstAvailable, parseVueDescriptor, parseScriptAst, parseScriptResult };
