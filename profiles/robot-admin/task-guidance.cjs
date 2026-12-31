"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { assertProjectOwnership } = require("../../lib/project/target-scope.cjs");
const { chooseListTable } = require("./templates/list-table.cjs");
const { someTestNode } = require("../../lib/project/related-tests.cjs");
const { viewRoutes } = require("./route-validation.cjs");

const SERVER = "mcp/server.ts";
const HOST_CONFIG = ".vscode/mcp.json";

// Keep project evidence inside the selected project, including symlink targets.
function projectFile(root, relative) {
  const file = path.join(root, relative);
  try {
    const resolved = path.relative(root, fs.realpathSync(file));
    if (!resolved || resolved === ".." || resolved.startsWith(`..${path.sep}`) || path.isAbsolute(resolved)) {
      return { path: relative, availability: "outside-project" };
    }
    if (fs.statSync(file).isFile()) {
      fs.accessSync(file, fs.constants.R_OK);
      return { path: relative, availability: "available" };
    }
    return { path: relative, availability: "unreadable" };
  } catch (error) {
    return { path: relative, availability: error.code === "ENOENT" ? "missing" : "unreadable" };
  }
}

function availableProjectEvidence(root) {
  return ["AGENTS.md", "docs/commands.md", "src/types/auto-imports.d.ts", SERVER, HOST_CONFIG]
    .filter(file => projectFile(root, file).availability === "available");
}

function projectScripts(root) {
  if (projectFile(root, "package.json").availability !== "available") return {};
  try { return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts || {}; }
  catch { return {}; }
}

// A user can describe a screen without knowing its table library. Only use
// tags in the selected template, never search siblings or import project code.
function tableHints(root, targets) {
  if (targets.length !== 1) return "";
  try {
    const relative = path.relative(root, path.resolve(root, targets[0])).split(path.sep).join("/");
    if (!relative.startsWith("src/views/")) return "";
    const entry = relative.endsWith(".vue") ? relative : path.join(relative, "index.vue");
    const file = assertProjectOwnership(root, entry);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) return "";
    const source = fs.readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/giu, "");
    return [...new Set(Array.from(source.matchAll(/<(MachTable|mach-table|C_\w+)(?=[\s/>])/gu), match => match[1]))].join(" ");
  } catch {
    return "";
  }
}

function taskTopics(decision, targets, root) {
  const text = [decision.taskEvidence.activeText, ...targets, tableHints(root, targets)].join(" ");
  const edit = /(?:重复提交|重复写入|保存确认丢失|保存结果未知|提交超时|写入重放)|(?:表单|弹窗|编辑器|编辑页|草稿).{0,30}(?:保存|提交|防重|重试|回填|回读|冲突)|(?:保存|提交|回填|重试).{0,20}(?:表单|弹窗|编辑器|编辑页|草稿)/u.test(text);
  const codegen = decision.selectedSkills.includes("page-codegen");
  const machTable = codegen ? decision.pageDelivery?.tableComponent === "MachTable" : /mach-?table/iu.test(text);
  return {
    machTable,
    component: codegen || machTable || /组件|表格|按钮|表单|C_\w+|components?\//iu.test(text),
    robotComponent: !machTable || /C_\w+|表单|按钮/u.test(text),
    edit,
    form: edit || /表单|表单校验|form(?:[-_ ]?validat|[-_ ]?rules)|\/forms?\//iu.test(text),
    request: edit || codegen || /请求|取消|分页|加载|接口|\b\w*api\b|useLatestRequest/iu.test(text),
    style: /样式|主题|亮暗|布局|\.s?css\b|\btheme\b/iu.test(text),
    navigation: /路由|跳转|页签|标签页|缓存|权限|身份|草稿|(?:动态|真实)菜单|\b(?:route|router|keep[- ]?alive|tabs?|C_Density)\b/iu.test(text),
    dictionary: /字典|dictionary/iu.test(text),
    release: /(?:发布|发版|上线)(?:前|验收)|\b(?:pre-release|release validation)\b/iu.test(text),
  };
}

function visitUrl(url) {
  if (url?.type === "StringLiteral") return url.value;
  return url?.type === "TemplateLiteral" && !url.expressions.length ? url.quasis[0].value.cooked : null;
}

function visitsRoute(node, routes) {
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return false;
  const { object, property, computed } = node.callee;
  if (computed || object.name !== "page" || property.name !== "goto") return false;
  const value = visitUrl(node.arguments[0]);
  return typeof value === "string" && routes.has(value.replace(/^\/?#(?=\/)/u, "").split(/[?#]/u, 1)[0]);
}

function specVisits(file, routes) {
  const source = fs.readFileSync(file, "utf8");
  return [...routes].some(route => source.includes(route)) && someTestNode(file, source, node => visitsRoute(node, routes));
}

// Only existing direct Playwright visits count as hints. Never load project test code.
function relatedSpecs(root, targets) {
  if (targets.length !== 1) return [];
  try {
    const routes = new Set(viewRoutes(root, targets[0]));
    if (!routes.size) return [];
    const directory = assertProjectOwnership(root, "e2e");
    if (!fs.lstatSync(directory).isDirectory()) return [];
    const matches = [];
    let remaining = 4 * 1024 * 1024;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !/^(?!runtime-)[\w-]+\.pw\.ts$/u.test(entry.name)) continue;
      const file = path.join(directory, entry.name);
      remaining -= fs.statSync(file).size;
      if (remaining < 0) return [];
      if (specVisits(file, routes)) matches.push(`e2e/${entry.name}`);
    }
    return matches.sort();
  } catch {
    return [];
  }
}

