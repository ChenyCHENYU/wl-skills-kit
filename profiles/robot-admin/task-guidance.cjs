"use strict";

const fs = require("node:fs");
const path = require("node:path");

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

function taskTopics(decision, targets) {
  const text = [decision.taskEvidence.activeText, ...targets].join(" ");
  const codegen = decision.selectedSkills.includes("page-codegen");
  return {
    codegen,
    component: codegen || /组件|表格|按钮|表单|C_[\w]+|MachTable|components?\//iu.test(text),
    form: /表单|表单校验|form(?:[-_ ]?validat|[-_ ]?rules)|\/forms?\//iu.test(text),
    request: codegen || /请求|取消|分页|加载|接口|\bapi\b|useLatestRequest/iu.test(text),
    style: /样式|主题|亮暗|布局|\.s?css\b|\btheme\b/iu.test(text),
    navigation: /路由|跳转|页签|标签页|缓存|权限|身份|草稿|(?:动态|真实)菜单|\b(?:route|router|keep[- ]?alive|tabs?|C_Density)\b/iu.test(text),
    dictionary: /字典|dictionary/iu.test(text),
    release: /(?:发布|发版|上线)(?:前|验收)|\b(?:pre-release|release validation)\b/iu.test(text),
  };
}

function nativeChecks(root, topics) {
  const scripts = projectScripts(root);
  const checks = [];
  const add = (script, purpose, focusedFile) => {
    const focus = focusedFile && projectFile(root, focusedFile).availability === "available" ? [focusedFile] : [];
    checks.push({ id: script, argv: ["bun", "run", script, ...focus], purpose, availability: typeof scripts[script] === "string" && scripts[script].trim() ? "available" : "missing-script", status: "unverified" });
  };
  if (topics.release) add("verify", "发布前执行项目完整检查、双模式构建和体积预算");
  else {
    add("lint", "按项目规则检查改动源码");
    add("typecheck", "由项目准备自动导入声明，再运行项目类型检查");
    if (topics.style) add("check:styles", "检查样式隔离边界，并另行验证亮暗主题");
    if (topics.request || topics.dictionary) {
      add("test", topics.dictionary ? "验证字典隔离及受影响的单元和契约测试" : "验证请求取消和乱序保护，按实际改动补跑页面相关测试",
        topics.dictionary ? undefined : "tests/latest-request.test.ts");
    }
    if (topics.component || topics.form) add("test:components", "验证受影响的组件交互和公开 Props/Emits");
  }
  if (topics.navigation) add("test:e2e", "覆盖相关页签、草稿和身份切换；登录后真实菜单及权限仍需在对应环境验收");
  return checks;
}

function nativeLookups(topics) {
  const tools = [];
  const add = (name, purpose, boundary) => tools.push({ name, purpose, ...(boundary ? { boundary } : {}), status: "unverified" });
  if (topics.component) {
    add("list_components", "还未选定组件时，先查询已安装组件包公开的 C_ 组件");
    add("get_component_api", "选定组件后传入实际组件名，核对 Props、Emits 和插槽声明");
  }
  if (topics.request) add("list_api_endpoints", "先查现有 API 函数名，再读取实际函数签名和请求/响应类型");
  if (topics.navigation) add("list_routes", "核对本地模拟路由", "工具读取本地模拟路由，真实登录后菜单和权限需另取证");
  if (topics.form) add("get_preset_rules", "核对已安装表单库的实际规则声明", "结果缺少实际声明时，读取已安装 @robot-admin/form-validate 类型声明复核");
  return tools;
}

function projectVerification(decision, root, targets) {
  const instructions = projectFile(root, "AGENTS.md");
  const commands = projectFile(root, "docs/commands.md");
  const checksAllowed = decision.action.checksAllowed && ["matched", "baseline"].includes(decision.status);
  const topics = taskTopics(decision, targets);
  const tools = checksAllowed ? nativeLookups(topics) : [];
  return { instructions, commands, checks: checksAllowed ? nativeChecks(root, topics) : [],
    mcp: tools.length ? { server: projectFile(root, SERVER), hostConfig: projectFile(root, HOST_CONFIG), status: "unverified", tools } : null };
}

function sourcesChanged(previous, root) {
  return [["AGENTS.md", previous.instructions], ["docs/commands.md", previous.commands],
    [SERVER, previous.mcp?.server], [HOST_CONFIG, previous.mcp?.hostConfig]]
    .some(([file, source]) => source && source.availability !== projectFile(root, file).availability);
}

module.exports = { availableProjectEvidence, projectVerification, sourcesChanged };
