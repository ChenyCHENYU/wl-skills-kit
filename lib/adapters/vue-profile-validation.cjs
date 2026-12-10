"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { loadValidationConfig } = require("../validate-config");
const { walkValidationFiles } = require("../validation-files");
const { isWithin, resolveProjectPath } = require("../project-path");
const { loadParsers, sourceReader } = require("./vue-source.cjs");

const PACKAGE_ROOT = path.resolve(__dirname, "../..");

const GLOBAL_INPUTS = ["package.json", ".wl-skills/config.json", ".wl-skills-validate.json", "tsconfig.json"];

function stagedInputs(root, staged, validator) {
  if (!staged || GLOBAL_INPUTS.some(file => staged.has(file))) return null;
  return { paths: [...staged].map(file => path.join(root, file)), imports: validator ? staged : null,
    needsImportedSources: !!validator && [...staged].some(file => /\.[cm]?[jt]sx?$/u.test(file)) };
}

function validationCandidates(root, scanPath) {
  const absolute = resolveProjectPath(root, scanPath, { allowRoot: true });
  const stats = fs.statSync(absolute, { throwIfNoEntry: false });
  if (!stats) return [];
  return stats.isDirectory() ? walkValidationFiles(absolute, root) : [path.relative(root, absolute).split(path.sep).join("/")];
}

function pageSources(root, candidates, selection) {
  const vue = candidates.filter(file => /\.vue$/u.test(file));
  if (!selection || selection.needsImportedSources) return vue;
  return vue.filter(file => directlyStaged(root, selection, file));
}

function directlyStaged(root, selection, file) {
  return !selection || selection.paths.some(changed => isWithin(path.dirname(path.join(root, file)), changed));
}

function recordSourceErrors(issues, entry) {
  for (const issue of entry.errors) {
    issues.push({ level: "error", rule: "AST_PARSE", dir: entry.relative, line: issue.line, text: issue.text });
  }
}

function profileCoverage(summary, notices, validator, staged) {
  if (!validator) notices.push("本次仅审查 Vue / Script 语法，表格、页面结构和业务行为尚无专用检查。");
  if (summary.externalSources) notices.push(`${summary.externalSources} 个 Vue 文件引用外部模板或脚本，相关内容待查。`);
  if (summary.unresolvedTableBindings) notices.push(`${summary.unresolvedTableBindings} 个表格配置由运行时决定，静态检查仅核对已解析的绑定。`);
  if (summary.unresolvedComponentNames) notices.push(`${summary.unresolvedComponentNames} 个组件名称引用动态值，实际组件名称待验证。`);
  if (validator?.supplementalCoverage) notices.push(...validator.supplementalCoverage(staged));
  return notices.length ? "partial" : "scanned";
}

function mergeProfileResults(summary, issues, results) {
  const checked = new Set(summary.checkedFiles);
  const checks = [];
  for (const result of results.filter(Boolean)) {
    issues.push(...result.issues);
    for (const file of result.checkedFiles) checked.add(file);
    checks.push(...result.checks);
  }
  summary.checkedFiles = [...checked].sort();
  return checks;
}

function reportScan({ issues, summary, validator, staged, route, policy }) {
  const notices = [...(route?.notices ?? [])];
  summary.profileChecks = mergeProfileResults(summary, issues, [route, policy]);
  const coverage = profileCoverage(summary, notices, validator, staged);
  summary.profileCoverage = summary.profileChecks.some(check => check.status === "unverified") ? "partial" : coverage;
  if (notices.length) summary.profileChecks.push({ id: "profile-coverage", status: "unverified", reason: notices.join(" ") });
  for (const text of notices) issues.push({ level: "info", rule: "PROFILE_COVERAGE", dir: ".", text });
  if (noValidationSources(summary, staged, route, policy)) {
    issues.push({ level: "error", rule: "PAGE", dir: ".", text: "扫描范围内未发现可检查的 Vue 文件。" });
  }
  summary.issues = issues.length;
  return { issues, summary };
}

