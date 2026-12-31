"use strict";

// Identical, self-contained protocol snapshot shipped by each independent WL package.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const projectScope = require("./project-scope.cjs");
const taskIntent = require("./task-intent.cjs");
const { resolveHostProfile } = require("./host-profiles.cjs");
const { resolveIntegration, selectedMcpHosts } = require("./project-integration.cjs");

const RECORD_VERSION = 1;
const STORAGE = {
  "@agile-team/wl-skills-kit": ".wl-skills/runs",
  "@agile-team/wl-skills-ui": ".wl-skills-ui/runs",
  "@agile-team/wl-skills-bd": ".wl-skills-bd/runs",
  "@agile-team/wl-skills-design": ".wl-skills-design/runs",
  "@agile-team/wl-skills-test": ".wl-skills-test/runs",
};
const LEGACY_STORAGE = { ...STORAGE };
for (const name of Object.keys(STORAGE)) STORAGE[name] = `.wl-skills/state/${name.replace("@agile-team/wl-skills-", "")}/runs`;
// Generated execution state is not a business input. Keep manifests, rules,
// profiles and ledgers visible; skip only known volatile directories on walks.
const VOLATILE_STATE = new Set([
  ...Object.values(STORAGE), ...Object.values(LEGACY_STORAGE),
  ...Object.keys(STORAGE).flatMap(name => {
    const key = name.replace("@agile-team/wl-skills-", "");
    const legacy = path.posix.dirname(LEGACY_STORAGE[name]);
    return [`.wl-skills/state/${key}/cache`, `.wl-skills/state/${key}/backups`, `${legacy}/.state`, `${legacy}/backups`];
  }),
]);
const VALIDATION_STATES = new Set(["passed", "failed", "partial", "unverified", "not-applicable"]);
const CHECK_STATES = new Set(["passed", "failed", "skipped", "not-applicable", "unverified", "not-executed"]);
const DECISION_STATES = new Set(["matched", "baseline", "ambiguous", "gap", "not-applicable", "needs-context"]);
const MCP_RECEIPT_GUIDANCE = "向用户简短转述真实调用回执：匹配技能、实际 MCP 工具名、验证结果或待验证项。只完成路由就说明尚未执行；不要用包版本代替回执，也不要把路由命中说成已加载技能。";
let previousTimestamp = 0;
const mcpInvocation = new AsyncLocalStorage();

// Set by the registered server dispatcher, never by tool input or model text.
function withMcpInvocation(tool, invoke) {
  return mcpInvocation.run({ channel: "mcp", tool: safeText(tool, 128) }, invoke);
}

function strings(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()))];
}

function normalized(value) {
  return String(value || "").normalize("NFKC").toLowerCase().trim();
}

function safeText(value, limit = 1000) {
  return String(value || "").replace(/npm_[A-Za-z0-9]{20,}/g, "[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, limit);
}

function safeMetadata(value, depth = 0) {
  if (depth > 5) return "[bounded]";
  if (typeof value === "string") return safeText(value);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => safeMetadata(item, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [key,
    /token|password|secret|authorization|cookie|requestBody|responseBody/i.test(key) ? "[redacted]" : safeMetadata(item, depth + 1),
  ]));
}

function digest(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function scoreSkill(skill, signals) {
  const hits = strings(skill.triggers).filter(signals.match);
  const negative = strings(skill.negative).filter(signals.match);
  const contextHits = strings(skill.contexts).filter(signals.matchContext);
  // 最长命中加权：更长的触发短语代表更具体的意图（如「表单弹窗布局」优先于「表单」「弹窗」），
  // 只在同一命中数级别内打破平局，不改变命中数量的主导地位。
  const longestHit = hits.reduce((max, phrase) => Math.max(max, String(phrase).length), 0);
  const score = negative.length ? -100 : hits.length * 5 + contextHits.length * 2 + longestHit;
  return { id: skill.id, name: safeText(skill.name || skill.title || skill.id, 120), description: safeText(skill.description || "", 240), path: skill.path || null, score, hits, contextHits, negative, status: skill.status || "released" };
}

function targetRelevance(targets, policy) {
  const extensions = strings(policy.domainExtensions).map(normalized);
  return strings(targets).some((target) => extensions.some((extension) => normalized(target).endsWith(extension)));
}

function taskSignals(options) {
  const policy = options.policy || {};
  const taskEvidence = taskIntent.analyzeTask(options.task);
  const text = normalized(taskEvidence.activeText);
  const match = taskIntent.phraseMatcher(text);
  const context = options.context || {};
  const contextText = `${text} ${strings(options.targets).join(" ")} ${strings(context.signals).join(" ")}`;
  const relevant = strings(policy.domainKeywords).some(match) || targetRelevance(options.targets, policy) || context.domainRelevant === true;
  return { policy, taskEvidence, match, matchContext: taskIntent.phraseMatcher(contextText), relevant, negative: strings(policy.negativeKeywords).filter(match) };
}

function decision(status, reasons, candidates, selected, options) {
  const catalog = options.catalog || [];
  const policy = options.policy || {};
  const skills = catalog.filter((skill) => selected.includes(skill.id));
  const baselineApplies = !["not-applicable", "needs-context"].includes(status);
  const baselineRules = baselineApplies ? strings(policy.baselineRules) : [];
  const applicable = status === "needs-context" ? null : status !== "not-applicable";
  return {
    recordVersion: RECORD_VERSION, status, applicable, reasons, reason: reasons.join("；"),
    selectedSkills: selected, skillDetails: skills.map(skill => ({ id: skill.id, name: safeText(skill.name || skill.title || skill.description || skill.id, 120), description: safeText(skill.description || "", 240) })), candidates, baselineRules,
    requiredRules: strings([...baselineRules, ...skills.flatMap((skill) => skill.rules || [])]),
    requiredChecks: strings([...(baselineApplies ? policy.baselineChecks || [] : []), ...skills.flatMap((skill) => skill.checks || [])]),
    requiredFiles: strings(skills.map((skill) => skill.path)), missingInputs: status === "needs-context" ? ["目标文件或任务范围"] : [], gaps: [],
    selectionEvidence: "deterministic-routing", hostDiscovery: "unverified", contentLoaded: "unverified",
  };
}

function gapDecision(reasons, candidates, options) {
  const result = decision("gap", reasons, candidates, [], options);
  result.gaps = [{ reason: reasons.join("；"), suggestion: "补充本包适用规则、技能或执行器，并增加正向、负向和歧义回归；保留人工判断。" }];
  return result;
}

function selectDecision(candidates, signals, options) {
  const { policy } = signals;
  const first = candidates[0];
  const second = candidates[1];
  const minimum = policy.minimumScore ?? 5;
  const margin = policy.minimumMargin ?? 2;
  if (!first || first.score < minimum) return null;
  if (second && first.score - second.score < margin) return decision("ambiguous", ["多个技能候选接近，需明确任务范围"], candidates, [], options);
  if (!["released", "enabled", "active"].includes(first.status)) return gapDecision(["相关技能尚未具备可用执行能力"], candidates, options);
  return decision("matched", [`命中 ${first.id}：${first.hits.join("、") || first.contextHits.join("、")}`], candidates, [first.id], options);
}

function fallbackDecision(candidates, signals, options) {
  if (!signals.relevant && signals.negative.length) return decision("not-applicable", ["任务明确属于本包职责之外", ...signals.negative], candidates, [], options);
  if (!signals.relevant) return decision("needs-context", ["尚无足够证据确认与本包约束有关，请提供目标文件或任务范围"], candidates, [], options);
  if (strings(signals.policy.unsupportedIntents).some(signals.match)) return gapDecision(["任务与本包相关，但当前能力尚未覆盖该意图"], candidates, options);
  if (strings(signals.policy.baselineRules).length) return decision("baseline", ["任务涉及本包范围，应用基础约束，未选中专门技能"], candidates, [], options);
  return gapDecision(["任务与本包相关，但没有适用技能或基础约束"], candidates, options);
}

function evaluateTask(options = {}) {
  const signals = taskSignals(options);
  const candidates = (options.catalog || []).map((skill) => scoreSkill(skill, signals))
    .filter((skill) => skill.score > 0).sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  const result = selectDecision(candidates, signals, options) || fallbackDecision(candidates, signals, options);
  return { ...result, taskEvidence: signals.taskEvidence, action: { ...signals.taskEvidence.action } };
}

function assertRunId(value) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value || "")) throw new Error("Invalid WL runId");
  return value;
}

function storage(options) {
  const expected = STORAGE[options.packageName];
  if (!expected || (options.storageDir && options.storageDir !== expected && options.storageDir !== LEGACY_STORAGE[options.packageName])) throw new Error("WL package storage must remain in its own namespace");
  const projectRoot = fs.realpathSync(path.resolve(options.projectRoot || process.cwd()));
  return { projectRoot, directory: path.join(projectRoot, expected), relative: expected };
}

function inspectAncestors(root, target) {
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("WL path escapes project root");
  let current = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error("WL evidence paths must not traverse symlinks");
  }
  return target;
}

function projectPath(root, relative) {
  if (typeof relative !== "string" || !relative) throw new Error("WL evidence path is required");
  return inspectAncestors(root, path.resolve(root, relative));
}

function insidePath(root,target) {
  const relative = path.relative(root,target);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

function ownDependencyRoot(root,packageName) {
  if(!Object.hasOwn(STORAGE,packageName || ''))throw new Error('WL read evidence escapes project root');
  const installed = fs.realpathSync(path.join(root,'node_modules',packageName));
  const manifest = fs.realpathSync(path.join(installed,'package.json'));
  if(!insidePath(installed,manifest))throw new Error('WL dependency metadata escapes its own package');
  const metadata = JSON.parse(fs.readFileSync(manifest,'utf8'));
  if(metadata.name !== packageName || typeof metadata.version !== 'string' || !metadata.version.trim())throw new Error('WL dependency identity is invalid');
  return installed;
}

function authorizeRead(root,requested,physical,packageName) {
  if(insidePath(root,physical))return root;
  // The executing package may live in an exact-version npx cache. Only this
  // module's own verified package is authorized, never an arbitrary caller root.
  const runtime = authorizedRuntime(physical, packageName);
  if (runtime) return runtime;
  const logical = path.join(root,'node_modules',packageName || '__unowned__');
  if(!insidePath(logical,requested))throw new Error('WL read evidence escapes project root');
  const dependency = ownDependencyRoot(root,packageName);
  if(!insidePath(dependency,physical))throw new Error('WL read evidence escapes its own dependency');
  return dependency;
}

function authorizedRuntime(physical, packageName) {
  const runtime = path.resolve(__dirname, "..");
  const metadataPath = path.join(runtime, "package.json");
  if (!insidePath(runtime, physical) || !fs.existsSync(metadataPath)) return null;
  const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  return Object.hasOwn(STORAGE, packageName || "") && metadata.name === packageName && typeof metadata.version === "string" ? runtime : null;
}

function readEvidencePath(root, relative,packageName) {
  if (typeof relative !== "string" || !relative) throw new Error("WL evidence path is required");
  const requested = path.resolve(root, relative);
  const lexical = path.relative(root, requested);
  if (!path.isAbsolute(relative) && (lexical.startsWith("..") || path.isAbsolute(lexical))) throw new Error("WL path escapes project root");
  let ancestor = requested;
  const suffix = [];
  while (!fs.existsSync(ancestor) && ancestor !== root) {
    suffix.unshift(path.basename(ancestor));
    ancestor = path.dirname(ancestor);
  }
  const physical = path.resolve(fs.realpathSync(ancestor), ...suffix);
  authorizeRead(root,requested,physical,packageName);
  return physical;
}

function captureReadEvidence(options, targets) {
  const root = fs.realpathSync(path.resolve(options.projectRoot || process.cwd()));
  const requested = strings(targets);
  const batches = [];let fileCount = 0;let bytes = 0;const seen = new Set();
  for(const target of requested){
    const physical = readEvidencePath(root,target,options.packageName);
    if(seen.has(physical))continue;
    seen.add(physical);
    const batch = readSnapshot(root,target,options.packageName,{maxFiles:1000 - fileCount,maxBytes:16 * 1024 * 1024 - bytes});
    batches.push(batch);fileCount += batch.files.length;bytes += batch.files.reduce((sum,file) => sum + file.bytes,0);
  }
  const snapshot = mergeReadSnapshots(batches);
  return { ...snapshot, targets: requested, resolution: "authorized-read-realpath" };
}

function readSnapshot(root,target,packageName,limits) {
  const physical = readEvidencePath(root,target,packageName);
  const base = authorizeRead(root,path.resolve(root,target),physical,packageName);
  const snapshot = captureSnapshot({projectRoot:base,targets:[path.relative(base,physical) || '.'],...limits});
  if(base !== root){
    const prefix = `node_modules/${packageName}/`;
    for(const item of [...snapshot.files,...snapshot.omitted])item.path = prefix + item.path;
  }
  return snapshot;
}

function mergeReadSnapshots(batches) {
  const files = [...new Map(batches.flatMap(batch => batch.files).map(file => [file.path,file])).values()].sort((left,right) => left.path.localeCompare(right.path));
  const omitted = batches.flatMap(batch => batch.omitted); let bytes = 0;
  const bounded = files.filter((file,index) => {
    if(index >= 1000 || bytes + file.bytes > 16 * 1024 * 1024){omitted.push({path:file.path,reason:'snapshot-budget'});return false;}
    bytes += file.bytes;return true;
  });
  return {files:bounded,omitted,complete:omitted.length === 0,sha256:digest(JSON.stringify({files:bounded,omitted}))};
}

function snapshotFile(root, target, state) {
  const relative = path.relative(root, target).split(path.sep).join("/");
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink()) { state.omitted.push({ path: relative, reason: "symlink" }); return; }
  if (stat.isDirectory()) {
    if (!state.skipInputDirectory?.(target)) snapshotDirectory(root, target, state);
    return;
  }
  if (!stat.isFile()) { state.omitted.push({ path: relative, reason: "not-file" }); return; }
  if (state.files.length >= state.maxFiles || state.bytes + stat.size > state.maxBytes) { state.omitted.push({ path: relative, reason: "snapshot-budget" }); return; }
  state.files.push({ path: relative, sha256: digest(fs.readFileSync(target)), bytes: stat.size });
  state.bytes += stat.size;
}

