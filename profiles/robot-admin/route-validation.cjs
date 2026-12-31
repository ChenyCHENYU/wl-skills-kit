"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { resolveProjectPath } = require("../../lib/project-path");
const { isNestedProject } = require("../../lib/project/target-scope.cjs");

const FIXTURE = "src/assets/data/dynamicRouter.json";
const CHECK = "robot-route-fixture";
const RULES = {
  fixture: "ROBOT-ROUTE-FIXTURE",
  name: "ROBOT-ROUTE-NAME",
  path: "ROBOT-ROUTE-PATH",
  component: "ROBOT-ROUTE-COMPONENT",
  cache: "ROBOT-ROUTE-CACHE",
  redirect: "ROBOT-ROUTE-REDIRECT",
};

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const hasChildren = node => Array.isArray(node.children) && node.children.length > 0;

function normalizePath(routePath) {
  const absolute = `/${routePath}`.replace(/\/{2,}/g, "/");
  return absolute.length > 1 ? absolute.replace(/\/$/u, "") : absolute;
}

function fullPathOf(parent, child) {
  return normalizePath(child.startsWith("/") ? child : `${parent}/${child}`);
}

function routeIssue(rule, record, message) {
  return { level: "error", rule, dir: FIXTURE, check: CHECK,
    text: `${record.reference}${record.path ? `（${record.path}）` : ""}：${message}` };
}

function collectRoutes(nodes, parent, reference, context) {
  for (const [index, node] of nodes.entries()) {
    const record = { node, reference: `${reference}[${index}]` };
    if (!isRecord(node) || typeof node.path !== "string") {
      context.issues.push(routeIssue(RULES.path, record, "路由节点需要字符串 path。"));
      continue;
    }
    record.path = fullPathOf(parent, node.path);
    context.records.push(record);
    if (node.children === undefined) continue;
    if (Array.isArray(node.children)) collectRoutes(node.children, record.path, `${record.reference}.children`, context);
    else context.issues.push(routeIssue(RULES.fixture, record, "children 需要是路由数组。"));
  }
}

function checkName(record, { issues, names }) {
  const { node } = record;
  const name = typeof node.name === "string" && node.name.trim() ? node.name : null;
  const unnamedLayout = node.name === undefined && node.component === "layout" && hasChildren(node);
  if (!name && !unnamedLayout) issues.push(routeIssue(RULES.name, record, "已注册的路由需要非空字符串 name。仅未命名的布局分组可以省略。"));
  if (name && names.has(name)) issues.push(routeIssue(RULES.name, record, `路由 name 与 ${names.get(name)} 重复。`));
  if (name) names.set(name, record.reference);
}

function checkPagePath(record, { issues, pagePaths }) {
  const { node, path: routePath } = record;
  if (typeof node.component !== "string" || !node.component || node.component === "layout") return;
  const key = routePath.toLowerCase();
  if (pagePaths.has(key)) issues.push(routeIssue(RULES.path, record, `规范化的页面路径与 ${pagePaths.get(key)} 冲突。`));
  pagePaths.set(key, record.reference);
}

function isInsideNestedProject(root, absolute) {
  for (let current = path.dirname(absolute); current !== root; current = path.dirname(current)) {
    if (isNestedProject(root, current)) return true;
  }
  return false;
}

