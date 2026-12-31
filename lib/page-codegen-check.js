#!/usr/bin/env node
"use strict";

// Explicit, trusted PC project only. Never load project configuration in install/doctor.
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { resolveProjectPath, isWithin } = require("./project-path");
const { pageConfig, toolchainSources } = require("./page-toolchain");

async function verifySource(eslint, filePath, content, name) {
  const [result] = await eslint.lintText(content, { filePath });
  if (!result || result.messages.some(item => item.fatal || !item.ruleId || item.severity === 2)) {
    const details = result?.messages.map(m => [m.line, m.column, m.ruleId, m.message].join(" ")).join("\n");
    throw new Error(name + " ESLint 未通过\n" + (details || "未返回有效检查结果"));
  }
  return result.messages;
}

function registeredConfig(cwd, manifest) {
  const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
  const registered = pageConfig(pkg);
  if (!registered) return () => {};
  const config = toolchainSources(cwd, pkg);
  if (config.legacy.length || config.eslint.length !== 1 || config.prettier.length !== 1 ||
      config.eslint[0] !== registered.eslintConfig || config.prettier[0] !== registered.prettierConfig) {
    throw new Error("页面配置缺失或存在多个入口，请核对已登记的 Git Standards 配置");
  }
  const expectedEslint = resolveProjectPath(cwd, registered.eslintConfig);
  const expectedPrettier = resolveProjectPath(cwd, registered.prettierConfig);
  return function verify(esm, prettierConfig, version) {
    if (esm !== expectedEslint || prettierConfig !== expectedPrettier || version !== registered.prettierVersion) {
      throw new Error("页面使用的配置或 Prettier 版本与已登记基线不一致");
    }
  };
}

// Resolve the real destination first so ESLint and Prettier see the same
// overrides the project will apply after saving a component or shared script.
function draftTarget(cwd, name) {
  const filePath = resolveProjectPath(cwd, name);
  const source = path.join(cwd, "src");
  if (!isWithin(source, filePath) || !/\.(?:vue|[jt]sx?|[mc][jt]s)$/.test(filePath)) {
    throw new Error("只接受当前项目 src 下的 Vue、JavaScript 和 TypeScript 源码草稿");
  }
  const base = fs.realpathSync(cwd);
  let segment = base;
  for (const part of path.relative(cwd, filePath).split(path.sep)) {
    segment = path.join(segment, part);
    if (!fs.existsSync(segment)) break;
    if (fs.lstatSync(segment).isSymbolicLink()) throw new Error("请使用源码实际路径，勿通过符号链接检查草稿");
  }
  return filePath;
}

function pageChecker(root) {
  const cwd = path.resolve(root);
  const manifest = path.join(cwd, "package.json");
  if (!fs.existsSync(manifest)) throw new Error("请在已配置 ESLint 和 Prettier 的 PC 项目根目录运行 wl-page-check。");
  const verifyConfig = registeredConfig(cwd, manifest);
  const load = createRequire(manifest);
  for (const name of ["eslint", "prettier"]) {
    try { load.resolve(name); }
    catch (error) {
      if (error.code !== "MODULE_NOT_FOUND") throw error;
      throw new Error("当前项目缺少 " + name + "，请先按项目锁文件安装开发依赖，再检查页面草稿。");
    }
  }
  const { ESLint } = load("eslint");
  const Engine = ESLint.version.startsWith("8.") ? load("eslint/use-at-your-own-risk").FlatESLint : ESLint;
  const eslint = new Engine({ cwd, cache: false, fix: false, allowInlineConfig: false });
  const prettier = load("prettier");

  return async function prepare(name, source) {
    const filePath = draftTarget(cwd, name);
    if (!source.trim()) throw new Error("源码草稿为空");
    const eslintFile = await eslint.findConfigFile(filePath);
    const prettierFile = await prettier.resolveConfigFile(filePath);
    if (!eslintFile || !prettierFile) throw new Error("未找到目标文件实际使用的 ESLint 或 Prettier 配置");
    verifyConfig(eslintFile, prettierFile, prettier.version);
    const ignorePath = [".gitignore", ".prettierignore"].map(file => path.join(cwd, file)).filter(file => fs.existsSync(file));
    if ((await prettier.getFileInfo(filePath, { ignorePath })).ignored || await eslint.isPathIgnored(filePath)) {
      throw new Error("目标文件被忽略，未完成检查：" + name);
    }
    const options = { ...await prettier.resolveConfig(filePath, { editorconfig: true }), filepath: filePath };
    const content = await prettier.format(source, options);
    if (!await prettier.check(content, options)) throw new Error("格式复核失败：" + name);
    const warnings = await verifySource(eslint, filePath, content, name);
    return { content, eslintFile, prettierFile, warnings };
  };
}

module.exports = { draftTarget, pageChecker };

if (require.main === module) {
  // Only a passing draft is written to stdout. No files are created or modified.
  (async () => {
    const [target, ...extra] = process.argv.slice(2);
    const usage = "用法：wl-page-check src/views/order/index.vue < draft.vue\n      wl-page-check src/shared/utility.ts < draft.ts\n在可信 PC 项目根目录执行，按实际路径加载 ESLint 和 Prettier。通过时仅输出格式化草稿，不写文件。";
    if (target === "--help" || target === "-h") return console.log(usage);
    if (!target || target.startsWith("-") || extra.length || process.stdin.isTTY) throw new Error(usage);
    const result = await pageChecker(process.cwd())(target, fs.readFileSync(0, "utf8"));
    console.error(JSON.stringify({ eslint: result.eslintFile, prettier: result.prettierFile, warnings: result.warnings }));
    process.stdout.write(result.content);
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}