function snapshotDirectory(root, target, state) {
  const ignored = new Set(["node_modules", ".git", "coverage", "dist", ".env", ".npmrc"]);
  for (const entry of fs.readdirSync(target).sort()) {
    if (ignored.has(entry) || entry.startsWith(".env.") || entry === "env.local.json") continue;
    const relative = path.relative(root, path.join(target, entry)).split(path.sep).join("/");
    if (VOLATILE_STATE.has(relative)) continue;
    // Only recursive walks skip Maven output. An explicit target still wins.
    if (entry === "target" && fs.lstatSync(path.join(target, "pom.xml"), { throwIfNoEntry: false })?.isFile()
      && fs.lstatSync(path.join(target, entry)).isDirectory()) continue;
    snapshotFile(root, path.join(target, entry), state);
  }
}

function captureSnapshot(options = {}) {
  const root = fs.realpathSync(path.resolve(options.projectRoot || process.cwd()));
  const state = { files: [], omitted: [], bytes: 0, maxFiles: options.maxFiles ?? 1000, maxBytes: options.maxBytes ?? 16 * 1024 * 1024,
    skipInputDirectory: options.evidenceBoundary?.skipInputDirectory };
  for (const relative of strings(options.targets)) {
    const target = projectPath(root, relative);
    if (!fs.existsSync(target)) { state.omitted.push({ path: relative, reason: "missing" }); continue; }
    snapshotFile(root, target, state);
  }
  state.files = [...new Map(state.files.map((file) => [file.path, file])).values()].sort((left, right) => left.path.localeCompare(right.path));
  const complete = state.omitted.length === 0;
  return { targets: strings(options.targets), files: state.files, omitted: state.omitted, complete, sha256: digest(JSON.stringify({ files: state.files, omitted: state.omitted })) };
}

function runMetadata(options) {
  const location = storage(options);
  const runId = assertRunId(options.runId || process.env.WL_TASK_RUN_ID || crypto.randomUUID());
  return { recordVersion: RECORD_VERSION, packageName: options.packageName, packageVersion: options.packageVersion || "unknown", runId, location };
}

function appendRecord(options, record) {
  if (options.persist === false) return null;
  const location = storage(options);
  const directory = inspectAncestors(location.projectRoot, path.join(location.directory, assertRunId(record.runId)));
  fs.mkdirSync(directory, { recursive: true });
  inspectAncestors(location.projectRoot, directory);
  const name = `${Date.now()}-${assertRunId(record.eventId)}.json`;
  writeRecordFile(directory, name, record);
  return path.relative(location.projectRoot, path.join(directory, name)).split(path.sep).join("/");
}

