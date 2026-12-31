"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseProgram, sourceReader, projectModule } = require("../adapters/vue-source.cjs");
const { assertProjectOwnership } = require("./target-scope.cjs");

const SCRIPT = /\.[cm]?[jt]sx?$/u;
const TEST = /^[\p{L}\p{N}_. -]+\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const LIMIT = 512 * 1024;

// Parse only through Kit's dependencies. Never import a project's tests or runner.
function someTestNode(file, source, predicate) {
  try {
    const program = parseProgram(require("@babel/parser"), source, path.extname(file).slice(1));
    const pending = [program];
    while (pending.length) {
      const node = pending.pop();
      if (predicate(node)) return true;
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) pending.push(...value.filter(item => item?.type));
        else if (value?.type) pending.push(value);
      }
    }
  } catch { /* Unavailable parser or unsupported syntax is not evidence. */ }
  return false;
}

function runtimeImport(node) {
  if (node.type !== "ImportDeclaration" || node.importKind === "type") return null;
  return !node.specifiers.length || node.specifiers.some(s => s.importKind !== "type") ? node.source.value : null;
}

function relativeUrl(node) {
  if (node.type !== "NewExpression" || node.callee.name !== "URL" || node.arguments.length !== 2) return null;
  const [file, base] = node.arguments;
  if (file.type !== "StringLiteral" || base.type !== "MemberExpression" || base.computed) return null;
  return base.object.type === "MetaProperty" && base.object.meta.name === "import" && base.property.name === "url" ? file.value : null;
}

function owned(root, name) {
  const file = assertProjectOwnership(root, name);
  return fs.realpathSync(file) === file ? file : null;
}

// One hop only. A page's local script is relevant when it is actually imported.
function localScripts(root, entry) {
  if (!entry.endsWith(".vue") || fs.statSync(entry).size > LIMIT) return [];
  const parsers = { babel: require("@babel/parser"), sfc: require("@vue/compiler-sfc") };
  const { programs, errors } = sourceReader(root, parsers)(entry);
  if (errors.length) return [];
  return programs.flatMap(p => p.body.map(runtimeImport)).filter(ref => /^\.\/[^/\\]+$/u.test(ref));
}

function uniqueScript(base) {
  // Do not assume which extension the project's bundler prefers.
  const matches = ["", ".ts", ".js", ".mts", ".mjs", ".cts", ".cjs", ".jsx", ".tsx"]
    .map(ext => base + ext).filter(file => fs.lstatSync(file, { throwIfNoEntry: false }));
  return matches.length === 1 ? matches[0] : null;
}