function componentChecks(root, topics, targets, scripts, add) {
  if (!topics.component && !topics.form) return;
  add("test:components", topics.machTable
    ? "按实际导入核对 @agile-team/mach-table-vue 类型、启用的 preset 与页面绑定，再验证组件交互"
    : "验证受影响的组件交互和公开 Props/Emits");
  if (topics.navigation || typeof scripts["test:e2e"] !== "string" || !/^playwright[ \t]+test$/u.test(scripts["test:e2e"].trim())) return;
  const specs = relatedSpecs(root, targets);
  if (specs.length) add("test:e2e", "按项目要求准备预览产物，再验证访问该路由的业务用例；另核对目标交互断言", specs);
}

function requestFocus(root, script) {
  if (typeof script !== "string" || !/^bun[ \t]+test(?:[ \t]+--max-concurrency(?:=|[ \t]+)[1-9]\d*)?$/u.test(script.trim())) return [];
  const relative = "tests/latest-request.test.ts";
  try {
    const file = assertProjectOwnership(root, relative);
    return fs.realpathSync(file) === file && projectFile(root, relative).availability === "available" ? [relative] : [];
  } catch { return []; }
}

function nativeChecks(root, topics, targets) {
  const scripts = projectScripts(root);
  const checks = [];
  const add = (script, purpose, focus = []) => {
    checks.push({ id: script, argv: ["bun", "run", script, ...focus], purpose, availability: typeof scripts[script] === "string" && scripts[script].trim() ? "available" : "missing-script", status: "unverified" });
  };
  if (topics.release) add("verify", "发布前执行项目完整检查、双模式构建和体积预算");
  else {
    add("lint", "按项目规则检查改动源码");
    add("typecheck", "由项目准备自动导入声明，再运行项目类型检查");
    if (topics.style) add("check:styles", "检查样式隔离边界，并另行验证亮暗主题");
    if (topics.dictionary) add("test", "验证字典隔离及受影响的单元和契约测试");
    else if (topics.edit) add("test", "验证编辑校验、提交防重、会话切换和写后回读，重试只补查未确认的结果");
    else if (topics.request) {
      const focus = requestFocus(root, scripts.test);
      add("test", focus.length ? "验证请求取消和乱序保护，按实际改动补跑页面相关测试" : "按项目原脚本运行，另核对是否覆盖请求取消和乱序保护", focus);
    }
    componentChecks(root, topics, targets, scripts, add);
  }
  if (topics.navigation) add("test:e2e", "覆盖相关页签、草稿和身份切换；登录后真实菜单及权限仍需在对应环境验收");
  return checks;
}

function nativeLookups(topics) {
  const tools = [];
  const add = (name, purpose, boundary) => tools.push({ name, purpose, ...(boundary ? { boundary } : {}), status: "unverified" });
  if (topics.component && topics.robotComponent) {
    add("list_components", "还未选定组件时，先查询已安装组件包公开的 C_ 组件");
    add("get_component_api", "仅传 C_ 组件名，核对 Props、Emits 和插槽声明");
  }
  if (topics.request) add("list_api_endpoints", "先查接口名，再核对函数签名和请求/响应类型",
    "索引可能漏掉 export function、子目录和重导出；未命中时查 src/api/ 源码与调用方，再决定是否新增");
  if (topics.navigation) add("list_routes", "核对本地模拟路由", "工具读取本地模拟路由，真实登录后菜单和权限需另取证");
  if (topics.form) add("get_preset_rules", "核对已安装表单库的实际规则声明", "结果缺少实际声明时，读取已安装 @robot-admin/form-validate 类型声明复核");
  return tools;
}

function projectVerification(decision, root, targets) {
  const instructions = projectFile(root, "AGENTS.md");
  const commands = projectFile(root, "docs/commands.md");
  const checksAllowed = decision.action.checksAllowed && ["matched", "baseline"].includes(decision.status);
  const topics = checksAllowed ? taskTopics(decision, targets, root) : null;
  const tools = checksAllowed ? nativeLookups(topics) : [];
  const editor = topics?.edit ? {
    template: "profiles/robot-admin/templates/useVerifiedEdit.ts",
    message: "核对原始版本、写入回执和实际生效次数。拒绝后保留草稿，结果不明只重查，切换页签不重发。",
  } : undefined;
  return { instructions, commands, ...(editor ? { editor } : {}), checks: checksAllowed ? nativeChecks(root, topics, targets) : [],
    mcp: tools.length ? { server: projectFile(root, SERVER), hostConfig: projectFile(root, HOST_CONFIG), status: "unverified", tools } : null };
}

function sourcesChanged(previous, root) {
  return [["AGENTS.md", previous.instructions], ["docs/commands.md", previous.commands],
    [SERVER, previous.mcp?.server], [HOST_CONFIG, previous.mcp?.hostConfig]]
    .some(([file, source]) => source && source.availability !== projectFile(root, file).availability);
}

module.exports = { availableProjectEvidence, projectVerification, sourcesChanged, chooseListTable };