function writeRecordFile(directory, name, record) {
  const temporary = path.join(directory, `.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, path.join(directory, name));
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function baseRecord(metadata, kind, invocation, evidenceBoundary) {
  previousTimestamp = Math.max(Date.now(), previousTimestamp + 1);
  return { recordVersion: RECORD_VERSION, kind, packageName: metadata.packageName, packageVersion: metadata.packageVersion, runId: metadata.runId, recordedAt: new Date(previousTimestamp).toISOString(), eventId: crypto.randomUUID(), ...(invocation ? { invocation } : {}), ...(evidenceBoundary ? { evidenceBoundary } : {}) };
}

// Stable logical step; eventId identifies a particular revision of its plan.
// A retry can replace its own revision, never a different target or obligation.
function stepIdentity(options, decision) {
  return digest(JSON.stringify([normalized(options.task), strings(options.targets).sort(),
    strings(decision.selectedSkills).sort(), strings(decision.requiredChecks).sort(),
    strings(decision.requiredRules).sort(), decision.profile, options.evidenceBoundary?.scope])).slice(0, 24);
}

function startTask(options) {
  const metadata = runMetadata(options);
  const selected = options.decision || evaluateTask(options);
  if (!DECISION_STATES.has(selected.status)) throw new Error("Unknown WL task decision status");
  const record = { ...baseRecord(metadata, "task-decision", mcpInvocation.getStore()), task: safeText(options.task), decision: selected, targets: strings(options.targets), inputSnapshot: captureSnapshot(options),
    ruleSnapshot: captureReadEvidence(options, [...strings(options.ruleFiles), ...strings(selected.requiredFiles)]),
    configSnapshot: contextSnapshot(options, "configFiles"), resourceOverrides: resourceOverrides(options, [...strings(options.ruleFiles), ...strings(selected.requiredFiles)]), executionStatus: "not-executed", validationStatus: "unverified" };
  record.stepId = stepIdentity(options, selected);
  if (options.evidenceBoundary?.scope) record.evidenceBoundary = { scope: options.evidenceBoundary.scope, planEventId: null };
  attachNotice(record, options);
  record.recordPath = appendRecord(options, record);
  return record;
}

function enforceCheckPermission(plan, options) {
  if (plan && options.readOnlyVerification && plan.decision.action?.checksAllowed === false
    && (plan.decision.action.mode !== "unspecified" || taskIntent.analyzeTask(plan.task).excluded.some(c => c.kind === "prohibited"))) {
    throw Object.assign(new Error("本步骤未授权运行检查。请先明确允许检查并重新建立任务。"), { code: "action-not-allowed" });
  }
}

function beginExecution(options) {
  const metadata = runMetadata(options);
  const scope = options.evidenceBoundary?.scope;
  const plan = latestPlan(allRecords({ ...options, runId: metadata.runId }));
  enforceCheckPermission(plan, options);
  const record = { ...baseRecord(metadata, "tool-started", mcpInvocation.getStore()), producer: { pid: process.pid }, tool: safeText(options.tool, 128), targets: strings(options.targets), executionStatus: "started", validationStatus: "unverified", inputSnapshot: captureSnapshot(options), ruleSnapshot: contextSnapshot(options, "ruleFiles"), configSnapshot: contextSnapshot(options, "configFiles"), resourceOverrides: resourceOverrides(options, options.ruleFiles) };
  if (plan?.stepId) Object.assign(record, { stepId: plan.stepId, planEventId: plan.eventId });
  if (scope) record.evidenceBoundary = { scope, planEventId: plan?.eventId ?? null };
  record.recordPath = appendRecord(options, record);
  return { options: { ...options, runId: metadata.runId }, metadata, startedAt: Date.now(), record };
}

function contextSnapshot(options, key) {
  return captureReadEvidence(options, strings(options[key]));
}

function normalizeCheck(check) {
  const status = check.status === "pass" ? "passed" : check.status === "fail" ? "failed" : check.status === "skip" ? "skipped" : check.status;
  if (!CHECK_STATES.has(status)) throw new Error(`Invalid WL check status: ${status}`);
  return { id: safeText(check.id || check.rule || "unknown", 160), status, reason: safeText(check.reason || check.message), evidencePaths: strings(check.evidencePaths),
    ...checkFindings(check) };
}

function checkFindings(check) {
  return {
    ...(["fatal", "error", "warning", "info"].includes(check.severity) ? { severity: check.severity } : {}),
    ...(Number.isSafeInteger(check.findingCount) && check.findingCount >= 0 ? { findingCount: check.findingCount } : {}),
    ...(check.suggestion ? { suggestion: safeText(check.suggestion) } : {}) };
}

function validationState(requested, checks, snapshot, changedDuringCheck) {
  if (checks.some((check) => check.status === "failed")) return "failed";
  if (requested === "failed") return "failed";
  if (requested !== "passed") return VALIDATION_STATES.has(requested) ? requested : "unverified";
  if (!checks.length || !snapshot.files.length) return "unverified";
  if (!snapshot.complete || changedDuringCheck || checks.some((check) => !["passed", "not-applicable"].includes(check.status))) return "partial";
  return applicableCheckState(checks);
}

function applicableCheckState(checks) {
  return checks.some((check) => check.status === "passed") ? "passed" : "not-applicable";
}

function checkedFileEvidence(options, files) {
  const root = fs.realpathSync(path.resolve(options.projectRoot || process.cwd()));
  const targets = strings(files);
  for (const target of targets) {
    const physical = readEvidencePath(root, target);
    if (!fs.existsSync(physical) || !fs.statSync(physical).isFile()) throw new Error("WL checkedFiles must name existing files actually checked, not directories");
  }
  return captureReadEvidence(options, targets);
}

function verificationCoverage(input, rules, config, checked) {
  return { ...input, complete: [input, rules, config, checked].every(snapshot => snapshot.complete) };
}

function receiptExitCode(result, validationStatus) {
  const reportedExitCode = Number.isInteger(result.exitCode) ? result.exitCode : 0;
  return reportedExitCode || (result.requireComplete === true && validationStatus !== "passed" ? 1 : 0);
}

function finishExecution(handle, result = {}) {
  const { options, metadata } = handle;
  const checks = (result.checks || []).map(normalizeCheck);
  const after = captureSnapshot(options);
  const ruleSnapshot = contextSnapshot(options, "ruleFiles");
  const configSnapshot = contextSnapshot(options, "configFiles");
  const resourceOverrideSnapshot = resourceOverrides(options, options.ruleFiles);
  const checkedSnapshot = checkedFileEvidence(options, result.checkedFiles);
  const changed = options.readOnlyVerification === true && [
    [after, handle.record.inputSnapshot], [ruleSnapshot, handle.record.ruleSnapshot], [configSnapshot, handle.record.configSnapshot],
    [resourceOverrideSnapshot, handle.record.resourceOverrides || resourceOverrideSnapshot],
  ].some(([current, before]) => current.sha256 !== before.sha256);
  const validationStatus = validationState(result.validationStatus, checks, verificationCoverage(after, ruleSnapshot, configSnapshot, checkedSnapshot), changed);
  const exitCode = receiptExitCode(result, validationStatus);
  const record = {
    ...baseRecord(metadata, "tool-finished", handle.record.invocation, handle.record.evidenceBoundary), executionId: handle.record.eventId, executionStartedAt: handle.record.recordedAt, tool: handle.record.tool, targets: handle.record.targets,
    ...(handle.record.stepId ? {stepId: handle.record.stepId, planEventId: handle.record.planEventId} : {}),
    executionStatus: exitCode === 0 ? "completed" : "failed", exitCode, durationMs: Date.now() - handle.startedAt,
    validationStatus, checks,
    checkedFiles: checkedSnapshot.files, checkedSnapshot, checkedScopeSource: Array.isArray(result.checkedFiles) ? "executor" : "unreported",
    summary: safeMetadata(result.summary || {}), inputSnapshot: after, inputBefore: handle.record.inputSnapshot,
    changedDuringCheck: changed, artifacts: captureSnapshot({ projectRoot: options.projectRoot, targets: result.artifacts || [] }).files,
    ruleSnapshot, configSnapshot, resourceOverrides: resourceOverrideSnapshot,
    errorCode: safeText(result.errorCode, 128),
  };
  record.recordPath = appendRecord(options, record);
  return record;
}

async function withExecution(options, fn) {
  const handle = beginExecution(options);
  try {
    const result = await fn();
    const attributes = options.summarize ? options.summarize(result) : {};
    return { result, receipt: finishExecution(handle, attributes), runId: handle.metadata.runId };
  } catch (error) {
    finishExecution(handle, { exitCode: 1, validationStatus: "unverified", errorCode: error.code || error.name });
    throw error;
  }
}

// Record a transport interruption only for starts created by this invocation.
// No rule, file coverage or successful business result is inferred.
function finishInterruptedExecutions(options, previousEventIds, processId, errorCode) {
  if (!Number.isInteger(processId) || processId <= 0) return 0;
  const records = allRecords(options).filter(record => record.runId === options.runId);
  const finished = new Set(records.filter(record => record.kind === "tool-finished").map(record => record.executionId));
  const pending = records.filter(record => record.kind === "tool-started" && record.producer?.pid === processId && !previousEventIds.has(record.eventId) && !finished.has(record.eventId));
  for (const record of pending) {
    const metadata = { packageName: options.packageName, packageVersion: options.packageVersion, runId: options.runId };
    finishExecution({ options: { ...options, targets: record.targets }, metadata, record, startedAt: Date.parse(record.recordedAt) },
      { exitCode: 1, validationStatus: "unverified", checks: [], checkedFiles: [], errorCode, summary: { source: "execution-transport", interrupted: true } });
  }
  return pending.length;
}

function readRecord(file, expectedPackage) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (data.recordVersion !== RECORD_VERSION || data.packageName !== expectedPackage) throw new Error("Unknown or foreign WL execution record");
  assertRunId(data.runId);
  return data;
}

function allRecords(options, eventId) {
  const location = storage(options);
  const locations = [{ ...location, directory: path.join(location.projectRoot, LEGACY_STORAGE[options.packageName]) }, location];
  const combined = locations.flatMap(item => {
    inspectAncestors(item.projectRoot, item.directory);
    if (!fs.existsSync(item.directory)) return [];
    const runIds = options.runId ? [assertRunId(options.runId)] : fs.readdirSync(item.directory).filter((name) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name));
    return runIds.flatMap(runId => recordsForRun(item, runId, options.packageName, eventId));
  });
  const records = [...new Map(combined.map(record => [record.eventId, record])).values()];
  return records.sort((left, right) => left.recordedAt.localeCompare(right.recordedAt) || left.eventId.localeCompare(right.eventId));
}

function recordsForRun(location, runId, packageName, eventId) {
  const directory = inspectAncestors(location.projectRoot, path.join(location.directory, runId));
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) return [];
  const names = fs.readdirSync(directory).filter((name) => name.endsWith(".json"));
  // Older receipts used unrelated UUIDs. Never trust the filename as evidence.
  const direct = eventId && names.find(name => name.endsWith(`-${eventId}.json`));
  return (direct ? [direct] : names).map((name) => {
    const file = inspectAncestors(location.projectRoot, path.join(directory, name));
    const record = readRecord(file, packageName);
    if (record.runId !== runId) throw new Error("WL record runId does not match its directory");
    return record;
  }).filter(record => !eventId || record.eventId === eventId);
}

function isFresh(record, options) {
  if (!record.inputSnapshot) return null;
  if (options.recordFresh?.(record, options) === false) return false;
  if (!overridesFresh(record.resourceOverrides, options)) return false;
  return snapshotsFresh([record.inputSnapshot, record.ruleSnapshot, record.configSnapshot, record.checkedSnapshot], options);
}

function resourceOverrides(options, targets) {
  const runtime = path.resolve(__dirname, "..");
  const files = path.join(runtime, "files");
  const paths = strings(targets).flatMap(target => {
    if (!path.isAbsolute(target) || !insidePath(runtime, target)) return [];
    const relative = path.relative(insidePath(files, target) ? files : runtime, target).split(path.sep).join("/");
    return relative.startsWith(".") || /^(?:skills|standards)\//.test(relative) ? [relative] : [];
  });
  return overrideState(options, paths);
}

function overrideState(options, targets) {
  const root = fs.realpathSync(path.resolve(options.projectRoot));
  const entries = strings(targets).map(relative => {
    const file = projectPath(root, relative);
    return [relative, fs.existsSync(file) ? fs.statSync(file).isDirectory() ? "directory" : "file" : "missing"];
  });
  return { targets: strings(targets), sha256: digest(JSON.stringify(entries)) };
}

function overridesFresh(snapshot, options) {
  return !snapshot || snapshot.sha256 === overrideState(options, snapshot.targets).sha256;
}

function snapshotsFresh(snapshots, options) {
  return snapshots.filter(Boolean).every((snapshot) => {
    try { return currentSnapshot(snapshot, options).sha256 === snapshot.sha256; }
    catch (error) {
      options.evidenceDiagnostics?.push({ code: "resource-evidence-unavailable", message: safeText(error.message) });
      return false;
    }
  });
}

function currentSnapshot(snapshot, options) {
  return ["project-internal-realpath","authorized-read-realpath"].includes(snapshot.resolution) ? captureReadEvidence(options, snapshot.targets)
    : captureSnapshot({ projectRoot: options.projectRoot, targets: snapshot.targets, evidenceBoundary: options.evidenceBoundary });
}

function requiredFileRules(plan) {
  if (!plan) return [];
  const ids = strings(plan.decision.requiredRules);
  if (plan.packageName === "@agile-team/wl-skills-ui" && plan.decision.requiredChecks?.includes("scan")) return ids.filter(id => /^R\d+$/.test(id));
  if (plan.packageName === "@agile-team/wl-skills-bd") return ids.filter(id => /^B\d+$/.test(id));
  return [];
}

function pendingChecks(plan, tools) {
  const performed = new Set(tools.flatMap((record) => (record.checks || []).filter((check) => ["passed", "failed", "not-applicable"].includes(check.status)).map((check) => check.id)));
  return strings([...(plan?.decision?.requiredChecks || []), ...requiredFileRules(plan)]).filter((id) => !performed.has(id));
}

function summarizeValidation(tools, pending, stale, unresolved) {
  if (stale) return "stale";
  if (tools.some((record) => record.validationStatus === "failed")) return "failed";
  if (!tools.length) return "unverified";
  if (pending.length || unresolved || tools.some((record) => ["partial", "unverified"].includes(record.validationStatus))) return "partial";
  return tools.some((record) => record.validationStatus === "passed") ? "passed" : "not-applicable";
}

function latestTask(options) { return latestPlan(allRecords(options)); }

function latestPlan(records) {
  return records.findLast(record => record.kind === "task-decision");
}

function planEvidenceMatches(plan, evidenceBoundary) {
  const scope = evidenceBoundary?.scope;
  return !scope || plan.evidenceBoundary?.scope === scope;
}

function unscopedAudit(boundary, plan) { return !boundary?.scope && plan?.evidenceBoundary?.scope; }

function scopeMismatch(plan, boundary) {
  return plan && !planEvidenceMatches(plan, boundary);
}

function currentRecords(records, plan, { evidenceBoundary }) {
  if (scopeMismatch(plan, evidenceBoundary)) return [plan];
  if (unscopedAudit(evidenceBoundary, plan)) return records;
  const scoped = records.filter(record => !evidenceBoundary?.scope || record.evidenceBoundary?.scope === evidenceBoundary.scope);
  if (!plan) return scoped.filter(record => !record.planEventId && !record.evidenceBoundary?.planEventId);
  const steps = new Map();
  for (const item of scoped) {
    if (item.kind === "task-decision") steps.set(item.stepId || item.eventId, item.eventId);
  }
  const active = new Set(steps.values());
  // A pre-step tool with no plan link remains readable history, never new coverage.
  return scoped.filter(item => active.has(item.kind === "task-decision" ? item.eventId : item.planEventId || item.evidenceBoundary?.planEventId));
}

function statusForRecords(records, options) {
  const plan = latestPlan(records);
  const observed = currentRecords(records, plan, options);
  const plans = observed.filter(record => record.kind === "task-decision");
  const history = observed.filter((record) => record.kind === "tool-finished");
  const tools = latestTools(history, options);
  const started = observed.filter((record) => record.kind === "tool-started");
  const historicalRecordsCount = records.length - observed.length;
  const failed = tools.some((record) => record.executionStatus === "failed");
  const executionStatus = executionState(failed, started, history);
  const current = validationContext(plans, tools, options, executionStatus);
  return attachNotice({
    recordVersion: RECORD_VERSION, packageName: options.packageName, ...lastRecordContext(observed.at(-1), options),
    ...planContext(plan), records, tools,
    ...(historicalRecordsCount ? { historicalRecordsCount } : {}),
    executionStatus,
    ...current, stages: { selected: plan ? plan.decision.status : "unverified", hostDiscovered: "unverified", contentLoaded: "unverified", toolsExecuted: history.length },
  }, options);
}

function validationContext(plans, tools, options, executionStatus) {
  const evidenceDiagnostics = [];
  options = { ...options, evidenceDiagnostics };
  const runtime = inspectRuntime(options.projectRoot,options);
  const outdatedChecker = ["mismatch","invalid"].includes(runtime.status) || Boolean(options.packageVersion) && [...tools, ...plans].some((record) => record.packageVersion !== options.packageVersion);
  const expired = new Set(tools.filter(record => isFresh(record, options) === false));
  const verifiers = tools.filter((record) => record.checks.length || record.validationStatus !== "unverified");
  const steps = plans.map(plan => {
    const own = verifiers.filter(tool => (tool.planEventId || tool.evidenceBoundary?.planEventId) === plan.eventId);
    const scopeGaps = uncoveredScope(plan, own, options);
    const pending = strings([...pendingChecks(plan, own), ...scopeGaps.flatMap(gap => gap.missingRules || [])]);
    const unresolved = ["gap", "ambiguous", "needs-context"].includes(plan.decision.status);
    const planStale = !planInputsFresh(plan, options);
    const stale = outdatedChecker || planStale || own.some(tool => expired.has(tool));
    return { stepId: plan.stepId || plan.eventId, planEventId: plan.eventId, task: plan.task, targets: plan.targets,
      skills: strings(plan.decision.selectedSkills), pendingChecks: pending, scopeGaps, planStale, unresolved,
      validationStatus: summarizeValidation(own, pending, stale, unresolved || scopeGaps.length > 0 || ambiguousExecutionOrder(own, options)) };
  });
  const pending = strings(steps.flatMap(step => step.pendingChecks));
  const scopeGaps = steps.flatMap(step => step.scopeGaps);
  const planStale = steps.some(step => step.planStale);
  const stale = outdatedChecker || planStale || expired.size > 0;
  const unresolvedDecision = steps.some(step => step.unresolved);
  const executionOrderUnverified = ambiguousExecutionOrder(tools, options);
  const incomplete = unresolvedDecision || scopeGaps.length > 0 || executionOrderUnverified || executionStatus !== "completed"
    || steps.some(step => step.validationStatus === "unverified");
  return { validationStatus: summarizeValidation(verifiers, pending, stale, incomplete), pendingChecks: pending, taskSteps: steps,
    stale, outdatedChecker, planStale, scopeGaps, unresolvedDecision, executionOrderUnverified, runtime, evidenceDiagnostics };
}

function planIdentityFresh(plan, options) {
  if (!planEvidenceMatches(plan, options.evidenceBoundary)) return false;
  const recordedRoot = plan.decision.scope?.projectRoot || plan.notice?.projectRoot;
  if (recordedRoot) {
    try { if (fs.realpathSync(recordedRoot) !== fs.realpathSync(options.projectRoot || process.cwd())) return false; }
    catch { return false; }
  }
  return true;
}
function planInputsFresh(plan, options) {
  if (!planIdentityFresh(plan, options)) return false;
  if (!overridesFresh(plan.resourceOverrides, options)) return false;
  if(plan.decision.action?.mode === 'inspect' && !snapshotsFresh([plan.inputSnapshot],options))return false;
  if (!snapshotsFresh([plan.ruleSnapshot, plan.configSnapshot], options)) return false;
  if (!plan.decision.scope?.fingerprint) return true;
  const current = projectScope.resolveScope({ projectRoot: options.projectRoot, packageName: options.packageName, targets: plan.targets });
  return current.scope.fingerprint === plan.decision.scope.fingerprint;
}

function coverageByFile(tools, rules) {
  const checked = new Map();
  for (const record of tools) {
    if (!record.checks.length) continue;
    const ids = record.checks.filter(check => ["passed","failed","not-applicable"].includes(check.status)).map(check => check.id);
    for (const file of record.checkedFiles || []) {
      if (!checked.has(file.path)) checked.set(file.path, new Set());
      if (rules.length) for (const id of ids) checked.get(file.path).add(id);
    }
  }
  return checked;
}

function coverageGaps(current, relevant, checked, rules, options, plan) {
  const gaps = [];
  for (const file of current.files.filter(relevant)) {
    const seen = checked.get(file.path);
    if (!seen) gaps.push({ path: file.path, reason: "task-target-not-checked" });
    else {
      const missingRules = rules.filter(id => !seen.has(id) && options.scopeRuleRelevant?.(file.path, id, plan) !== false);
      if (missingRules.length) gaps.push({ path: file.path, reason: "task-rules-not-checked", missingRules });
    }
  }
  return [...gaps, ...current.omitted];
}

function uncoveredScope(plan, tools, options) {
  if (!plan) return [];
  const root = fs.realpathSync(path.resolve(options.projectRoot || process.cwd()));
  const rulePaths = new Set([...(plan.ruleSnapshot?.targets || []), ...strings(plan.decision.requiredFiles)].map((target) => {
    try { return readEvidencePath(root, target, options.packageName); }
    catch { return null; } // Old executor caches are never authorized by history.
  }).filter(Boolean));
  const targets = plan.targets.filter((target) => !rulePaths.has(readEvidencePath(root, target)));
  if (!targets.length) return [];
  const current = captureSnapshot({ projectRoot: root, targets, evidenceBoundary: options.evidenceBoundary });
  const rules = requiredFileRules(plan);
  const checked = coverageByFile(tools, rules);
  const relevant = typeof options.scopeFileRelevant === "function" ? file => options.scopeFileRelevant(file.path, plan) : () => true;
  return coverageGaps(current, relevant, checked, rules, options, plan);
}

function planContext(plan) {
  if (!plan) return { task: null, decision: null, gaps: [] };
  return { task: plan.task, decision: plan.decision, targets: plan.targets, gaps: plan.decision.gaps || [] };
}

function lastRecordContext(latest, options) {
  if (!latest) return { runId: options.runId || null, recordedAt: null };
  return { runId: latest.runId, recordedAt: latest.recordedAt };
}

function executionState(failed, started, history) {
  if (failed) return "failed";
  if (started.some((record) => !history.some((finished) => finished.executionId === record.eventId))) return "running";
  return history.length ? "completed" : "not-executed";
}

function currentToolKey(record, options) {
  const key = options.currentToolKey?.(record) || record.tool + ":" + JSON.stringify(record.targets);
  return (record.planEventId || "") + ":" + key;
}

function decisiveCheck(check, verifiedAbsences) {
  // Absence must be established by the checker from the current source.
  // A generic not-applicable (including a suppressed error) is insufficient.
  return ["passed","failed"].includes(check.status)
    || (check.status === "not-applicable" && verifiedAbsences?.has(check.id));
}

// A skipped or exempted rule must not erase a previous failure. It can
// replace an older skip of the same kind when a full check is repeated.
function keepCheck(byRule, check, files, time, verifiedAbsences) {
  if (!byRule.has(check.id)) byRule.set(check.id, new Map());
  const newer = byRule.get(check.id);
  const decisive = decisiveCheck(check, verifiedAbsences);
  let active = false;
  for (const file of files) {
    const previous = newer.get(file);
    if (!previous || previous.time === time || (!previous.decisive && previous.status !== check.status)) active = true;
    if (!previous || (!previous.decisive && decisive)) newer.set(file, {time, decisive, status:check.status});
  }
  return active;
}

function mergeRuleRuns(history, latest, options) {
  // Partial rule runs are independent. Retain older checks not superseded by
  // newer evidence for the same rule and every previously covered file.
  const scans = history.filter(record => record.checks?.some(check => /^(?:R|B)\d+$/.test(check.id)));
  if (scans.length < 2) return latest;
  const scanSet = new Set(scans);
  const kept = latest.filter(record => !scanSet.has(record));
  const coverage = new Map();
  for (const record of scans.sort((a,b) => executionOrder(b).localeCompare(executionOrder(a)))) {
    const key = currentToolKey(record, options);
    const files = (record.checkedFiles || []).map(file => file.path);
    if (!coverage.has(key)) coverage.set(key, new Map());
    const byRule = coverage.get(key);
    const verified = options.verifiedAbsences?.(record);
    const remaining = record.checks.filter(check => keepCheck(byRule, check, files.length ? files : ["*"], executionOrder(record), verified));
    if (remaining.length === record.checks.length) kept.push(record);
    else if (remaining.length) {
      const wasRuleFailure = record.checks.some(check => check.status === "failed");
      const state = wasRuleFailure ? validationState("passed", remaining, record.inputSnapshot, record.changedDuringCheck) : record.validationStatus;
      kept.push({ ...record, checks: remaining, validationStatus: state });
    }
  }
  return kept.sort((a,b) => executionOrder(a).localeCompare(executionOrder(b)));
}

function latestTools(history, options) {
  const result = new Map();
  for (const record of history) {
    const key = currentToolKey(record, options);
    const previous = result.get(key);
    if (!previous || executionOrder(record) > executionOrder(previous[0])) result.set(key, [record]);
    else if (executionOrder(record) === executionOrder(previous[0])) previous.push(record);
  }
  const latest = [...result.values()].flat();
  return mergeRuleRuns(history, latest, options);
}

function ambiguousExecutionOrder(tools, options) {
  const keys = tools.map((record) => currentToolKey(record, options) + ":" + executionOrder(record));
  return new Set(keys).size !== keys.length;
}

function executionOrder(record) {
  return record.executionStartedAt || record.recordedAt;
}

// An immutable event is not a fresh status. Do not evaluate it with today's
// profile, re-run checks or infer an implicit "latest" run.
function readEvent(options) {
  const { runId, eventId, packageName } = options;
  if (typeof runId !== "string" || typeof eventId !== "string" || !runId || !eventId) {
    throw new Error("读取单条历史记录需要明确提供 runId 和 eventId。");
  }
  assertRunId(runId);
  assertRunId(eventId);
  const [record] = allRecords(options, eventId);
  if (!record) throw new Error("本项目、本包的指定任务中找不到该事件，请核对 runId 和 eventId。");
  const { packageVersion, decision, tool, recordedAt } = record;
  const subject = tool || strings(decision?.selectedSkills).join("、") || record.kind;
  const notice = {
    schemaVersion: 1, packageName, packageVersion, runId, decision: "history",
    skills: strings(decision?.selectedSkills), rules: [], requiredChecks: [],
    executionStatus: "not-executed", validationStatus: "unverified", displayEvidence: "unverified",
    summary: `历史记录 ${packageName}@${packageVersion} · ${recordedAt} · ${summaryValue(subject, 128)}\nrunId=${runId} eventId=${eventId}。仅查看当时的证据，未重新验证当前项目。查看当前结果请只传 runId。`,
  };
  return { packageName, packageVersion, runId, eventId, historyOnly: true, ready: false, notice, records: [record] };
}

function readStatus(options) {
  const records = allRecords(options);
  const runId = options.runId || records.at(-1)?.runId;
  return { ...statusForRecords(records.filter((record) => record.runId === runId), { ...options, runId }), currentScope: projectScope.resolveScope({ projectRoot: options.projectRoot, packageName: options.packageName }).scope };
}

function listGaps(options) {
  const grouped = new Map();
  for (const record of allRecords(options).filter((item) => item.kind === "task-decision")) {
    for (const gap of record.decision.gaps || []) {
      const id = digest(JSON.stringify({ packageName: options.packageName, reason: gap.reason, task: normalized(record.task) })).slice(0, 16);
      const previous = grouped.get(id);
      grouped.set(id, { id, packageName: options.packageName, reason: safeText(gap.reason), suggestion: safeText(gap.suggestion), task: record.task, occurrences: (previous?.occurrences || 0) + 1, lastSeen: record.recordedAt, runId: record.runId, status: "proposed" });
    }
  }
  return [...grouped.values()];
}

function inspectHostFile(root, relative, maximum,packageName) {
  const file = readEvidencePath(root, relative,packageName);
  if (!fs.existsSync(file)) return { path: relative, status: "missing" };
  const stat = fs.statSync(file);
  return { path: relative, status: stat.isFile() ? "present" : "not-file", bytes: stat.size, oversized: stat.size > maximum, sha256: stat.isFile() ? digest(fs.readFileSync(file)) : null };
}

function gatewayBlockScalar(lines) {
  const body = [];
  for (const line of lines) {
    if (line && !/^\s/.test(line)) break;
    body.push(line.trim());
  }
  return body.join(" ").trim();
}

function gatewayQuotedScalar(value) {
  if (value.startsWith("'")) {
    const quoted = value.match(/^'((?:[^']|'')*)'\s*(?:#.*)?$/);
    return quoted ? quoted[1].replace(/''/g, "'") : null;
  }
  const quoted = value.match(/^("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/);
  try { return quoted ? JSON.parse(quoted[1]) : null; } catch { return null; }
}

function gatewayScalar(value, followingLines) {
  if (/^[>|][+-]?(?:\s+#.*)?$/.test(value)) return gatewayBlockScalar(followingLines);
  if (value.startsWith('"') || value.startsWith("'")) return gatewayQuotedScalar(value);
  const parsed = value.replace(/\s+#.*$/, "").trim();
  if (/^(?:null|true|false|~|[-+]?\d+(?:\.\d+)?)$/i.test(parsed) || "[]{}&*!|>@`".includes(parsed.charAt(0)) || /:\s/.test(parsed)) return null;
  return parsed;
}

function gatewayField(lines, field) {
  const matches = lines.map((line, index) => ({ match: line.match(new RegExp(`^${field}:\\s*(.*)$`)), index })).filter(item => item.match);
  if (matches.length !== 1) return { reason: `${field}-missing-or-duplicate` };
  const { match, index } = matches[0];
  const parsed = gatewayScalar(match[1].trim(), lines.slice(index + 1));
  return typeof parsed === "string" && parsed.trim() ? { value: parsed } : { reason: `${field}-must-be-nonempty-string` };
}

function gatewayFrontmatter(text, packageName, limits = {}) {
  const header = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!header) return { valid: false, reason: "missing-frontmatter", validation: "required-string-fields" };
  const lines = header[1].split(/\r?\n/), fields = {};
  for (const field of ["name", "description"]) {
    const result = gatewayField(lines, field);
    if (result.reason) return { valid: false, reason: result.reason, validation: "required-string-fields" };
    fields[field] = result.value;
  }
  const expectedName = packageName.replace(/^@agile-team\//, "");
  if (limits.descriptionMaxChars && fields.description.length > limits.descriptionMaxChars) return { valid: false, name: fields.name, reason: "description-exceeds-host-limit", descriptionChars: fields.description.length, maximum: limits.descriptionMaxChars, validation: "required-string-fields-and-host-limits" };
  return { valid: fields.name === expectedName, name: fields.name, description: fields.description,
    descriptionChars: fields.description.length, metadataPreview: fields.description.slice(0, limits.metadataDescriptionMaxChars || fields.description.length),
    reason: fields.name === expectedName ? null : "skill-name-mismatch", validation: "required-string-fields" };
}

function installedManifestPath(root, packageName) {
  const key = (packageName || "").replace("@agile-team/wl-skills-", "");
  const compact = `.wl-skills/state/${key}/manifest.json`;
  const legacy = { kit: ".wl-skills-manifest.json", design: ".wl-skills-design/state.json", test: ".wl-skills-test/manifest.json" }[key] || `.wl-skills-${key}-manifest.json`;
  return fs.existsSync(path.join(root, compact)) ? compact : legacy;
}

function gatewayRecordIntegrity(record, content, packageName, manifestPath) {
  const expectedHash = typeof record === "string" ? record : record.installedHash || record.hash;
  if (typeof expectedHash !== "string" || !/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/i.test(expectedHash)) return { status: "invalid", manifestPath, reason: "invalid-installed-hash" };
  const algorithm = expectedHash.length === 32 ? "md5" : "sha256";
  // BD owns normalized text hashes; the other packages own exact bytes.
  const input = packageName === "@agile-team/wl-skills-bd" ? content.replace(/\r\n/g, "\n") : content;
  const actualHash = crypto.createHash(algorithm).update(input).digest("hex");
  return { status: actualHash === expectedHash.toLowerCase() ? record.kind === "reference" ? "reference" : "verified" : "modified", manifestPath, algorithm, expectedHash, actualHash };
}

function gatewayOwnership(root, relative, content, packageName) {
  const manifestPath = installedManifestPath(root, packageName);
  const file = readEvidencePath(root, manifestPath, packageName);
  if (!fs.existsSync(file)) return { status: "untracked", manifestPath };
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (state.package && state.package !== packageName) return { status: "invalid", manifestPath, reason: "manifest-package-mismatch" };
    const record = Array.isArray(state.files) ? state.files.find(item => item.path === relative) : state.files?.[relative];
    if (!record) return { status: "untracked", manifestPath };
    return gatewayRecordIntegrity(record, content, packageName, manifestPath);
  } catch (error) { return { status: "invalid", manifestPath, reason: `unreadable-manifest: ${safeText(error.message)}` }; }
}