function noValidationSources(summary, staged, route, policy) {
  return !summary.pages && !staged && !route && !policy && summary.astAvailable;
}

function fileStats() {
  return { tables: {}, unresolvedTableBindings: 0, unresolvedTables: [], unresolvedComponentNames: 0, externalSources: 0, astPages: 0 };
}

function scanVueFile(root, file, read, parsers, validator, deliveryFiles) {
  const summary = fileStats();
  const issues = [];
  const checked = new Set();
  const track = entry => {
    if (checked.has(entry.relative)) return;
    checked.add(entry.relative);
    recordSourceErrors(issues, entry);
  };
  const entry = read(file);
  track(entry);
  if (!entry.errors.length) {
    summary.astPages = 1;
    summary.externalSources = Number(entry.external);
    validator?.inspect(entry, {
      root, read, track, parsers, summary,
      deliveryTarget: deliveryFiles.has(entry.relative),
      issue: (rule, text, line) => issues.push({ level: "error", rule, dir: entry.relative, line, text, check: "ast" }),
    });
  }
  return { summary, issues, checked };
}

function selectedByEvidence(root, selection, file, checked) {
  return directlyStaged(root, selection, file) || [...checked].some(evidence => selection.imports?.has(evidence));
}

function mergePageStats(total, addition) {
  for (const [table, count] of Object.entries(addition.tables)) total.tables[table] = (total.tables[table] || 0) + count;
  for (const key of ["astPages", "externalSources", "unresolvedComponentNames", "unresolvedTableBindings"]) total[key] += addition[key];
  total.unresolvedTables.push(...addition.unresolvedTables);
}

function scanVue({ root, sources, parsers, profile, validator, selection, read, deliveryFiles }) {
  const summary = {
    profile: { id: profile.id, source: profile.source, fingerprint: profile.fingerprint },
    pages: 0, astAvailable: Boolean(parsers), checkedFiles: [], ...fileStats(),
  };
  const issues = [];
  if (!parsers) {
    issues.push({ level: "error", rule: "AST", dir: ".", text: "缺少 Vue 或 Script AST 解析器，预设校验未执行。" });
    return { summary, issues };
  }
  const checked = new Set();
  const seenIssues = new Set();
  for (const file of sources) {
    const result = scanVueFile(root, file, read, parsers, validator, deliveryFiles);
    if (!selectedByEvidence(root, selection, file, result.checked)) continue;
    summary.pages++;
    for (const evidence of result.checked) checked.add(evidence);
    appendNewIssues(issues, seenIssues, result.issues);
    mergePageStats(summary, result.summary);
  }
  summary.checkedFiles = [...checked].sort();
  return { summary, issues };
}

function appendNewIssues(issues, seen, additions) {
  for (const issue of additions) {
    const key = JSON.stringify(issue);
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push(issue);
  }
}

function profileValidator(profile) {
  const validator = profile.manifest?.validator;
  return validator ? require(resolveProjectPath(PACKAGE_ROOT, validator)) : null;
}

function acceptsProfileValidationFile(profile, relative) {
  return profileValidator(profile)?.acceptsValidationFile?.(relative) === true;
}

function runProfileValidation(root, scanPath, profile, { staged } = {}) {
  const validator = profileValidator(profile);
  const selection = stagedInputs(root, staged, validator);
  const config = loadValidationConfig(root);
  const candidates = validationCandidates(root, scanPath).filter(file => !config.isPageExcluded(path.dirname(file)));
  const sources = pageSources(root, candidates, selection);
  const parsers = loadParsers(root);
  const read = parsers && sourceReader(root, parsers);
  const route = validator?.inspectRoutes?.({ root, scanPath, staged });
  const policy = validator?.inspectDeliveryPolicy?.({ root, scanPath, staged, candidates, read });
  const deliveryFiles = new Set(policy?.checkedFiles);
  const result = scanVue({ root, sources, parsers, profile, validator, selection, read, deliveryFiles });
  return reportScan({ ...result, validator, staged, route, policy });
}

module.exports = { acceptsProfileValidationFile, runProfileValidation };