function componentName(component) {
  if (typeof component !== "string") return null;
  const name = component.replace(/^\//u, "");
  return name.split("/").some(part => !part || [".", "..", "components"].includes(part)) || /[\\?#\u0000]/u.test(name) ? null : name;
}

function resolveView(root, component) {
  const name = componentName(component);
  if (!name) return null;
  const relative = `src/views/${name}.vue`;
  try {
    const absolute = resolveProjectPath(root, relative);
    if (!fs.statSync(absolute, { throwIfNoEntry: false })?.isFile()) return null;
    const physical = fs.realpathSync(absolute);
    return physical === absolute && !isInsideNestedProject(root, absolute) ? relative : null;
  } catch (error) {
    if (error.code === "EACCES" || error.code === "EPERM") throw error;
    return null;
  }
}

function checkComponent(record, state) {
  const { component, children, redirect } = record.node;
  if (component === "layout" || component === "404") return;
  if (!component && (children?.length || redirect)) return;
  const relative = resolveView(state.root, component);
  if (relative) state.checkedFiles.add(relative);
  else state.issues.push(routeIssue(RULES.component, record,
    "找不到可由动态路由加载的页面。请核对 component 对应的 src/views 文件，页面私有组件目录不能作为动态路由入口。"));
}

function checkCache(record, state) {
  const { meta } = record.node;
  if (!isRecord(meta) || !Object.hasOwn(meta, "keepAlive") || typeof meta.keepAlive === "boolean") return;
  state.issues.push(routeIssue(RULES.cache, record, "meta.keepAlive 必须是布尔值。页面缓存仅在显式 true 时启用。"));
}

function absoluteRedirect(redirect) {
  if (!redirect.startsWith("/") || redirect.startsWith("//")) return null;
  return normalizePath(redirect.split(/[?#]/u, 1)[0]).toLowerCase();
}

function checkRedirect(record, state) {
  const { redirect } = record.node;
  if (redirect == null || redirect === "") return;
  if (typeof redirect !== "string") {
    state.issues.push(routeIssue(RULES.redirect, record, "本地动态路由的 redirect 需要使用路径字符串。"));
    return;
  }
  const destination = absoluteRedirect(redirect);
  if (!destination) {
    state.externalRedirects.add(redirect);
    return;
  }
  if (state.paths.has(destination)) return;
  const prefix = record.path.toLowerCase().replace(/\/$/u, "");
  if (hasChildren(record.node) && prefix && destination.startsWith(`${prefix}/`)) {
    state.issues.push(routeIssue(RULES.redirect, record, `本地路由分组的 redirect 目标 ${redirect} 在样本中不存在。`));
  } else state.externalRedirects.add(redirect);
}

function inspectFixture(root, fixture, checkedFiles) {
  const state = { root, records: [], issues: [], checkedFiles, externalRedirects: new Set(), pagePaths: new Map(), names: new Map() };
  collectRoutes(fixture.data, "", "data", state);
  state.paths = new Set(state.records.map(record => record.path.toLowerCase()));
  for (const record of state.records) {
    checkName(record, state);
    checkPagePath(record, state);
    checkComponent(record, state);
    checkCache(record, state);
    checkRedirect(record, state);
  }
  return state;
}

function fixtureResult({ checkedFiles, issues, records = [], externalRedirects = new Set() }) {
  const notices = ["登录后菜单注册、权限和标签切换仍需项目测试。"];
  if (externalRedirects.size) notices.push(`本地样本无法确认这些跳转目标：${[...externalRedirects].slice(0, 8).join("、")}。`);
  const files = [...checkedFiles].sort();
  return { issues, checkedFiles: files, notices, checks: [{ id: CHECK,
    status: issues.length ? "failed" : externalRedirects.size ? "unverified" : "passed",
    reason: issues.length ? issues[0].text : `已检查本地模拟路由的 ${records.length} 个节点及 ${Math.max(0, files.length - 1)} 个可解析页面入口。`,
    evidencePaths: files,
  }] };
}

function wantsFixture(root, scanPath, staged) {
  const scope = path.resolve(root, scanPath);
  const covered = [path.resolve(root), path.resolve(root, "src/views"), path.resolve(root, FIXTURE)].includes(scope);
  return covered && (!staged || staged.has(FIXTURE) || removedViewInStage(root, staged));
}

function removedViewInStage(root, staged) {
  return [...staged].some(file => /^src\/views\/.+\.vue$/u.test(file)
    && !file.split("/").includes("components") && !file.split("/").includes("..")
    && !fs.existsSync(path.join(root, file)));
}

function localFixtureFile(root) {
  const file = resolveProjectPath(root, FIXTURE);
  if (!fs.existsSync(file)) return null;
  if (!fs.statSync(file).isFile() || fs.realpathSync(file) !== file || isInsideNestedProject(root, file)) {
    throw new Error("本地模拟路由样本应是当前项目的普通文件。");
  }
  return file;
}

// Planning only needs the selected view's URLs, not a validation of every page.
function viewRoutes(root, target) {
  const relative = path.relative(root, path.resolve(root, target)).split(path.sep).join("/");
  if (!relative.startsWith("src/views/")) return [];
  const view = relative.replace(/\/(?:data\.ts|index\.scss)$/u, "/index.vue");
  const file = localFixtureFile(root);
  if (!file) return [];
  const fixture = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(fixture?.data)) return [];
  const context = { records: [], issues: [] };
  collectRoutes(fixture.data, "", "data", context);
  return context.records.filter(({ node }) => {
    const name = componentName(node.component);
    return name && (`src/views/${name}.vue` === view || `src/views/${name}` === `${view}/index`);
  }).map(record => record.path);
}

function missingFixture(root, scanPath, staged, checkedFiles) {
  if (staged?.has(FIXTURE)) return {
    issues: [], checkedFiles: [], checks: [], notices: ["本次移除了本地模拟路由样本，需重新确认登录后的菜单来源与标签页切换。"],
  };
  if (path.resolve(root, scanPath) !== path.resolve(root, FIXTURE)) return null;
  return fixtureResult({ checkedFiles, issues: [routeIssue(RULES.fixture, { reference: FIXTURE }, "指定的本地模拟路由文件不存在。")] });
}

function inspectRoutes({ root, scanPath = "src/views", staged }) {
  if (!wantsFixture(root, scanPath, staged)) return null;
  const relative = path.relative(root, path.resolve(root, scanPath));
  root = fs.realpathSync(root);
  const checkedFiles = new Set();
  try {
    const file = localFixtureFile(root);
    if (!file) return missingFixture(root, relative, staged, checkedFiles);
    checkedFiles.add(FIXTURE);
    const fixture = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(fixture?.data)) throw new Error("本地模拟路由样本需要 data 数组。");
    return fixtureResult(inspectFixture(root, fixture, checkedFiles));
  } catch (error) {
    return fixtureResult({ checkedFiles, issues: [routeIssue(RULES.fixture, { reference: FIXTURE }, error.message)] });
  }
}

module.exports = { inspectRoutes, viewRoutes, FIXTURE, RULES };