function inspectHostGateway(root, relative, packageName, limits) {
  const result = inspectHostFile(root, relative, Infinity, packageName);
  if (result.status !== "present") return result;
  const content = fs.readFileSync(readEvidencePath(root, relative, packageName), "utf8");
  const frontmatter = gatewayFrontmatter(content, packageName, limits);
  const ownership = gatewayOwnership(root, relative, content, packageName);
  const status = !frontmatter.valid || ownership.status === "invalid" ? "invalid" : ["modified", "untracked"].includes(ownership.status) ? ownership.status : "present";
  return { ...result, status, frontmatter, ownership };
}

function discoveryCoverage(root, profile) {
  const restrictionFor = projectSkillPolicy(root, profile);
  const packages = Object.keys(projectScope.MANIFESTS).map(key => {
    const packageName = `@agile-team/wl-skills-${key}`;
    try {
      const candidate = resolveHostProfile(profile.hostId || profile.requested, packageName);
      const entries = candidate.gatewayPaths.map(relative => inspectHostGateway(root, relative, packageName, candidate.discoveryRules || {}));
      const runtime = inspectRuntime(root, { packageName });
      const {scope} = projectScope.resolveScope({ projectRoot: root, packageName });
      const installed = Boolean(runtime.distributedVersion || runtime.localVersion || runtime.declaredVersion || scope.adopted);
      const restriction = restrictionFor("wl-skills-" + key);
      return { key, packageName, installed, adopted: scope.adopted, scopeStatus: scope.status, scopeReason: scope.reason, restriction,
        distributedVersion: runtime.distributedVersion, localVersion: runtime.localVersion, declaredVersion: runtime.declaredVersion,
        discoverableCandidate: entries.some(entry => entry.frontmatter?.valid === true),
        entryStatus: coverageEntryStatus(entries, restriction), entries };
    } catch (error) { return { key, packageName, entryStatus: "unverified", reason: safeText(error.message), entries: [] }; }
  });
  return { evidenceLevel: "current-project-static-files", scope: "current-project-host-roots-only", recursive: false,
    hostDiscovery: "unverified", hostConfigurationObserved: false, packages,
    availableEntries: packages.filter(item => item.discoverableCandidate).map(item => item.key),
    readyEntries: packages.filter(item => item.entryStatus === "present").map(item => item.key),
    needsReview: packages.filter(item => item.entryStatus === "needs-review").map(item => item.key),
    installedWithoutEntry: packages.filter(item => item.installed && item.entryStatus === "missing").map(item => item.key),
    notInstalled: packages.filter(item => item.installed === false && item.entryStatus === "missing").map(item => item.key),
    note: "只列当前项目各包的安装与入口条件；未接入的包不会自动安装。父目录、用户级目录、宿主配置中的附加目录及当前会话实际列表需另行核验。" };
}