function siblingScript(entry, ref) {
  const base = path.resolve(path.dirname(entry), ref);
  if (path.dirname(base) !== path.dirname(entry)) return null;
  const file = SCRIPT.test(base) ? base : uniqueScript(base);
  return file && SCRIPT.test(file) && fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

function selectedFile(root, target) {
  const entry = owned(root, target);
  if (!entry || entry === root) return null;
  const file = fs.statSync(entry).isDirectory() ? owned(root, path.join(entry, "index.vue")) : entry;
  if (!file || !fs.statSync(file).isFile()) return null;
  return SCRIPT.test(file) || file.endsWith(".vue") ? file : null;
}

// Keep imported scripts as verification inputs only. They do not become fix
// targets, checked pages, test entry points, or evidence for another profile.
function directImports(root, file, read) {
  const { programs } = read(file);
  const refs = programs.flatMap(program => program.body.filter(node => node.type === "ImportDeclaration")
    .map(node => node.source.value)).filter(ref => /^(?:@|\.\.?)\//u.test(ref));
  const inputs = [];
  for (const ref of new Set(refs.slice(0, 64))) {
    const target = projectModule(root, file, ref);
    if (!target || fs.realpathSync(target) !== target || fs.statSync(target).size > LIMIT) continue;
    const parts = path.relative(root, target).split(path.sep);
    if (parts.some(name => name.startsWith(".") || ["node_modules", "dist", "coverage"].includes(name))) continue;
    inputs.push(target);
  }
  return inputs;
}

function pageScriptInputs(root, target) {
  if (!target || target === ".") return [];
  try {
    const file = selectedFile(root, target);
    if (!file || fs.statSync(file).size > LIMIT) return [];
    const read = sourceReader(root, { babel: require("@babel/parser"), sfc: require("@vue/compiler-sfc") });
    const scripts = directImports(root, file, read);
    // The standard company page delegates its requests to a sibling data.ts.
    const data = scripts.find(entry => entry === path.join(path.dirname(file), "data.ts"));
    if (data && file.endsWith(".vue")) scripts.push(...directImports(root, data, read));
    return [...new Set(scripts)];
  } catch { return []; }
}

function sourcesFor(root, file) {
  try {
    const scripts = localScripts(root, file).slice(0, 16).map(ref => siblingScript(file, ref)).filter(Boolean);
    return [file, ...scripts];
  } catch { return [file]; }
}

function references(file, source, selected) {
  const dir = path.dirname(file);
  // Skip parsing unrelated test suites. The actual match below is a full path.
  if (!selected.some(item => source.includes(path.relative(dir, item).split(path.sep).join("/").replace(SCRIPT, "")))) return false;
  return someTestNode(file, source, node => {
    const specifier = runtimeImport(node) || relativeUrl(node);
    if (!specifier || !/^\.\.?\//u.test(specifier)) return false;
    const target = path.resolve(dir, specifier);
    if (selected.includes(target)) return true;
    return node.type === "ImportDeclaration" && selected.some(item => item.replace(SCRIPT, "") === target && uniqueScript(target) === item);
  });
}

function testFiles(root, relative, budget) {
  const dir = owned(root, relative);
  if (!dir || !fs.statSync(dir).isDirectory()) return [];
  const files = [];
  const entries = fs.opendirSync(dir);
  try {
    while (budget.entries-- > 0) {
      const entry = entries.readSync();
      if (!entry) break;
      if (entry.isFile() && TEST.test(entry.name)) files.push(path.join(dir, entry.name));
    }
  } finally { entries.closeSync(); }
  return files.sort();
}

function testSource(file, budget) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > LIMIT || stat.size > budget.bytes) return null;
  budget.bytes -= stat.size;
  return fs.readFileSync(file, "utf8");
}

function selectedFiles(root, targets) {
  const entries = new Set();
  for (const target of targets) {
    try { entries.add(selectedFile(root, target)); }
    catch { /* Missing targets and unrelated projects supply no evidence. */ }
  }
  return [...entries].filter(Boolean);
}

function findTests(root, targets) {
  const entries = selectedFiles(root, targets);
  if (!entries.length) return [];
  const folders = new Set([...entries.map(file => path.join(path.dirname(file), "__tests__")), "tests", "test", "scripts/tests"]);
  const budget = { entries: 160, bytes: 2 * 1024 * 1024 };
  const found = [];
  let selected;
  for (const folder of folders) {
    try {
      for (const file of testFiles(root, folder, budget)) {
        const source = testSource(file, budget);
        if (!source) continue;
        selected ??= entries.flatMap(entry => sourcesFor(root, entry));
        if (!references(file, source, selected)) continue;
        found.push(path.relative(root, file).split(path.sep).join("/"));
        if (found.length === 3) return found.sort();
      }
    } catch { /* Optional test directories may be absent, inaccessible or nested projects. */ }
  }
  return found.sort();
}

function withRelatedTests(notice, decision, { projectRoot, targets = [] }) {
  if (!notice || !targets.length || targets.length > 3 || !["matched", "baseline"].includes(decision.status)) return notice;
  if (!decision.action.checksAllowed || decision.backendWorkflow || !decision.requiredChecks.includes("validate")) return notice;
  const files = findTests(projectRoot, targets);
  if (!files.length) return notice;
  const action = { code: "review-related-tests", status: "unverified", files,
    message: "相关测试（未执行）：" + files.join("、") + "。仅发现源码引用，请核对断言后按项目约定运行。" };
  return { ...notice, nextActions: [...notice.nextActions, action] };
}

module.exports = { withRelatedTests, someTestNode, pageScriptInputs };