function coverageEntryStatus(entries, restriction) {
  if (entries.some(entry => ["invalid", "modified", "untracked"].includes(entry.status))) return "needs-review";
  if (!entries.some(entry => entry.status === "present")) return "missing";
  return restriction ? "needs-review" : "present";
}

function installedMcpManifest(root, packageName) {
  try {
    const file = path.join(root, installedManifestPath(root, packageName));
    if (fs.realpathSync(file) !== file) return {};
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) return {};
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    if (manifest.package && manifest.package !== packageName) return {};
    return manifest;
  } catch { return {}; }
}

function mcpStatus(profile, actual, requested) {
  if (profile.status !== "known") return "needs-host";
  if (["not-provided", "unsupported-manual"].includes(actual)) return actual;
  return requested ? actual : "not-requested";
}

function inspectMcpConfiguration(root, files, profile, packageName) {
  try {
    const recorded = installedMcpManifest(root, packageName);
    const policy = resolveIntegration({ projectRoot: root, recorded, packageKey: packageName.replace("@agile-team/wl-skills-", "") });
    const requested = selectedMcpHosts(policy).includes(profile.hostId);
    const actual = require("./mcp-config.cjs").inspectMcpConfiguration({ projectRoot: root, packageName, host: profile.hostId || profile.requested,
      previous: recorded.managedMcp?.layoutVersion === 1 ? recorded.managedMcp.records ?? {} : {} });
    const status = mcpStatus(profile, actual.status, requested);
    if (!requested) delete actual.manual;
    return { ...actual, requested, status, configurationStatus: actual.status, configPath: policy.configPath, candidateFiles: files.map(file => file.path),
      excludedByScope: policy.mcp && status === "not-requested" };
  } catch (error) { return { requested: null, status: "invalid-project-config", contentsInspected: false, connection: "unverified", reason: safeText(error.message) }; }
}

function inspectInstructionEntry(root, relative, limit, packageName) {
  const entry = inspectHostFile(root, relative, limit, packageName);
  if (entry.status !== "present" || entry.oversized) return { ...entry, packageGuidance: "unverified" };
  const content = fs.readFileSync(readEvidencePath(root, relative, packageName), "utf8");
  const name = packageName.replace(/^@agile-team\//, "");
  const begin = `<!-- ${name}:begin -->`;
  const end = `<!-- ${name}:end -->`;
  const offset = content.indexOf(begin);
  const closing = content.indexOf(end, offset + begin.length);
  if (offset !== -1 && closing !== -1 && content.slice(offset + begin.length, closing).trim()) return { ...entry, packageGuidance: "managed-block" };
  const linked = content.split(/\r?\n/).some(line => line.includes(`/skills/${name}/SKILL.md`) || (line.includes(packageName) && /\btask\b/.test(line)));
  return { ...entry, packageGuidance: linked ? "explicit-reference" : "unverified" };
}

// Read-only hints for an aggregate directory. Never use children as the
// current project's skills, and never launch a child project's executable.
function childProjectHints(root, profile) {
  const projects = [];
  const ignored = new Set(["node_modules", "dist", "target", "coverage", "build", "vendor"]);
  let scanned = 0;
  for (const entry of fs.readdirSync(root, {withFileTypes:true})) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || ignored.has(entry.name)) continue;
    if (++scanned > 100 || projects.length >= 24) return { projects, truncated: true };
    const child = path.join(root, entry.name);
    if (!["package.json","pom.xml",".wl-skills-scope.json"].some(file => fs.existsSync(path.join(child,file)))) continue;
    try {
      const packages = discoveryCoverage(child, profile).packages.filter(item => item.installed && item.scopeStatus === "applicable").map(item => {
        const host = resolveHostProfile(profile.hostId || profile.requested, item.packageName);
        const mcp = inspectMcpConfiguration(child, [], host, item.packageName);
        return { key:item.key, entry:item.entryStatus, runtime:item.localVersion, manifest:item.distributedVersion,
          version:inspectRuntime(child, {packageName:item.packageName}).status, mcp:mcp.status, connection:"unverified" };
      });
      if (packages.length) projects.push({ directory: entry.name, packages });
    } catch { projects.push({ directory: entry.name, packages: [], status: "unverified" }); }
  }
  return { projects, truncated: false };
}

function addChildProjects(report, scope, root, profile) {
  if (scope.status !== "applicable" && ["workspace-project-type-needs-context","package-not-adopted-in-target-project","workspace-root"].includes(scope.reason)) {
    report.childProjects = childProjectHints(root, profile);
  }
}

function skillSettingsValid(skills) {
  if (!skills || typeof skills !== "object" || Array.isArray(skills)) return false;
  if (skills.enabled !== undefined && typeof skills.enabled !== "boolean") return false;
  return skills.disabled === undefined || (Array.isArray(skills.disabled) && skills.disabled.every(id => typeof id === "string"));
}

function skillRestriction(skills, name) {
  if (skills.enabled !== false && !skills.disabled?.includes(name)) return null;
  return { code: "project-skill-disabled", message: `Gemini 项目设置已停用${skills.enabled === false ? "技能" : name}。请先核对团队要求，重新安装不会修改此设置。` };
}

// Only inspect project overrides. Never start a CLI to diagnose its skills:
// even listing skills can start every MCP that a trusted project configured.
function projectSkillPolicy(root, profile) {
  const unrestricted = () => null;
  if (profile.hostId !== "gemini") return unrestricted;
  const invalid = () => ({ code: "review-skill-settings", message: "请检查 .gemini/settings.json 中的技能配置，当前无法确认是否启用。" });
  try {
    const relative = profile.mcpConfigFiles[0];
    const file = readEvidencePath(root, relative);
    if (!fs.existsSync(file)) return unrestricted;
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) return invalid;
    const { skills } = require("./mcp-config-format.cjs").document(fs.readFileSync(file, "utf8"), "jsonc", relative);
    if (skills === undefined) return unrestricted;
    return skillSettingsValid(skills) ? name => skillRestriction(skills, name) : invalid;
  } catch { return invalid; }
}

function primaryGateway(gateways, root, options, hostId) {
  // TRAE resolves its own same-name skill first, even when that skill is user-owned.
  if (hostId === "trae" && gateways[0].status !== "missing") return gateways[0];
  if (gateways.length) return gateways.find(item => item.status === "present") || gateways.find(item => item.status !== "missing") || gateways[0];
  if (options.gatewayPath && (!options.host || options.host === "unspecified")) return inspectHostFile(root, options.gatewayPath, Infinity, options.packageName);
  return null;
}
function guidanceStatus(profile, entries) {
  if (profile.status !== "known") return "unverified";
  if (entries.some(entry => entry.packageGuidance !== "unverified")) return "ready";
  return profile.entryFiles.length ? "incomplete" : "optional";
}
function doctorHost(options) {
  const root = fs.realpathSync(path.resolve(options.projectRoot || process.cwd()));
  const { scope } = projectScope.resolveScope({ projectRoot: root, packageName: options.packageName });
  const profile = resolveHostProfile(options.host, options.packageName);
  const maximum = options.maxInstructionBytes || 32768;
  const inspect = (relative, limit) => inspectHostFile(root, relative, limit, options.packageName);
  const entries = [...profile.entryFiles, ...(profile.optionalEntryFiles || [])].map((relative) => inspectInstructionEntry(root, relative, maximum, options.packageName));
  const gateways = profile.gatewayPaths.map((relative) => inspectHostGateway(root, relative, options.packageName, profile.discoveryRules || {}));
  const mcpConfigs = profile.mcpConfigFiles.map((relative) => inspect(relative, Infinity));
  const mcpConfiguration = inspectMcpConfiguration(root, mcpConfigs, profile, options.packageName);
  const skills = strings(options.skillPaths).map((relative) => inspectHostFile(root, relative, Infinity,options.packageName));
  const gateway = primaryGateway(gateways, root, options, profile.hostId);
  const warnings = entries.filter((entry) => entry.oversized).map((entry) => `${entry.path} 超过 ${maximum} 字节参考预算；请核对宿主实际配置与内容加载范围`);
  const runtime = inspectRuntime(root, options);
  const coverage = discoveryCoverage(root, profile);
  warnings.push(...runtime.warnings);
  const instructionReadiness = guidanceStatus(profile, entries);
  if (scope.status === "applicable" && instructionReadiness === "incomplete") warnings.push("项目规则中未核实本包任务引导；仍可检查原生技能列表并显式选择。");
  const report = { recordVersion: RECORD_VERSION, packageName: options.packageName, packageVersion: options.packageVersion, host: options.host || "unspecified", hostId: profile.hostId, hostProfile: profile, projectRoot: root, scope, entries, skills, gateway, gateways, discoveryCoverage: coverage, mcpConfigs, mcpConfiguration, runtime, entryReadiness: hostEntryReadiness(scope, profile, gateways, skills, runtime), instructionReadiness, hostDiscovery: "unverified", mcpConnection: "unverified", contentLoaded: "unverified", launchCwd: "unverified", warnings, instructionBudgetSource: "reference-default-not-observed-host-config" };
  const restriction = coverage.packages.find(item => item.packageName === options.packageName)?.restriction;
  if (restriction && scope.status === "applicable") {
    report.entryReadiness = "incomplete";
    report.skillRestriction = restriction;
    warnings.push(restriction.message);
  }
  addChildProjects(report, scope, root, profile);
  report.nextActions = hostNextActions(report);
  warnings.push(...report.nextActions.filter((action) => action.code === "duplicate-host-gateway").map((action) => `${action.code}：${action.message}`));
  report.summary = hostSummary(report);
  return report;
}

function hostEntryReadiness(scope, profile, gateways, skills, runtime) {
  if (scope.status !== "applicable") return scope.status;
  if (profile.status !== "known") return profile.status;
  return hostReady(gateways, skills, runtime) ? "ready" : "incomplete";
}

function hostReady(gateways, skills, runtime) {
  return gateways.some((gateway) => gateway.status === "present") && gateways.every((gateway) => !["invalid", "modified", "untracked"].includes(gateway.status)) && skills.length > 0 && skills.every((skill) => skill.status === "present") && ["aligned", "unverified"].includes(runtime.status);
}

function duplicateHostGatewayActions(report) {
  const reason = {
    gemini: "Gemini CLI 同级优先使用 .agents/skills，另一个同名入口可能被遮蔽。",
    zcode: "ZCode 的多个候选入口声明同名技能，当前会话是否重复加载仍未验证。",
    trae: "TRAE 优先使用 .trae/skills 中的同名技能，可能覆盖本包的共享入口。",
  }[report.hostId];
  if (!reason) return [];
  const files = report.gateways.filter((file) => file.frontmatter?.valid).map((file) => file.path);
  if (files.length < 2) return [];
  return [{ code: "duplicate-host-gateway", message: reason + "请核对实际来源并保留一个入口，诊断不会自动删除用户内容。", files }];
}

function mcpUpdateAction(report) {
  const disabled = report.mcpConfiguration.status === "not-requested";
  const action = disabled ? "项目已保存关闭 MCP 自动配置的设置。需要恢复时执行本包 update --mcp。" : "缺少本包的 MCP 服务配置。运行本包 update 即可补齐。";
  const confirm = report.packageName === "@agile-team/wl-skills-bd" ? "预览后用原参数加 --confirm --plan-hash <planHash> 确认写入。" : "";
  return { code: disabled ? "optional-mcp" : "configure-selected-host-mcp", files: report.mcpConfiguration.files,
    message: action + confirm + "更新后重载客户端并核对工具列表。", ...localCommand(report, "update", disabled ? ["--mcp"] : []) };
}

function mcpConfigurationActions(report) {
  if (report.mcpConfiguration.excludedByScope) return [{ code: "mcp-out-of-scope", message: "该宿主不在本包的 MCP 启用范围。可使用本地 CLI。如需调整，请核对项目和本包的 hosts 与 mcpHosts。" }];
  if (report.mcpConfiguration.status === "managed-project-relocated") return [managedMcpRepairAction(report)];
  if (["not-requested", "missing", "missing-server"].includes(report.mcpConfiguration.status)) return [mcpUpdateAction(report)];
  if (report.mcpConfiguration.status === "unsupported-manual") {
    if (!report.mcpConfiguration.requested) return [];
    if (!report.mcpConfiguration.manual) return [{ code: "install-local-mcp-runtime", message: "当前项目未找到匹配的 MCP 执行器。先核对本包安装路径，再在客户端配置服务。" }];
    return [{ code: "configure-host-mcp-manually", message: "可直接使用本包 CLI。需要 MCP 时，请在客户端按示例添加本地服务，核对项目范围和连接状态。本包不会改写全局设置。" }];
  }
  if (report.mcpConfiguration.status === "runtime-missing") return [{ code: "install-local-mcp-runtime", message: "本包 MCP 配置已检查，但本地执行器缺失或身份不符；先在本项目安装对应 npm 包，再验证连接。", files: report.mcpConfiguration.files }];
  if (["invalid", "different-launch", "ambiguous", "disabled"].includes(report.mcpConfiguration.status)) return [{ code: "review-host-mcp-configuration", message: "本包服务配置存在语法、启动目标、启用状态或多配置冲突；请核对诊断并保留需要的自定义设置，再验证连接。", files: report.mcpConfiguration.files }];
  if (report.mcpConfiguration.status === "invalid-project-config") return [{ code: "review-mcp-project-config", message: "项目接入配置不可读，MCP 请求状态未确认；先修复配置再诊断。" }];
  return [];
}

function managedMcpRepairAction(report) {
  const { files, relocation } = report.mcpConfiguration;
  const command = ["mismatch", "invalid"].includes(report.runtime.status)
    ? { commandHint: "先对齐项目的本包版本，再用本地 CLI 预览修复。" }
    : localCommand(report, "update", ["--dry-run"]);
  const approval = report.packageName === "@agile-team/wl-skills-bd"
    ? "审阅后使用同一预览的 planHash，携带 --confirm --plan-hash <planHash> 更新。"
    : "审阅后去掉 --dry-run 更新。";
  return { code: "repair-relocated-project-mcp", files,
    message: `受管 MCP 服务仍指向旧项目位置 ${safeText(relocation.previousProjectRoot)}。请在当前项目预览本包更新。${approval}随后重载宿主，核对连接和工具列表。`,
    ...command };
}

function standaloneRouteActions(report) {
  if (["mismatch", "invalid"].includes(report.runtime.status)) return [];
  const route = localTaskCommand(report, "route", "<任务描述>");
  return [{ code: "try-standalone-route", message: route.argv
    ? "用项目本地执行器试一次只读判定，直接查看匹配技能与下一步。"
    : "项目内未核实同版本 CLI。按本包原生入口核对是否有同版本离线执行器或已连接的同版本 MCP。", ...route }];
}

function projectSelectionActions(report) {
  if (report.childProjects?.projects.length) {
    const matches = report.childProjects.projects.filter(project => project.packages.some(item => report.packageName.endsWith("-" + item.key)));
    if (matches.length) return [{ code:"select-applicable-project", message:"请打开已接入本包的子项目 " + summaryList(matches.map(item => item.directory),3) + "，再核对宿主技能和 MCP 连接。不会在父目录安装或执行。" }];
  }
  if (report.scope.status !== "applicable") return [{ code: "select-applicable-project", message: `${projectScope.excludedDecision(report.scope).reason}；请在实际已接入且适用的项目根重新诊断。` }];
}

function hostNextActions(report) {
  if (report.scope.status !== "applicable") return projectSelectionActions(report);
  const profile = report.hostProfile;
  if (profile.status !== "known") return [{ code: "select-host", message: profile.message }];
  const actions = [];
  const alignment = runtimeAction(report.runtime);
  if (alignment) actions.push(alignment);
  if (report.skillRestriction) actions.push(report.skillRestriction);
  actions.push(...duplicateHostGatewayActions(report));
  const missing = report.skills.filter((file) => file.status !== "present").map((file) => file.path);
  if (report.gateways.every((file) => file.status === "missing")) missing.push(...profile.gatewayPaths);
  const invalid = report.gateways.filter(file => ["invalid", "modified", "untracked"].includes(file.status));
  if (invalid.length) actions.push({ code: "review-host-gateway", message: "技能入口声明无效、与安装基线不同或尚无受管来源记录；核对 name、description、正文及来源后再同步，保留用户内容，不将同名文件存在视为本包能力就绪。", files: invalid.map(file => file.path) });
  if (missing.length) actions.push({ code: "repair-host-assets", message: "使用本包正常 update 同步目标宿主入口，保留用户自有规则，然后重新诊断。", files: strings(missing) });
  if (report.instructionReadiness === "incomplete") actions.push({ code: "sync-instruction-entries", message: "未核实本包规则引导。使用本包 update 补齐目标宿主的入口后，在项目根重新开启会话。", files: profile.entryFiles });
  actions.push(...mcpConfigurationActions(report));
  actions.push({ code: "open-project-session", message: `在实际项目 ${report.projectRoot} 打开或重新加载宿主会话，核对当前工作目录、项目受信任及技能启用状态；本工具没有观察到宿主启动目录。` });
  actions.push(...profile.activation.map((message) => ({ code: "activate-skill", message })));
  actions.push(...profile.help.map((message) => ({ code: "verify-host-session", message })));
  if (report.mcpConfiguration.status === "configured") actions.push({ code: "verify-mcp-connection", message: "已核对本包服务配置，请在客户端确认连接和工具列表。" });
  actions.push(...standaloneRouteActions(report));
  return actions;
}

function hostSummary(report) {
  const identity = `${report.packageName.replace("@agile-team/wl-skills-", "")}@${report.packageVersion || "未知"}`;
  const entry = { ready: "技能入口已核对，加载待验证", incomplete: "技能入口或版本待核对", "needs-host": "需要指定实际宿主或 VS Code 插件", unsupported: "宿主未支持或名称无法识别", "not-applicable": "目标项目不适用本包", "needs-context": "目标项目范围需要确认" }[report.entryReadiness];
  const label = `[WL 宿主诊断] ${identity}；${report.hostProfile.name}；${entry}`;
  if (!["ready", "incomplete"].includes(report.entryReadiness)) return label;
  const config = report.mcpConfiguration;
  if (config.status === "not-provided") return label + "；本包通过技能和命令行运行";
  if (config.requested === false) return label + "；未选用此宿主的 MCP";
  const message = {
    "managed-project-relocated": "MCP 仍指向旧目录，请在新目录预览修复",
    "unsupported-manual": "MCP 需在客户端手动添加",
    "runtime-missing": "MCP 执行器缺失或不匹配",
    configured: report.hostId === "trae" ? "MCP 已配置，请在 TRAE 启用项目级 MCP 并核对连接" : "MCP 已配置，连接待验证",
    missing: "MCP 尚未配置", "missing-server": "缺少本包 MCP 服务", disabled: "MCP 服务已停用",
  }[config.status];
  return label + "；" + (message || "MCP 配置异常，请核对启动项");
}

function childProjectsText(hints) {
  if (!hints) return "";
  return hints.projects.map(project => "\n" + project.directory + " · " + (project.packages.map(item =>
    item.key + " 入口=" + item.entry + " 执行器=" + (item.runtime || "未找到") + " 版本=" + item.version + " MCP配置=" + item.mcp
  ).join(" / ") || "待核对")).join("") + (hints.truncated ? "\n仅显示部分直接子目录，请在目标项目内复核。" : "");
}

function mcpDiagnosticText(config) {
  return `\nMCP配置：${config?.status || "unverified"}（服务项与启动目标按格式检查，连接仍需实际握手）`
    + (config?.manual ? "\n手动配置示例：" + JSON.stringify(config.manual) : "");
}

function formatHostDiagnostic(report) {
  const paths = (files) => files.map((file) => `${file.path}=${file.status}`).join("、") || "未适用";
  return `${report.summary || hostSummary(report)}\n项目=${report.projectRoot}；host=${report.hostId || report.host}；entryReadiness=${report.entryReadiness}；scope=${report.scope?.status || "unverified"}`
    + `\n宿主入口：${paths(report.gateways || [])}\n规则入口：${report.instructionReadiness === "optional" ? "原生技能不需要额外规则文件" : formatInstructionEntries(report.entries)}`
    + discoveryCoverageText(report) + childProjectsText(report.childProjects)
    + mcpDiagnosticText(report.mcpConfiguration)
    + runtimeText(report)
    + `\n证据边界：宿主发现=${report.hostDiscovery}；模型读取=${report.contentLoaded}；MCP连接=${report.mcpConnection}；宿主启动目录=${report.launchCwd || "unverified"}`
    + nextActionText(report);
}
function formatInstructionEntries(entries = []) {
  return entries.map(file => `${file.path}=${file.status}（本包引导 ${file.packageGuidance && file.packageGuidance !== "unverified" ? "已找到" : "未核实"}）`).join("、") || "未适用";
}
function discoveryCoverageText(report) {
  const coverage = report.discoveryCoverage;
  if (!coverage) return "";
  const readable = values => values.length ? values.join("、") : "无";
  return `\n当前项目五包入口候选：${readable(coverage.availableEntries)}；需复核：${readable(coverage.needsReview)}；已安装但缺入口：${readable(coverage.installedWithoutEntry)}；未接入：${readable(coverage.notInstalled)}`
    + (report.hostId === "zcode" ? "\nZCode发现范围：不会递归扫描所有子项目；请打开实际项目并在 Settings → Skills 刷新、核对启用。描述超1024字符会被丢弃；自动匹配只使用前250字符，预算超限可退化为仅名称。" : "")
    + "\n此清单只核对当前项目文件，父目录/全局/附加目录及宿主实际加载仍待核验。";
}
function runtimeVersion(root, relative, diagnostics, packageName) {
  try {
    const value = JSON.parse(fs.readFileSync(readEvidencePath(root, relative, packageName), "utf8"))?.version;
    if (typeof value === "string" && value.trim()) return value;
    diagnostics.push(`${relative} 的 version 缺失或无效`);
  } catch (error) {
    if (error.code !== "ENOENT") diagnostics.push(`${relative} ${error instanceof SyntaxError ? "不是有效的 JSON" : "无法读取"}`);
  }
  return null;
}
function declaredDependency(root, packageName) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    return pkg.optionalDependencies?.[packageName] || pkg.dependencies?.[packageName] || pkg.devDependencies?.[packageName] || null;
  }
  catch { return null; }
}
function mismatchedPin(local, declared) {
  // Ranges, workspace links and aliases are resolved by the project's package manager.
  return local && typeof declared === "string" && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(declared) && declared !== local;
}
function mismatchSuggestion(pin, entry, local) {
  if (pin) return "先核对本包的精确版本声明与锁文件，按项目约定恢复依赖后复查。";
  if (entry && local && entry !== local) return "先确认项目要使用的版本。若以已装依赖为准，用该版本预览本包 update，核对入口变更后再同步。";
  const source = local ? "项目依赖" : "项目入口";
  return `改用与${source}一致的 CLI 或 MCP 重新判定。${local ? "" : "如需升级，先预览本包更新。"}`;
}
function runtimeIssue({ distributedVersion: entry, localVersion: local, runningVersion: runner, declaredVersion: declared, diagnostics }) {
  const pin = mismatchedPin(local, declared);
  if (!pin && strings([entry, local, runner]).length <= 1) {
    if (!diagnostics.length) return null;
    return { status: "invalid", reason: diagnostics.join("，"), suggestion: "核对上述文件的内容和读取权限，修复后重新判定。" };
  }
  const versions = [pin && `项目声明 ${declared}`, entry && `项目入口 ${entry}`, local && `项目依赖 ${local}`, runner && `本次执行器 ${runner}`];
  const reason = "版本不一致（" + versions.filter(Boolean).map(value => summaryValue(value, 96)).join("，") + "）";
  return { status: "mismatch", reason, suggestion: mismatchSuggestion(pin, entry, local) };
}
function runtimeAction(runtime) {
  if (!runtime?.issue) return null;
  return { code: "align-runtime", message: `${runtime.issue.reason}。${runtime.issue.suggestion}` };
}
function inspectRuntime(root, options) {
  root = fs.realpathSync(path.resolve(root));
  const manifestPath = installedManifestPath(root, options.packageName);
  const diagnostics = [];
  const distributedVersion = runtimeVersion(root, manifestPath, diagnostics);
  const localVersion = runtimeVersion(root, `node_modules/${options.packageName}/package.json`, diagnostics,options.packageName);
  const declaredVersion = declaredDependency(root, options.packageName);
  const versions = { distributedVersion, localVersion, runningVersion: options.packageVersion || null, declaredVersion, diagnostics };
  const issue = runtimeIssue(versions);
  return { status: issue?.status || (distributedVersion ? "aligned" : "unverified"), ...versions,
    ...(issue ? { issue } : {}), warnings: issue?.status === "mismatch" ? [`${options.packageName} ${issue.reason}`, ...diagnostics] : diagnostics, hostInvocation: "unverified" };
}

/** A notice describes the receipt; it does not claim the host displayed it or read rules. */
function noticeProjectRoot(record, options) {
  return options.projectRoot ? fs.realpathSync(path.resolve(options.projectRoot)) : record.notice?.projectRoot || null;
}
function noticeRules(item) {
  const details = new Map((item.ruleDetails || []).map((rule) => [rule.id, rule]));
  const ids = strings([...strings(item.baselineRules), ...strings(item.requiredRules), ...strings(item.constraints)]);
  return ids.map((id) => ({ id, name: details.get(id)?.name || id, source: details.get(id)?.source || null }));
}
function noticeScope(record, options, item) {
  const unverified = strings(item.unverified || ["host-discovery", "model-read-canonical-files", "planned-actions-not-executed"])
    .filter((stage) => stage !== "planned-actions-not-executed" || !record.executionStatus || record.executionStatus === "not-executed");
  return { targets: strings(options.originalTargets || record.targets || options.targets),
    ...(item.scope ? { scope: item.scope } : {}),
    executionStatus: record.executionStatus || "not-executed", validationStatus: record.validationStatus || "unverified",
    unverified };
}
function noticeReason(item) { return safeText(item.reason || strings(item.reasons).join("；")); }
function prepareNoticeDecision(record,options) {
  const item = record.decision || record;
  record.packageName ||= options.packageName;
  record.packageVersion ||= options.packageVersion;
  prepareRuntimeNotice(record, item, options);
  item.action ||= taskIntent.analyzeTask(record.task || item.task || "").action;
  const details = new Map((item.ruleDetails || []).map((entry) => [entry.id, entry]));
  item.ruleRefs ||= strings([...strings(item.requiredRules), ...details.keys()]).map((id) => {
    const detail = details.get(id) || {};
    return { packageName: record.packageName || null, ruleId: /^[a-zA-Z0-9_.:-]+$/.test(id) ? id : `constraint:${digest(id).slice(0, 16)}`,
      legacyId: id, name: detail.name || id, ruleVersion: record.packageVersion || null,
      source: detail.source || null, kind: detail.kind || "guidance", verification: "unverified" };
  });
  return item;
}

function prepareRuntimeNotice(record, item, options) {
  if (!options.projectRoot || !options.packageName) return;
  record.runtime = inspectRuntime(options.projectRoot, options);
  runtimeReadiness(item, record.runtime);
}
const RUNTIME_INPUT = "本包一致的安装资产与执行器版本";
function runtimeReadiness(item,runtime) {
  if(item.scope?.status !== 'applicable' || !['mismatch','invalid'].includes(runtime.status))return;
  const code = `runtime-${runtime.status}`;
  item.routingStatus ||= item.status;
  item.status = 'gap';item.ready = false;
  const { reason, suggestion } = runtime.issue;
  item.reason = reason;item.reasons = strings([...(item.reasons || []),reason]);
  item.missingInputs = strings([...(item.missingInputs || []), RUNTIME_INPUT]);
  item.gaps ||= [];
  if(!item.gaps.some(gap => gap.code === code))item.gaps.push({code, reason, suggestion});
}
function attachNotice(record, options = {}) {
  const item = prepareNoticeDecision(record,options);
  record.notice = {
    schemaVersion: 1, packageName: record.packageName || null, packageVersion: record.packageVersion || null,
    projectRoot: noticeProjectRoot(record, options), runId: record.runId || null, decision: item.status || "unverified",
    skills: strings(item.selectedSkills), skillDetails: noticeSkillDetails(item), candidates: noticeCandidates(item), requiredChecks: strings(item.requiredChecks), baselineRules: strings(item.baselineRules), rules: noticeRules(item),
    reason: noticeReason(item), missingInputs: strings(item.missingInputs),
    gaps: (item.gaps || []).map((gap) => ({ reason: safeText(gap.reason), suggestion: safeText(gap.suggestion) })),
    ...noticeScope(record, options, item), displayEvidence: "unverified",
    action: item.action, ruleRefs: item.ruleRefs,
    runtime:record.runtime || null,warnings:record.runtime?.warnings || [],
  };
  record.notice.stepId = record.stepId;
  record.notice.validationIssues = receiptValidationIssues(record, record.notice);
  addPendingVerification(record, options);
  record.notice.usageChain = usageChain(record, item, record.notice);
  record.notice.nextActions = noticeNextActions(record, item, record.notice);
  record.notice.summary = noticeSummary(record, record.notice);
  return record;
}

function addPendingVerification(record, options) {
  if (Array.isArray(record.pendingChecks) && typeof options.pendingVerificationForDisplay === "function") {
    record.notice.pendingVerification = strings(options.pendingVerificationForDisplay(finishedReceiptTools(record)));
  }
}

function noticeSkillDetails(item) {
  const details = new Map((item.skillDetails || []).filter(detail => detail && typeof detail.id === "string").map(detail => [detail.id, detail]));
  return strings(item.selectedSkills).map(id => ({ id, name: safeText(details.get(id)?.name || id, 120), description: safeText(details.get(id)?.description || "", 240) }));
}

function noticeCandidates(item) {
  return (item.candidates || []).filter(candidate => typeof candidate.id === "string").slice(0, 10)
    .map(candidate => ({ id: candidate.id, name: safeText(candidate.name || candidate.id, 120), description: safeText(candidate.description || "", 240) }));
}

function scopeIssue(gap) {
  const reason = { "snapshot-budget":"超出可留存的证据上限，请按子目录拆分检查", "task-target-not-checked":"该目标尚未检查",
    "task-rules-not-checked":"该目标缺少规则 " + summaryList(gap.missingRules, 4), missing:"文件或目录不存在", symlink:"符号链接未纳入验证" };
  return { code:"scope-gap", message:safeText((gap.path || "目标") + "：" + (reason[gap.reason] || gap.reason || "检查范围未覆盖"),240) };
}

function checkNotice(check, tool) {
  const code = check.status === "passed" ? "warning" : check.status;
  return { code, tool: safeText(tool, 128), check: safeText(check.id, 160),
    message: safeText(check.reason || check.message || "检查尚未完成", 240), ...checkFindings(check) };
}

function receiptValidationIssues(record, notice) {
  const tools = finishedReceiptTools(record);
  const issues = tools.flatMap(tool => (tool.checks || []).filter(check => ["failed", "skipped", "unverified", "not-executed"].includes(check.status))
    .map(check => checkNotice(check, tool.tool)));
  issues.push(...(record.scopeGaps || []).slice(0, 50).map(scopeIssue));
  issues.push(...strings(record.pendingChecks).map(id => ({ code: "pending-check", check: id, message: `尚未执行 ${safeText(id, 160)}` })));
  if (record.stale) issues.push({ code: "stale", message: "输入、规则或执行器已变化，旧检查结果需要复验" });
  if (notice.validationStatus === "partial" && !issues.length) issues.push({ code: "partial-evidence", message: "工具仅完成部分验证，完整覆盖与语义审查仍待确认" });
  for (const tool of tools) {
    const warnings = (tool.checks || []).filter(check => check.severity === "warning" && check.status === "passed");
    issues.push(...warnings.map(check => checkNotice(check, tool.tool)));
  }
  return issues.slice(0, 50);
}

// Planning, host discovery and model reading are separate from actual tool receipts.
// A canonical file snapshot is a checker read; it cannot prove that a model read it.
function finishedReceiptTools(record) {
  return Array.isArray(record.tools) ? record.tools : record.kind === "tool-finished" ? [record] : [];
}

function receiptTools(record) { return strings(finishedReceiptTools(record).map(tool => tool.tool)); }

function receiptToolLabels(record) {
  const mcp = [], other = [];
  for (const tool of finishedReceiptTools(record)) {
    const { invocation } = tool;
    if (invocation?.channel === "mcp" && invocation.tool) {
      mcp.push(invocation.tool === tool.tool ? `MCP ${tool.tool}` : `MCP ${invocation.tool} → ${tool.tool}`);
    } else other.push(tool.tool);
  }
  return strings([...mcp, ...other]);
}

function usageChain(record, item, notice) {
  return [
    { stage: "routing", status: notice.decision, evidence: item.selectionEvidence || "unverified", skills: notice.skills, files: strings(item.requiredFiles) },
    { stage: "host-discovery", status: "unverified", evidence: "no-observed-host-event" },
    { stage: "content-loading", status: "unverified", evidence: "no-observed-model-read-event" },
    { stage: "tool-execution", status: notice.executionStatus, evidence: receiptTools(record).length ? "tool-receipts" : "no-finished-tool-receipts", tools: receiptTools(record),
      mcpTools: strings(finishedReceiptTools(record).map(tool => tool.invocation?.channel === "mcp" ? tool.invocation.tool : null)) },
    { stage: "validation", status: notice.validationStatus, pendingChecks: strings(record.pendingChecks || notice.requiredChecks) },
  ];
}

function localCommand(notice, action, args = []) {
  const key = (notice.packageName || "").replace("@agile-team/wl-skills-", "");
  const bin = { kit: "wl-skills.js", ui: "wl-ui.js", bd: "wl-skills-bd.js", design: "wl-skills-design.js", test: "wl-skills-test.js" }[key];
  if (!bin || !notice.projectRoot) return {};
  if (!verifiedLocalBin(notice, bin)) return { commandHint: "本地执行器缺失或身份/版本未验证；请沿用本次实际 CLI 入口执行此操作。" };
  const rootFlag = { kit: "--project", ui: "--project", test: "--root" }[key] || "--target";
  return { cwd: notice.projectRoot, argv: ["node", `./node_modules/${notice.packageName}/bin/${bin}`, action, ...args, rootFlag, notice.projectRoot] };
}

function localTaskCommand(notice, action, task, runId) {
  const named = ["@agile-team/wl-skills-bd", "@agile-team/wl-skills-design"].includes(notice.packageName);
  return localCommand(notice, action, [...(named ? ["--input", task] : [task]), ...(runId ? ["--run-id", runId] : [])]);
}

function verifiedLocalBin(notice, bin) {
  try {
    const relative = `node_modules/${notice.packageName}`;
    const metadata = JSON.parse(fs.readFileSync(readEvidencePath(notice.projectRoot, `${relative}/package.json`, notice.packageName), "utf8"));
    if (metadata.name !== notice.packageName || metadata.version !== notice.packageVersion) return false;
    const file = readEvidencePath(notice.projectRoot, `${relative}/bin/${bin}`, notice.packageName);
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.R_OK);
    return true;
  } catch { return false; }
}

function noticeNextActions(record, item, notice) {
  const actions = [];
  const alignment = runtimeAction(notice.runtime);
  if (alignment && notice.decision !== "not-applicable") actions.push(alignment);
  if (!alignment || notice.decision !== "gap") actions.push(...routingNextActions(record, item, notice));
  if (notice.executionStatus === "running") actions.push({ code: "await-execution", message: "已有工具开始记录，尚未收到完成回执；等待执行结束后查询同一 runId。", ...localCommand(notice, "status", notice.runId ? ["--run-id", notice.runId] : []) });
  if (notice.action?.checksAllowed !== false || !record.decision) actions.push(...validationNextActions(record, notice));
  return actions;
}

function routingNextActions(record, item, notice) {
  const actions = [];
  const empty = Array.isArray(record.records) && !record.records.length;
  if (empty) actions.push({ code: "start-task", message: "当前项目没有本次任务的工具记录。需要建立任务时，先运行 task 获取匹配结果和 runId。", ...localTaskCommand(notice, "task", "<任务描述>", notice.runId) });
  else if (["needs-context", "ambiguous", "not-applicable", "gap"].includes(notice.decision)) actions.push({ code: "resolve-routing", message: notice.reason || "先确认本包适用范围、目标文件和能力缺口。" });
  else if (!receiptTools(record).length && notice.executionStatus !== "running") {
    if (strings(item.requiredFiles).length) actions.push({ code: "read-selected-files", message: "按 requiredFiles 读取选中 Skill 和规范；路由命中不表示模型已经读取。", files: strings(item.requiredFiles) });
    actions.push(plannedToolAction(notice));
  }
  return actions;
}
function plannedToolAction(notice) {
  if (!notice.action.checksAllowed) return { code: "stay-in-scope", message: "本次意图不允许自动执行检查，按当前范围继续说明或规划。" };
  if (!notice.runId) return { code: "start-task", message: "需要按授权执行时，先用 task 建立 runId。", ...localTaskCommand(notice, "task", "<任务描述>") };
  const checks = notice.requiredChecks.join("、") || "本包适用的实际工具";
  return { code: "execute-required-checks", message: `使用同一 runId 执行${checks}。task 本身只记录计划。` };
}

function validationNextActions(record, notice) {
  const actions = [];
  if (record.planStale) actions.push(refreshPlanAction(record));
  else if (record.stale) actions.push({ code: "rerun-stale-checks", message: "输入、规则或执行器已变化；重新执行相关检查，旧回执不能证明当前结果。" });
  else if (notice.validationStatus === "failed") actions.push({ code: "resolve-failed-checks", message: "查看 tools 中的失败检查，修复后使用同一 runId 复验。" });
  else if (receiptTools(record).length && strings(record.pendingChecks).length) actions.push({ code: "complete-pending-checks", message: `尚未执行：${record.pendingChecks.join("、")}。` });
  else if (notice.validationStatus === "partial") actions.push({ code: "complete-partial-validation", message: "核对 validationIssues 中未完成或跳过的检查，补齐适用验证后使用同一 runId 复验。" });
  return actions;
}

function refreshPlanAction(record) {
  const positions = record.taskSteps.flatMap((step, index) => step.planStale ? [String(index + 1)] : []);
  const steps = positions.length ? "第 " + summaryList(positions, 5) + " 步" : "本次";
  return { code: "refresh-task-plan",
    message: steps + "的任务依据已变化。核对项目和目标，用原任务描述、原目标和同一 runId 重新调用 task，再执行检查并查询 status。单独重扫不能更新旧计划。" };
}

function noticeSkillNames(notice) {
  return (notice.skillDetails || notice.skills.map(id => ({ id, name: id }))).map(detail => detail.name === detail.id ? detail.id : `${detail.name}（${detail.id}）`);
}

function noticeRouteSummary(notice) {
  if (notice.skills.length) return `匹配技能：${summaryList(noticeSkillNames(notice), 3)}`;
  if (notice.decision === "ambiguous" && notice.candidates?.length) return `候选需确认：${summaryList(notice.candidates.map(candidate => `${candidate.name}（${candidate.id}）`), 3)}`;
  return { baseline: "仅适用基础约束", "not-applicable": "本包不适用", "needs-context": "目标上下文不足", ambiguous: "候选需要确认", gap: "存在能力或安装缺口" }[notice.decision] || "尚无技能路由记录";
}

function stepProgress(record) {
  const open = record.taskSteps?.filter(step => !["passed","not-applicable"].includes(step.validationStatus)) || [];
  const progress = record.taskSteps?.length > 1 ? "；共 " + record.taskSteps.length + " 步，未完成 " + open.length + " 步"
    + (open.length ? "（" + summaryList(open.map(step => step.task + " · " + step.targets.join("、")), 2) + "）" : "") : "";
  return progress;
}

function warningNote(record) {
  const count = finishedReceiptTools(record).flatMap(tool => tool.checks || [])
    .filter(check => check.severity === "warning").reduce((n, check) => n + (check.findingCount ?? 1), 0);
  return count ? "；仍有 " + count + " 项警告" : "";
}

function noticeSummary(record, notice) {
  const identity = `${notice.packageName?.replace("@agile-team/wl-skills-", "") || "未知包"}@${notice.packageVersion || "未知"}`;
  const route = noticeRouteSummary(notice);
  const progress = stepProgress(record);
  const decision = { matched: "已匹配", baseline: "基础约束", "not-applicable": "不适用", "needs-context": "缺少上下文", ambiguous: "需确认", gap: "有缺口" }[notice.decision] || "未判定";
  const tools = receiptToolLabels(record);
  const execution = tools.length ? `实际工具：${summaryList(tools, 3)}` : notice.executionStatus === "running" ? "工具执行中，尚无完成回执" : Array.isArray(record.records) && !record.records.length ? "没有任务记录" : "执行工具尚未运行";
  return `[WL ${decision}] ${route}；${execution}；执行=${notice.executionStatus}；验证=${notice.validationStatus}（${validationSummary(notice.validationStatus)}）${warningNote(record)}\n${summaryScope(record, notice)}；包=${identity}${progress}`;
}

function summaryValue(value, maximum = 160) {
  const text = safeText(value, maximum + 1).replace(/[\r\n]/g, " ");
  return text.length > maximum ? `${text.slice(0, maximum)}…` : text;
}

function summaryList(values, maximum, empty = "无") {
  const items = strings(values);
  const visible = items.slice(0, maximum).map((item) => summaryValue(item)).join("、");
  return `${visible || empty}${items.length > maximum ? `（另 ${items.length - maximum} 项）` : ""}`;
}

function validationSummary(status) {
  return { unverified: "尚未验证", passed: "检查通过", failed: "检查失败", partial: "部分完成", stale: "证据已过期", "not-applicable": "无需验证" }[status] || "状态待确认";
}

function pendingTextForNotice(pending, notice) {
  if (pending.length || Array.isArray(notice.pendingVerification) || !["failed","partial","stale"].includes(notice.validationStatus)) return summaryList(pending, 3);
  const issues = notice.validationIssues.filter(issue => issue.check).map(issue => issue.check);
  return summaryList(issues, 3, "请复核未完成原因");
}

function summaryScope(record, notice) {
  const hasStatusChecks = Array.isArray(record.pendingChecks);
  const pending = hasStatusChecks ? record.pendingChecks : notice.requiredChecks;
  const separateVerification = Array.isArray(notice.pendingVerification);
  const checkLabel = separateVerification ? "待执行检查" : hasStatusChecks || notice.action.checksAllowed ? "待检查" : "参考检查";
  return `项目=${summaryValue(notice.projectRoot || "未确认", 400)}；目标=${summaryList(notice.targets, 3, "未指定")}；runId=${notice.runId || "未建立"}`
    + routeInvocationText(record)
    + (notice.skills.length ? "；宿主加载技能=未验证" : "")
    + `；规则=${summaryList(notice.rules.map((rule) => rule.id), 6, "未确认")}；${checkLabel}=${pendingTextForNotice(pending, notice)}`
    + (separateVerification ? `；待核验=${summaryList(notice.pendingVerification, 3)}` : "")
    + passedChecksText(record)
    + validationIssuesText(notice.validationIssues);
}

function validationIssuesText(issues) {
  if (!issues?.length) return "";
  const reasons = issues.map(issue => `${issue.check ? `${issue.check}：` : ""}${issue.message}`);
  return `；未完成原因=${summaryList(reasons, 2)}`;
}

function routeInvocationText(record) {
  const plan = record.kind === "task-decision" ? record : Array.isArray(record.records) ? record.records.findLast(event => event.kind === "task-decision") : null;
  const invocation = plan?.invocation;
  return invocation?.channel === "mcp" ? `；路由调用=MCP ${summaryValue(invocation.tool, 128)}` : "";
}

function passedChecksText(record) {
  const passed = finishedReceiptTools(record).flatMap(tool => (tool.checks || []).filter(check => check.status === "passed").map(check => check.id));
  return passed.length ? `；已通过的检查${record.stale ? "（历史）" : ""}=${summaryList(passed, 3)}` : "";
}

/** An MCP response can prove a call returned without proving a task or validation ran. */
function formatExecutionReceipt(source, context = {}) {
  const header = mcpReceiptHeader(context);
  if (header && !hasExecutionEvidence(source)) return `${header}；无关联任务或校验证据`;
  const notice = source?.notice || buildReceiptNotice(source, context);
  return header ? `${header}\n${notice.summary}` : notice.summary;
}

function hasExecutionEvidence(record = {}) {
  return record.notice || record.decision || record.kind || Array.isArray(record.records);
}

function mcpReceiptHeader(context) {
  const label = { returned: "已返回", failed: "失败", blocked: "已阻止，工具未执行", continuation: "结果续页：只读取原快照，未重新执行或新增检查", preview: "预览已返回，尚未应用" }[context.mcpOutcome];
  return label ? `[WL MCP] 本次工具=${summaryValue(context.tool || "未知", 128)}；调用=${label}` : "";
}

function buildReceiptNotice(source, context) {
  const record = { ...source, ...(source?.decision ? { decision: { ...source.decision } } : {}) };
  const options = { packageName: context.packageName || record.packageName, packageVersion: context.packageVersion || record.packageVersion };
  return attachNotice(record, options).notice;
}
function noticeRuleText(notice) {
  const rules = notice.rules.slice(0, 8).map((rule) => rule.name === rule.id ? rule.id : `${rule.id}（${rule.name}）`).join("、");
  const remaining = notice.rules.length > 8 ? `等 ${notice.rules.length} 条，完整清单见 JSON 回执` : "";
  return `${rules}${remaining || (rules ? "" : "尚无确认规则")}`;
}
function resourcePaths(action, root) {
  if (action.code !== "read-selected-files" || !action.files?.length) return "";
  const paths = action.files.slice(0, 8).map(file => {
    const display = root && path.isAbsolute(file) && insidePath(root, file) ? path.relative(root, file) : file;
    return "  " + safeText(display, 512).replace(/[\r\n]/gu, " ");
  });
  if (action.files.length > paths.length) paths.push("  其余 " + (action.files.length - paths.length) + " 项见 --json 的 requiredFiles");
  return "\n" + paths.join("\n");
}

function displayedRuntimeIssue(notice) {
  return notice.nextActions?.some(action => action.code === "align-runtime") ? notice.runtime?.issue : null;
}
function noticeGapText(notice) {
  const issue = displayedRuntimeIssue(notice);
  const inputs = notice.missingInputs.filter(input => !issue || input !== RUNTIME_INPUT);
  const gaps = notice.gaps.filter(gap => !issue || gap.reason !== issue.reason);
  return `${inputs.length ? `\n缺少：${inputs.join("、")}` : ""}` + `${gaps.length ? `\n缺口：${gaps.map((gap) => `${gap.reason}；建议：${gap.suggestion}`).join("\n")}` : ""}`;
}
function decisionTitle(notice) {
  const label = { baseline: "基础约束", ambiguous: "候选需确认", gap: "规则缺口", "not-applicable": "不适用", "needs-context": "缺少上下文" }[notice.decision] || "待判定";
  const identity = notice.packageName ? `${notice.packageName.replace("@agile-team/wl-skills-", "")}@${notice.packageVersion || "未知"}；` : "";
  const title = notice.summary || `[WL ${notice.decision}] ${identity}${notice.skills.join("、") || label}`;
  return title + decisionReason(notice, title);
}
function decisionReason(notice, title) {
  if (!notice.reason || title.includes(notice.reason)) return "";
  if (notice.reason === displayedRuntimeIssue(notice)?.reason || notice.nextActions?.some(item => item.message === notice.reason)) return "";
  return "\n" + notice.reason;
}

function formatDecision(record) {
  const notice = record.notice || attachNotice({ ...record }).notice;
  const checks = notice.requiredChecks.length && !notice.action.checksAllowed ? "\n参考检查：" + notice.requiredChecks.join("、") : "";
  const runtime = notice.runtime?.status === "aligned" && notice.runtime.warnings?.length === 0 ? "" : runtimeText(notice);
  const chain = notice.action.checksAllowed ? "使用链：任务路由 → 规则读取（宿主读取未验证）→ 实际工具 → 检查结果"
    : "使用链：任务路由 → 按需查阅规则。本次不自动执行检查。";
  return decisionTitle(notice) + `\n动作=${notice.action.mode}；允许自动检查=${notice.action.checksAllowed}；业务写入须另行确认`
    + `\n适用规则：${noticeRuleText(notice)}` + checks + noticeGapText(notice) + runtime + "\n" + chain + nextActionText(notice);
}

function nextActionText(notice) {
  return (notice.nextActions || []).map((action) => `\n下一步：${action.message}${resourcePaths(action, notice.projectRoot)}${action.commandHint ? `\n执行入口：${action.commandHint}` : ""}${action.argv ? `\n  ${action.argv.map((value) => /^[a-zA-Z0-9_./:@=-]+$/.test(value) ? value : `'${String(value).replace(/'/g, "'\\''")}'`).join(" ")}` : ""}`).join("");
}

function runtimeText(notice) {
  const { runtime } = notice;
  if(!runtime)return '';
  if (displayedRuntimeIssue(notice)) return `\n版本对齐=${runtime.status}`;
  return `\n版本对齐=${runtime.status}；安装资产=${runtime.distributedVersion || '未分发'}；本地依赖=${runtime.localVersion || '未安装'}；当前执行器=${runtime.runningVersion || '未知'}${runtime.warnings.length ? '；' + runtime.warnings.join('；') : ''}`;
}

function statusEvidenceText(status) {
  const historical = status.historicalRecordsCount ? `\n另有 ${status.historicalRecordsCount} 条历史记录，当前检查状态以本次计划和生效预设为准。` : "";
  return historical + "\n证据边界：路由命中、入口文件存在和工具检查，均不能证明宿主已加载或模型已读取 Skill。";
}

function outstandingCount(status, notice) {
  const outstanding = strings([...(status.pendingChecks || []), ...(notice.validationIssues || []).map(issue => issue.check)]);
  return outstanding.length || (["failed", "partial", "stale"].includes(status.validationStatus) ? "需复核" : 0);
}

function formatStatus(status) {
  return status.historyOnly ? status.notice.summary : formatCurrentStatus(status);
}

function formatCurrentStatus(status) {
  const identity = `${status.packageName?.replace("@agile-team/wl-skills-", "") || "未知包"}@${status.packageVersion || "未知"}`;
  const checked = [...new Set(status.tools.flatMap((tool) => (tool.checkedFiles || []).map((file) => file.path)))];
  const notice = status.notice || attachNotice({ ...status }).notice;
  const pendingText = Array.isArray(notice.pendingVerification) ?
    `待执行=${status.pendingChecks.length}；待核验=${notice.pendingVerification.length}` : `待验证=${outstandingCount(status, notice)}`;
  return `${notice.summary || noticeSummary(status, notice)}\n[WL 执行=${status.executionStatus} 验证=${status.validationStatus}] ${identity}；runId=${status.runId || "尚无记录"}；工具=${status.tools.length}；实际检查文件=${checked.length}；${pendingText}；范围缺口=${(status.scopeGaps || []).length}；规则缺口=${(status.gaps || []).length}；证据过期=${Boolean(status.stale)}；宿主发现=${status.stages.hostDiscovered}` + statusEvidenceText(status) + nextActionText(notice);
}

function aggregateStatus(statuses) {
  const valid = statuses.filter((status) => status.recordVersion === RECORD_VERSION);
  const runIds = [...new Set(valid.map((status) => status.runId).filter(Boolean))];
  return { recordVersion: RECORD_VERSION, runId: runIds.length === 1 ? runIds[0] : null, correlated: runIds.length === 1, packages: valid, mixedRuns: runIds.length > 1, hasFailure: valid.some((status) => status.validationStatus === "failed"), gaps: valid.flatMap((status) => status.gaps || []) };
}

module.exports = { RECORD_VERSION, STORAGE, MCP_RECEIPT_GUIDANCE, latestTask, evaluateTask, startTask, beginExecution, finishExecution, finishInterruptedExecutions, withExecution, withMcpInvocation, captureSnapshot, captureReadEvidence, readStatus, readEvent, listGaps, doctorHost, inspectRuntime, installedMcpManifest, attachNotice, formatDecision, formatStatus, formatExecutionReceipt, formatHostDiagnostic, aggregateStatus };
