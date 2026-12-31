"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { backendIdentity } = require("./plan-hash");
const { backendAction, includesFrontend, suggestStages, workflowFor, requirePreview, withBackendNotice } = require("./backend-workflow");
const core = require("./task-observability.cjs");
const projectScope = require("./project-scope.cjs");
const taskIntent = require("./task-intent.cjs");
const { pageDeliveryIntent, pageInspectionFallback, generationRequest, previewOnly } = require("./page-delivery-intent.cjs");
const { resolveResource } = require("./project-integration.cjs");
const { projectResult } = require("./integration-result.cjs");
const { canonicalSkills } = require("./editor-adapters");
const { GATEWAY_PATH } = require("./task-gateway");
const changeScope = require("./change-scope");
const { withRelatedTests } = require("./project/related-tests.cjs");
const { DELIVERY_PROFILE_RESOURCE } = require("./api-contract");
const { validationPageScope } = require("./validation-scope");
const { resolveKitProfile } = require("./project/kit-profile.cjs");
const { isNestedProject, resolveKitScope } = require("./project/target-scope.cjs");
const { profileInfo, profileBindingGuidance, packageResource } = require("./project/profile-catalog.cjs");
const robotGuidance = require("../profiles/robot-admin/task-guidance.cjs");
const { deliveryProgress } = require("../profiles/robot-admin/delivery-progress.cjs");
const pkg = require("../package.json");
const files = path.resolve(__dirname, "../files");
const FRONTEND_POLICY = {
  domainKeywords: ["前端", "页面", "Vue", "列表", "表格", "规范审计"],
  domainExtensions: [".vue"],
  negativeKeywords: ["写诗", "诗歌", "旅游", "旅行", "天气", "做饭"],
  baselineChecks: ["validate"],
  minimumScore: 1,
  minimumMargin: 1,
  unsupportedIntents: ["React", "Svelte", "Angular"],
};

function wlStandardMap() { return require("../files/.wl-skills/standards/task-map.json"); }

let standardFiles;
function ruleIds(ids) {
  standardFiles ||= fs.readdirSync(path.join(files, ".wl-skills/standards")).filter((name) => /^\d{2}-.+\.md$/.test(name));
  return ids.map((id) => standardFiles.find((file) => file.startsWith(`${id}-`))?.replace(/\.md$/, "")).filter(Boolean);
}

function wlTaskPolicy() {
  return { ...FRONTEND_POLICY, domainKeywords: ["前端", "页面", "Vue", "data.ts", "api.md", "菜单", "字典", "权限", "规范审计"],
    baselineRules: ruleIds(wlStandardMap().baseline) };
}

function taskCatalog(profile) {
  if (profile && !profile.valid) return [];
  if (profile && profile.id !== "wl-jh") return configuredCatalog(profile);
  const standardMap = wlStandardMap();
  const keywords = standardMap.triggers;
  return canonicalSkills(files).map((skill) => ({
    id: skill.name, name: skill.title, path: skill.canonicalPath, description: skill.description,
    triggers: keywords[skill.name] || [],
    triggerCondition: standardMap.triggerConditions?.[skill.name],
    negative: skill.name === "business-doc-extract" ? ["小修小改", "碎片问答"] : [],
    rules: ruleIds(standardMap.skills[skill.name] || []),
    ...standardMap.skillPolicies[skill.name],
    status: "enabled",
  })).filter(skill => !profile || Object.hasOwn(profile.manifest.skills, skill.id));
}

function configuredCatalog(profile) {
  return Object.entries(profile.manifest.skills).flatMap(([id, resource]) => {
    const metadata = profile.manifest.routing?.[id];
    if (!metadata) return [];
    return [{ id, ...metadata, path: resource, checks: ["validate"], status: "enabled", rules: [] }];
  });
}

function profileRuleDetails(profile) {
  return profile.manifest.standards.map((source) => {
    const resource = packageResource(source);
    const text = resource.present ? fs.readFileSync(resource.physicalPath, "utf8") : "";
    return { id: source.split("/").slice(1).join(":").replace(/\.md$/, ""), name: text.match(/^#\s+(.+)$/m)?.[1] || source, source };
  });
}

function configuredCapabilityGap(input, profile, explicit, decision) {
  const active = decision.taskEvidence.activeText;
  if (input.skill && !explicit) return `当前预设 ${profile.id} 未提供 Skill ${input.skill}`;
  const specialized = decision.selectedSkills.some(id => id !== "convention-audit");
  if (input.robotScope === "business") return input.pageScope !== undefined
    ? "批量页面清单用于源码改动和逐页验收。请先拆分业务操作与页面修改。"
    : "当前任务包含批量业务操作。请使用目标项目的对应能力。";
  if (input.robotScope !== "batch-pages" && !specialized && configuredPlatformRequest(active)) {
    return `当前预设 ${profile.id} 没有该平台业务工具。请使用目标项目已接入的能力。`;
  }
  if (FRONTEND_POLICY.unsupportedIntents.some(intent => taskIntent.phraseMatches(active, intent))) {
    return "当前预设适用于 Vue 管理端，所请求框架尚无对应执行器。";
  }
  return null;
}

function configuredPlatformRequest(active) {
  return /(?:菜单|字典|权限|审批流|环境配置|路由注册|角色(?!列表页|页面|组件|管理页))|(?:menu|permission|workflow|dictionary)\s+(?:sync|update|deploy|upload)/i.test(active)
    && /(?:同步|创建|新增|新建|建(?:一个|个)?|删除|查询|查看|获取|列出|看一下|查一下|查下|更新|启用|写入|发布|调整|导入|变更|修改|配置|分配|sync|update|deploy|upload)/i.test(active);
}

function configuredGapSuggestion(profile) {
  return profileBindingGuidance(profile)?.actions[0]?.commandHint;
}

function configuredDecision(input, profile) {
  const catalog = taskCatalog(profile);
  const routed = conditionalCatalog(input, catalog);
  const explicit = routed.find(({ id }) => id === input.skill);
  const details = profileRuleDetails(profile);
  const policy = { ...FRONTEND_POLICY, baselineRules: details.map(({ id }) => id) };
  const scopedInput = ["batch-pages", "negated", "menu-order"].includes(input.robotScope)
    ? { ...input, context: { ...input.context, domainRelevant: true } } : input;
  let decision = core.evaluateTask({ ...explicitInput(scopedInput, routed, explicit), policy });
  decision = applyPageDelivery(input, profile, catalog, policy, decision);
  if (decision.pageDelivery?.blocked) return decision;
  const unsupported = configuredCapabilityGap(input, profile, explicit, decision);
  if (unsupported) return capabilityGap(decision, unsupported, configuredGapSuggestion(profile));
  if (decision.status === "gap" && !decision.candidates.length) {
    decision.status = "baseline";
    decision.reason = "按当前预设执行可取证的公共检查";
    decision.reasons = [decision.reason];
    decision.gaps = [];
  }
  if (decision.applicable === true) {
    decision.ruleDetails = details;
    decision.requiredFiles = [...decision.requiredFiles, ...details.map(({ source }) => source)];
  }
  if (explicit) decision.selectionEvidence = "explicit-skill-id";
  return decision;
}

function taskOptions(projectRoot, extra = {}) {
  const actualRoot = fs.realpathSync(path.resolve(projectRoot));
  const runtimeRoot = path.resolve(__dirname, "..");
  const profile = extra.profile || resolveKitProfile(actualRoot);
  const pageInputs = ["validate", "validate-page", "wls_validate_page"].includes(extra.tool)
    ? require("./project/related-tests.cjs").pageScriptInputs(actualRoot, extra.targets?.[0]) : [];
  return { projectRoot: actualRoot, packageName: pkg.name, packageVersion: pkg.version, storageDir: ".wl-skills/state/kit/runs",
    recordFresh: backendRecordFresh,
    scopeFileRelevant: require("./validation-files").validationScopeFilter(actualRoot, profile.id),
    currentToolKey: record => record.tool?.startsWith("project-native:") ? record.tool : currentValidationKey(actualRoot, record, profile),
    ruleFiles: taskRuleFiles(runtimeRoot, profile, extra.typecheck),
    configFiles: projectEvidencePaths(actualRoot, [".wl-skills-validate.json", "package.json", ".wl-skills/config.json", "tsconfig.json",
      ...(profile.id === "wl-jh" ? [DELIVERY_PROFILE_RESOURCE] : []),
      ...(profile.id === "robot-admin" && profile.valid ? robotGuidance.availableProjectEvidence(actualRoot) : [])]
      .map((rel) => path.join(actualRoot, rel)).concat(pageInputs)),
    ...extra, profile, evidenceBoundary: {
      scope: taskEvidenceScope(profile),
      skipInputDirectory: directory => isNestedProject(actualRoot, directory),
    } };
}

function backendRecordFresh(record, options) {
  const expected = record.summary?.backend?.environmentHash;
  if (!expected) return true;
  try {
    const current = require("../mcp/config").loadConfig(options.projectRoot);
    return expected === backendIdentity(current);
  } catch { return false; }
}

function taskEvidenceScope(profile) {
  if (!profile.valid) return "invalid";
  if (profile.source === "legacy-standalone") return `legacy-standalone:${profile.fingerprint}`;
  return profile.fingerprint;
}

function taskRuleFiles(runtimeRoot, profile, typecheck) {
  const shared = ["bin/wl-skills.js", "package.json", "lib/project/kit-profile.cjs", "lib/project/profile-catalog.cjs", "lib/page-delivery-intent.cjs",
    "lib/project/kit-options.cjs", "lib/project/related-tests.cjs", "lib/validate-config.js", "lib/project/target-scope.cjs", "lib/project/profile-boundary.cjs", "lib/task-observability.cjs", "lib/validation-scope.js", "lib/safe-fix.js", "lib/validation-files.js", "lib/validation-cache.js"];
  const profileFiles = profile.valid ? [`profiles/${profile.id}/profile.json`, "profiles/common/profile.json",
    ...profile.manifest.standards, ...[profile.manifest.validator].filter(Boolean)] : [];
  const implementation = profile.id === "wl-jh" && profile.valid
    ? ["lib/ast-rules.js", "lib/form-field-analysis.js", "lib/api-contract.js", "lib/page-spec.js", "lib/change-scope.js", "lib/page-scope-witness.js",
      "profiles/wl-jh/legacy-table-rules.cjs", "profiles/wl-jh/options.cjs", "profiles/wl-jh/templates/pagination.cjs", "profiles/wl-jh/templates/master-detail.cjs",
      "lib/backend-workflow.js", "files/.wl-skills/standards", `files/${DELIVERY_PROFILE_RESOURCE}`]
    : ["lib/adapters/vue-source.cjs", "lib/adapters/vue-profile-validation.cjs"];
  if (profile.id === "robot-admin" && profile.valid) implementation.push("profiles/robot-admin/route-validation.cjs", "profiles/robot-admin/template-bindings.cjs",
    "profiles/robot-admin/task-guidance.cjs", "profiles/robot-admin/templates/list-table.cjs", "profiles/robot-admin/delivery-intent.cjs",
    "profiles/robot-admin/delivery-policy.cjs", "profiles/robot-admin/delivery-progress.cjs",
    "profiles/robot-admin/native-check.cjs", "lib/commands/verify-project.cjs", "lib/project/profile-diff.cjs", "lib/change-scope.js", "lib/page-scope-witness.js");
  if (typecheck) implementation.push("lib/typescript-check.cjs");
  return [__filename, ...new Set([...shared, ...implementation, ...profileFiles])].map(file => path.resolve(runtimeRoot, file));
}

function currentValidationKey(root, record, profile) {
  if (!["validate", "validate-page"].includes(record.tool) || record.targets?.length !== 1) return undefined;
  const changeRange = record.summary?.changeRange;
  if (changeRange) return `validate-diff:${changeRange.mergeBase}:${changeRange.head}`;
  try {
    const { acceptsProfileValidationFile } = require("./adapters/vue-profile-validation.cjs");
    const scope = validationPageScope(root, record.targets[0], { acceptFile: relative => acceptsProfileValidationFile(profile, relative) });
    const historicalPageEntry = path.posix.basename(scope) === "index.vue" && record.checkedFiles?.some(file => file.path === scope);
    return `validate:${JSON.stringify([historicalPageEntry ? path.posix.dirname(scope) : scope])}`;
  } catch {
    return undefined;
  }
}

function projectEvidencePaths(root, candidates) {
  return candidates.filter((candidate) => fs.existsSync(candidate)).map((candidate) => projectEvidencePath(root, candidate)).filter(Boolean);
}

function evidenceRelative(root, target) {
  const relative = path.relative(root, target);
  return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) ? relative.replace(/\\/g, "/") : null;
}

function projectEvidencePath(root, candidate) {
  const physical = fs.realpathSync(candidate);
  const local = evidenceRelative(root, physical);
  if (local) return local;
  const dependency = path.join(root, "node_modules", pkg.name);
  if (!fs.existsSync(dependency)) return null;
  const internal = evidenceRelative(fs.realpathSync(dependency), physical);
  // The shared reader still verifies package identity and its own realpath boundary.
  return internal ? `node_modules/${pkg.name}/${internal}` : null;
}

function initialDecision(input, catalog) {
  const active = taskIntent.analyzeTask(input.task).activeText;
  const routedCatalog = conditionalCatalog(input, catalog);
  const explicit = input.skill && routedCatalog.find((skill) => skill.id === input.skill);
  const gitOnly = !explicit && gitOnlyTask(active, routedCatalog);
  const currentPolicy = wlTaskPolicy();
  if (/查询反馈|查询提示/u.test(active) && (changeScope.scopeKind(input.task) === "batch-pages" ||
    input.targets?.some(target => /^src\/(?:views|pages)(?:\/|$)/u.test(target)))) {
    currentPolicy.domainKeywords.push("查询反馈", "查询提示");
  }
  const policy = gitOnly ? { ...currentPolicy, domainKeywords: ["Git", "提交", "推送", "合并", "分支"], baselineRules: ruleIds(["08"]), baselineChecks: [] } : currentPolicy;
  const selectedInput = explicitInput(input, gitOnly ? [] : routedCatalog, explicit);
  let decision = core.evaluateTask({ ...selectedInput, policy });
  if (explicit) {
    const reason = `显式选择 ${explicit.name}（${explicit.id}）；动作许可仍依据原始任务判定`;
    decision = { ...decision, selectionEvidence: "explicit-skill-id", reasons: [reason], reason };
  }
  decision = retainIndependentStages(decision, input, routedCatalog, catalog, active, policy);
  return applySkillPolicy(decision, input, catalog);
}

function gitOnlyTask(active, catalog) {
  const onlyGit = /(?:git\s+(?:commit|push|pull|status|diff)|提交|推送|合并|分支)/i.test(active) && !/生成|创建页面|修改|修复|实现|重构|新增/i.test(active);
  return onlyGit && !catalog.some((skill) => skill.baselinePolicy === "own-domain" && skill.triggers.some((trigger) => taskIntent.phraseMatches(active, trigger)));
}

function explicitInput(input, catalog, explicit) {
  if (!explicit) return { ...input, catalog };
  const signals = Array.isArray(input.context?.signals) ? input.context.signals : [];
  return { ...input, context: { ...input.context, domainRelevant: true, signals: [...signals, explicit.id] }, catalog: [{ ...explicit, triggers: [], negative: [], contexts: [explicit.id] }] };
}

function retainIndependentStages(decision, input, catalog, canonical, active, policy) {
  if (input.skill) return decision;
  const match = taskIntent.phraseMatcher(active);
  const independent = catalog.filter((skill) => skill.baselinePolicy === "own-domain" && skill.triggers.some(match));
  const pageCreation = /(?:创建|新建|新增|生成|实现|开发)[^，。；;\n]{0,16}(?:页面|管理页|列表页)/i.test(active);
  const clauses = independentClauseSkills(input, canonical, active, policy);
  if (independent.length < 2 && clauses.length < 2 && !(independent.length && pageCreation)) return decision;
  const ids = [...new Set([...independent.map((skill) => skill.id), ...clauses, ...(pageCreation ? ["page-codegen"] : [])])];
  const reason = "任务包含多个独立能力，请分别执行明确的阶段并复用同一 runId，或指定本次能力";
  return { ...decision, status: "ambiguous", selectedSkills: [], skillDetails: [], requiredFiles: [], requiredChecks: [...policy.baselineChecks], requiredRules: [...policy.baselineRules], reasons: [reason], reason, independentSkills: ids };
}

function independentClauseSkills(input, catalog, active, policy) {
  const clauses = active.split(/，|；|(?:并且|同时|然后|并|以及|和)(?=\s*(?:请|再|另外|创建|新建|新增|生成|修改|修复|检查|审计|同步|解析|抽取|提取|整理|给|为))/);
  if (clauses.length < 2) return [];
  return [...new Set(clauses.flatMap((task) => core.evaluateTask({ ...input, task, catalog: conditionalCatalog({ ...input, task }, catalog), policy }).selectedSkills))];
}

function matchedIntents(skill, text) {
  const patterns = [...(skill.intentPatterns || []), ...(skill.queryPatterns || []), ...(skill.localChecks || []).map(entry => entry.pattern)];
  return patterns.flatMap(pattern => text.match(new RegExp(pattern, "gi")) || []);
}

function conditionalCatalog(input, catalog) {
  const active = taskIntent.analyzeTask(input.task).activeText;
  const menuOrder = changeScope.menuOrderMatch(active);
  const match = taskIntent.phraseMatcher(active);
  const platformPageName = /^(?:请|帮我|给我)?\s*(?:创建|新建|新增)(?:一个)?(?:菜单|字典|权限|审批流程?)(?:模板)?(?:管理)?(?:列表)?(?:页(?:面)?|界面)(?:代码)?$/u.test(active);
  const routed = catalog.map((skill) => {
    const exclusions = (skill.negativePatterns || []).map((pattern) => new RegExp(pattern, "i"));
    const relevant = exclusions.length ? active.split(/，|；|(?:并|同时|以及)(?=\s*(?:请|再|创建|新增|新建|查询|同步|给|为))/).filter((clause) => !exclusions.some((pattern) => pattern.test(clause))).join("，") : active;
    const condition = skill.triggerCondition;
    const quantified = matchedIntents(skill, relevant);
    const declared = exclusions.length ? skill.triggers.filter(relevant === active ? match : taskIntent.phraseMatcher(relevant)) : skill.triggers;
    if (skill.id === "menu-sync" && menuOrder) quantified.push(menuOrder);
    const triggers = [...new Set([...declared, ...quantified])];
    if (!condition || triggerEvidence(input, condition)) return { ...skill, triggers };
    return { ...skill, triggers: triggers.filter((word) => !condition.triggers.includes(word)) };
  });
  // 名称里的“角色/权限/字典”不代表独立动作；完整对象“权限管理菜单”
  // 应由菜单能力处理。带并列词或另一动作的命中保留，交给复合请求判定。
  const text = active.toLowerCase();
  const hits = routed.filter((skill) => skill.baselinePolicy === "own-domain").flatMap((skill) => skill.triggers.filter(match).map((trigger) => ({ id: skill.id, trigger, start: text.indexOf(trigger.toLowerCase()), end: text.indexOf(trigger.toLowerCase()) + trigger.length })));
  return routed.map((skill) => ({
    ...skill,
    triggers: platformPageName && skill.baselinePolicy === "own-domain" ? []
      : skill.triggers.filter((trigger) => !hits.some((inner) => inner.id === skill.id && inner.trigger === trigger && hits.some((outer) => containsObjectName(text, inner, outer)))),
  }));
}

function containsObjectName(text, inner, outer) {
  if (outer.id === inner.id || outer.start > inner.start || outer.end < inner.end || outer.trigger.length <= inner.trigger.length) return false;
  const surrounding = text.slice(outer.start, inner.start) + text.slice(inner.end, outer.end);
  return !/并|同时|以及|和|及|、|然后|创建|新增|同步|查询|授权|分配/.test(surrounding);
}

function menuOrderingPolicy(backend, task, active, action) {
  const menuOrder = backend.some((skill) => skill.id === "menu-sync") && changeScope.menuOrderMatch(active);
  // 特定菜单表达已经命中，重新确认动作时保留原请求的工具禁用等约束。
  const resolvedAction = menuOrder && action.mode === "unspecified"
    ? taskIntent.analyzeTask(`调整菜单顺序，${task}`).action : action;
  return { menuOrder, action: resolvedAction };
}

function resolveBackendAction(backend, input, active, original) {
  const ordered = menuOrderingPolicy(backend, input.task, active, original);
  const existing = ordered.action.mode === "inspect" && taskIntent.inspectsExisting(active);
  const queryOnly = !ordered.menuOrder && (existing || isQueryOnly(backend, active));
  const explicit = backend.some(skill => matchedIntents(skill, active).length);
  if (ordered.action.mode !== "unspecified" || !explicit) return { action: ordered.action, queryOnly };
  const { action } = taskIntent.analyzeTask(`${queryOnly ? "查询" : "创建"}，${input.task}`);
  return { action, queryOnly };
}

function applySkillPolicy(decision, input, catalog) {
  const selected = catalog.filter((skill) => decision.selectedSkills.includes(skill.id));
  const backend = selected.filter((skill) => skill.baselinePolicy === "own-domain");
  if (!backend.length) return decision;
  const active = taskIntent.analyzeTask(input.task).activeText;
  const hasFrontend = includesFrontend(decision.taskEvidence, wlStandardMap().frontendEvidence);
  const baselineRules = hasFrontend ? decision.baselineRules : [];
  const flowDecision = flowReadOnlyDecision({ backend, decision, active, baselineRules, hasFrontend, task: input.task });
  if (flowDecision) return flowDecision;
  const { action: requested, queryOnly } = resolveBackendAction(backend, input, active, decision.action);
  const tools = backendTools(backend[0].domain, active, queryOnly);
  if (!tools.length) return unsupportedBackendOperation(decision, active);
  const backendWorkflow = workflowFor(decision.taskEvidence, queryOnly, tools, backend.map(skill => skill.domain));
  const action = backendAction(decision.taskEvidence, requested, backendWorkflow.goal);
  return { ...decision, baselineRules, action, taskEvidence: { ...decision.taskEvidence, action },
    requiredRules: [...new Set([...baselineRules, ...selected.flatMap((skill) => skill.rules)])],
    requiredChecks: [...new Set([...(hasFrontend ? FRONTEND_POLICY.baselineChecks : []), ...selected.filter((skill) => skill.baselinePolicy !== "own-domain").flatMap((skill) => skill.checks),
      ...backendWorkflow.stages.map(stage => "backend-" + stage)])],
    backendWorkflow,
  };
}

function unsupportedBackendOperation(decision, active) {
  const reason = /角色.*(?:菜单|权限)/u.test(active)
    ? "当前可查询角色或可分配菜单，但无法查询指定角色已有的授权菜单。"
    : "当前业务工具不支持此操作。请在目标系统确认具体对象和可用入口。";
  return { ...capabilityGap(decision, reason, "先核对目标系统提供的只读接口，未核实前不提交任何变更。"),
    requiredChecks: [], requiredRules: [], baselineRules: [] };
}

function backendTools(domain, active, query) {
  if (/删除|移除/u.test(active) && ["backend-dictionary", "backend-permission"].includes(domain)) return [];
  if (domain === "backend-approval-flow") return [query ? "wls_flow_query" : "wls_flow_change"];
  if (domain === "backend-dictionary") return [query ? "wls_dict_query" : "wls_dict_upsert"];
  if (domain === "backend-menu") return menuTools(active, query);
  return permissionTools(active, query);
}

function menuTools(active, query) {
  if (query) return ["wls_menu_query"];
  if (/删除|移除|\bdelete\b/iu.test(active)) return ["wls_menu_delete"];
  if (/报告|sys_menu_info/iu.test(active)) return ["wls_menu_sync_from_report"];
  return ["wls_menu_upsert"];
}

function permissionTools(active, query) {
  if (/可授权菜单|可分配菜单/u.test(active) && query) return ["wls_assignable_menus_query"];
  if (query && /角色(?:的|已|已经|当前|绑定|分配|授权|有|哪些|了|拥有|可用|能访问|能看到){0,7}(?:菜单|权限)/u.test(active)) return [];
  if (/授权|分配|授予|赋予/u.test(active) && !query) return ["wls_role_assign_menus"];
  if (/动作|权限码|按钮权限/u.test(active)) return [query ? "wls_action_query" : "wls_action_upsert"];
  return [query ? "wls_role_query" : "wls_role_upsert"];
}

function isQueryOnly(backend, active) {
  return backend.every((skill) => {
    const queryPatterns = skill.queryPatterns || [];
    return queryPatterns.some(pattern => new RegExp(pattern, "i").test(active))
      && !(skill.intentPatterns || []).some(pattern => new RegExp(pattern, "i").test(active));
  });
}

function flowReadOnlyDecision({ backend, decision, active, baselineRules, hasFrontend, task }) {
  const skill = backend[0];
  if (backend.length !== 1 || skill.id !== "approval-flow" || [...skill.intentPatterns, ...skill.queryPatterns].some(pattern => new RegExp(pattern, "i").test(active))) return null;
  const checks = skill.localChecks.filter(({ pattern }) => new RegExp(pattern, "i").test(active)).map(({ check }) => check);
  if (!checks.length) return null;
  const action = decision.action.mode === "unspecified" ? taskIntent.analyzeTask(`${checks.includes("flow-template-generate") ? "生成" : "检查"}，${task}`).action : decision.action;
  return { ...decision, baselineRules, action, taskEvidence: { ...decision.taskEvidence, action }, requiredRules: [...new Set([...baselineRules, ...skill.rules])],
    requiredChecks: [...new Set([...(hasFrontend ? FRONTEND_POLICY.baselineChecks : []), ...checks])] };
}

function triggerEvidence(input, condition) {
  const task = taskIntent.analyzeTask(input.task).activeText;
  if (condition.taskKeywords.some((word) => taskIntent.phraseMatches(task, word))) return true;
  return (input.targets || []).some((target) => targetTriggerEvidence(target, condition));
}

function targetTriggerEvidence(target, condition) {
  const normalized = String(target).replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  return condition.targetExtensions.some((extension) => normalized.endsWith(extension))
    || condition.targetNames.includes(path.posix.basename(normalized))
    || condition.targetDirectories.some((directory) => normalized === directory || normalized.startsWith(`${directory}/`));
}

function decideTask(input, profile) {
  if (profile && profile.id !== "wl-jh") return configuredDecision(input, profile);
  const catalog = taskCatalog(profile);
  let decision = initialDecision(input, catalog);
  if (input.skill && !catalog.some((skill) => skill.id === input.skill)) return capabilityGap(decision, `本包未发布专项 Skill：${input.skill}`);
  if (FRONTEND_POLICY.unsupportedIntents.some((intent) => taskIntent.phraseMatches(input.task, intent))) return capabilityGap(decision, "本包页面实现器目前只支持 Vue；所请求框架没有已发布的执行器");
  decision = applyPageDelivery(input, profile, catalog, wlTaskPolicy(), decision);
  if (decision.pageDelivery?.blocked) return decision;
  if (decision.status === "ambiguous") return suggestStages(decision, catalog);
  if (decision.applicable === true) completeWlRuleDetails(decision, input);
  return decision;
}

function pageDeliveryGap(decision, stage, reason, next) {
  return { ...capabilityGap(decision, reason, next), backendWorkflow: undefined, baselineRules: [], requiredRules: [], requiredChecks: [],
    pageDelivery: { stage, blocked: true, next } };
}

function pageDeliveryPolicy(delivery, profile, catalog) {
  const { stage } = delivery;
  const profileId = profile?.id || "wl-jh";
  if (stage === "render-prototype") return { reason: "Kit 没有可执行的原型绘制或预览能力。",
    next: delivery.compound ? "先用设计工具产出原型并确认，随后单独发起前端编码任务。" : "用设计能力产出原型。已有原型或截图时，可以另外发起页面规格提取任务。" };
  if (stage === "parse-specification") return catalog.some(skill => skill.id === delivery.skill)
    ? { skill: delivery.skill, next: "核对来源与页面规格（字段、交互和接口），确认后使用同一 runId 单独判定页面代码生成阶段。" }
    : { reason: `预设 ${profileId} 没有已适配的原型或需求解构技能。`, next: "提供已确认的页面字段、交互和实际接口，再按本项目预设支持的范围实现。" };
  if (stage === "inspect-code") return { skill: "convention-audit", next: "针对目标页面运行当前预设的 validate，核对实际扫描与规则覆盖。" };
  return productionPolicy(delivery, profile, profileId, catalog);
}

function productionPolicy(delivery, profile, profileId, catalog) {
  if (!catalog.some(skill => skill.id === "page-codegen")) return { reason: `预设 ${profileId} 没有适用的页面代码生成技能。`,
    next: configuredGapSuggestion(profile) || "按目标项目技术栈预览可用预设，经确认后再绑定或改用项目自己的开发入口。" };
  if (profileId === "robot-admin" && (delivery.unsupportedRobot || delivery.platform || delivery.apiDesign)) return {
    reason: "RobotAdmin 的页面生成目前覆盖普通只读远程列表和行详情抽屉。所请求的页面形态、接口设计或平台操作超出该能力。",
    next: "可生成只读查询列表，按需从当前行展示详情。独立详情页、写操作或额外接口需要另行确认。" };
  if (profileId === "robot-admin" && !delivery.readOnlyList) return {
    reason: "当前任务没有明确说明是否生成 RobotAdmin 已适配的普通只读列表。",
    next: "若要生成查询列表，请写明列表用途并提供真实的现有接口及字段；其他页面形态按项目自身能力实现。" };
  return { skill: "page-codegen", next: delivery.fromSource
    ? "先核对原始材料、页面规格和实际接口，再生成所选预设的页面源码并验证。"
    : "确认页面范围和实际接口，再按所选预设生成页面源码并验证。" };
}

function foreignRequest(stage, active, decision) {
  return stage === "produce-code" && require("./project/profile-boundary.cjs").requestedForeignPreset(active, decision.taskEvidence.activeText);
}

function applyPageDelivery(input, profile, catalog, policy, decision) {
  const active = profile?.id ?? "wl-jh";
  const delivery = pageDeliveryIntent(decision.taskEvidence.activeText, input.targets, active === "robot-admin")
    || (active === "wl-jh" && pageInspectionFallback(decision));
  if (!delivery && input.skill !== "page-codegen") return decision;
  const stage = delivery ? delivery.stage : "produce-code";
  const task = generationRequest(decision.taskEvidence).replaceAll("`", "");
  const choice = generationChoice(stage, active, task, profile, decision, input.projectRoot);
  if (choice.gap) return choice.gap;
  const result = delivery ? routeDelivery(input, profile, catalog, policy, decision, delivery) : decision;
  return pageWithTable(restrictPageWrites(result, stage, task), choice.component, delivery);
}

function pageWithTable(plan, component, delivery) {
  if (component && plan.pageDelivery && plan.selectedSkills.includes("page-codegen")) {
    plan.pageDelivery.tableComponent = component;
    plan.pageDelivery.pattern = delivery?.rowDetail ? "list-detail" : "list";
  }
  return plan;
}

function generationChoice(stage, active, task, profile, decision, root) {
  if (stage !== "produce-code") return {};
  const foreign = foreignRequest(stage, active, decision);
  if (foreign) return { gap: pageDeliveryGap(decision, stage, `目标项目绑定 ${active}，请求使用的是 ${foreign} 的组件。`,
    "核对目标工程和组件，迁移前请预览对应预设并确认范围。") };
  if (active === "robot-admin") {
    const choice = robotGuidance.chooseListTable(task, root);
    return choice.error ? { gap: pageDeliveryGap(decision, stage, choice.error,
      "核对选定组件和依赖后重新判定任务，已有页面可用 validate-page 检查。") } : choice;
  }
  if (active !== "wl-jh") return {};
  const mismatch = require("../profiles/wl-jh/options.cjs").conflict(task, profile?.options);
  return mismatch ? { gap: pageDeliveryGap(decision, stage, mismatch, "用 wl-skills config show 核对生效组件，确认可用实现后再生成。") } : {};
}

function restrictPageWrites(decision, stage, task) {
  if (stage !== "produce-code" || !decision.selectedSkills.includes("page-codegen") || !previewOnly(task)) return decision;
  const action = { ...decision.action, mode: "plan", checksAllowed: false };
  return { ...decision, action, taskEvidence: { ...decision.taskEvidence, action }, requiredChecks: [], backendWorkflow: undefined,
    pageDelivery: { stage, previewOnly: true, next: "本次仅提供方案或预览，不写入页面。确认生成后，请用同一 runId 重新说明任务及目标。" } };
}

function routeDelivery(input, profile, catalog, policy, decision, delivery) {
  const { stage } = delivery;
  const guidance = pageDeliveryPolicy(delivery, profile, catalog);
  if (guidance.reason) return pageDeliveryGap(decision, stage, guidance.reason, guidance.next);
  if (delivery.compound && !input.skill) {
    const reason = "页面生成与其他阶段或平台操作同时提出。请按实际顺序使用同一 runId 分别判定。";
    return { ...decision, status: "ambiguous", backendWorkflow: undefined, selectedSkills: [], skillDetails: [], requiredFiles: [], requiredChecks: [],
      reasons: [reason], reason, pageDelivery: { stage, next: guidance.next } };
  }
  return pageDeliverySkillResult({ input, catalog, policy, decision, stage, guidance });
}

function pageDeliverySkillResult({ input, catalog, policy, decision, stage, guidance }) {
  const skill = catalog.find(item => item.id === guidance.skill);
  if (!skill || decision.status === "ambiguous") return decision;
  if (input.skill && input.skill !== skill.id) {
    return stage === "produce-code" ? decision : pageDeliveryGap(decision, stage,
      `当前任务应由 ${skill.name}（${skill.id}）处理，指定的 Skill ${input.skill} 与该阶段不匹配。`, guidance.next);
  }
  const selected = decision.selectedSkills.includes(skill.id) ? decision : core.evaluateTask({ ...explicitInput(input, catalog, skill), policy });
  const action = pageDeliveryAction(stage, selected.action, input.task);
  if (action.mode === "explain" || action.mode === "plan") {
    return { ...selected, action, taskEvidence: { ...selected.taskEvidence, action },
      requiredChecks: [], pageDelivery: { stage, next: "只介绍当前项目适用的步骤和条件，不生成文件或运行检查。" } };
  }
  return { ...selected, action, taskEvidence: { ...selected.taskEvidence, action },
    requiredChecks: stage === "parse-specification" ? [] : selected.requiredChecks,
    pageDelivery: { stage, next: guidance.next } };
}

function pageDeliveryAction(stage, action, task) {
  if (action.mode === "explain" || action.mode === "plan") return action;
  if (stage === "inspect-code" && action.mode === "unspecified") return taskIntent.analyzeTask("检查页面，" + task).action;
  if (stage === "inspect-code") return { ...action, mode: "inspect" };
  if (stage === "produce-code" && action.mode !== "apply") return taskIntent.analyzeTask(`生成页面，${task}`).action;
  return action;
}

function completeWlRuleDetails(decision, input) {
  const signals = `${taskIntent.analyzeTask(input.task).activeText} ${(input.context?.signals || []).join(" ")}`.toLowerCase();
  const frontendConditions = decision.backendWorkflow && decision.baselineRules.length === 0 ? [] : wlStandardMap().conditional;
  const conditional = frontendConditions.filter((entry) => entry.keywords.some((word) => signals.includes(word.toLowerCase()))).flatMap((entry) => entry.rules);
  decision.requiredRules = [...new Set([...decision.requiredRules, ...ruleIds(conditional)])];
  decision.ruleDetails = decision.requiredRules.map((id) => ({ id, name: fs.readFileSync(path.join(files, `.wl-skills/standards/${id}.md`), "utf8").match(/^#\s+(.+)$/m)?.[1] || id, source: `.wl-skills/standards/${id}.md` }));
  decision.requiredFiles = [...new Set([...decision.requiredFiles, ...decision.ruleDetails.map((rule) => rule.source), ".wl-skills/standards/task-map.json"])];
}

function capabilityGap(decision, reason, suggestion = "提交本包专项能力/规则/执行器提案，经测试和人工审阅后再启用；不自动修改技能") {
  return { ...decision, routingStatus: decision.status, status: "gap", applicable: true, ready: false, selectedSkills: [], skillDetails: [], requiredFiles: [], reasons: [...decision.reasons, reason], reason, gaps: [{ reason, suggestion }] };
}

function hostDiagnostic(opts) {
  const skillPaths = Object.values(opts.profile.manifest?.skills || {}).map(resource => packageResource(resource).physicalPath);
  const report = core.doctorHost({ ...opts, skillPaths, gatewayPath: GATEWAY_PATH });
  const kitProfile = profileInfo(opts.profile);
  const profileBinding = profileBindingGuidance(kitProfile, report.scope);
  if (!profileBinding) return { ...report, kitProfile, summary: addCoverageNotice(report.summary, kitProfile) };
  return { ...report, kitProfile, profileBinding, summary: `${report.summary}\n${profileBinding.message}`,
    nextActions: [...report.nextActions, ...profileBinding.actions] };
}

function inputOptions(input) {
  return taskOptions(input.projectRoot || process.env.WL_PROJECT_ROOT || process.cwd(), { runId: input.runId, targets: input.targets || [], scope: input.scope });
}

function resolveInputScope(input) {
  return resolveKitScope({ projectRoot: input.projectRoot || process.env.WL_PROJECT_ROOT || process.cwd(), targets: input.targets || [] });
}

function runTaskAction(action, input = {}) {
  const resolved = resolveInputScope(input);
  if (input.eventId !== undefined) {
    if (action !== "status") throw new Error("eventId 仅用于 status 读取单条历史记录。");
    return core.readEvent({ projectRoot: resolved.projectRoot, packageName: pkg.name, runId: input.runId, eventId: input.eventId });
  }
  return currentTaskAction(action, input, resolved);
}

function currentTaskAction(action, input, resolved) {
  const opts = inputOptions({ ...input, projectRoot: resolved.projectRoot, targets: resolved.targets, scope: resolved.scope });
  const { profile } = opts;
  const task = input.task || "";
  if (action === "status") return taskStatus(opts);
  if (action === "doctor-host") return hostDiagnostic({ ...opts, host: input.host || "unknown" });
  if (resolved.scope.status !== "applicable") return taskResultReadiness(core.attachNotice(projectScope.excludedDecision(resolved.scope), opts), opts);
  if (!profile.valid) {
    const reason = profile.diagnostics.join("；");
    const scope = { ...resolved.scope, status: "needs-context", reason: "kit-profile-invalid" };
    return taskResultReadiness(core.attachNotice({ ...projectScope.excludedDecision(scope), reason, reasons: [reason],
      missingInputs: ["有效的 Kit 预设标识"], kitProfile: profileInfo(profile) }, opts), opts);
  }
  const decision = resolvedTaskDecision(input, opts, resolved.scope, task);
  separateContextTargets(decision, opts);
  if (action !== "task" || decision.suggestedSteps) return taskResultReadiness(core.attachNotice(decision, opts), opts);
  const record = core.startTask({ ...opts, task, decision });
  return taskResultReadiness(core.attachNotice({ ...record.decision, ...record }, opts), opts);
}

function separateContextTargets(decision, opts) {
  if (decision.backendWorkflow && !decision.requiredChecks.includes("validate") && opts.targets.length) {
    // The host may supply the active editor. Project boundaries have already
    // been checked. Do not require coverage or capture its unrelated contents.
    decision.contextTargets = opts.targets;
    opts.targets = [];
  }
}

function taskStatus(opts) {
  let options = opts;
  let status = core.readStatus(options);
  if (!status.decision && status.historicalRecordsCount && status.executionStatus === "not-executed") {
    const legacy = resolveKitProfile(opts.projectRoot, { legacyStandalone: true });
    if (legacy.source === "legacy-standalone" && status.records.some(record => record.evidenceBoundary?.scope === taskEvidenceScope(legacy))) {
      options = taskOptions(opts.projectRoot, { scope: opts.scope, profile: legacy, runId: status.runId });
      status = core.readStatus(options);
    }
  }
  return taskResultReadiness(scopeStatus(status, options), options);
}

function resolvedTaskDecision(input, opts, scope, task) {
  const { profile } = opts;
  const robotScope = profile.id === "robot-admin" ? changeScope.robotScopeIntent({ task, targets: opts.targets, pageScope: input.pageScope }) : null;
  const detected = decideTask({ task, targets: opts.targets, projectRoot: opts.projectRoot, context: input.context, skill: input.skill, robotScope, pageScope: input.pageScope }, profile);
  const attachScope = { "wl-jh": changeScope.attachScope, "robot-admin": changeScope.attachRobotScope }[profile.id];
  const decision = attachScope ? attachScope(detected, { ...input, targets: opts.targets }, opts.projectRoot, robotScope) : detected;
  decision.scope = scope;
  decision.kitProfile = profileInfo(profile);
  if (profile.id === "robot-admin" && decision.applicable && !decision.pageDelivery?.blocked && !decision.pageDelivery?.previewOnly) {
    decision.projectVerification = robotGuidance.projectVerification(decision, opts.projectRoot, opts.targets);
  }
  assetReadiness(decision, opts.projectRoot, profile);
  return decision;
}

function scopeStatus(result, opts) {
  if (!matchingScopePlan(result, opts.evidenceBoundary)) return result;
  const assessment = changeScope.assessScope(opts.projectRoot, result);
  if (!assessment) return result;
  const failed = assessment.checks.some(check => check.status === "failed");
  const pending = assessment.checks.filter(check => check.status !== "passed").map(check => check.id);
  const updated = core.attachNotice({ ...result, changeScopeVerification: assessment, pendingChecks: [...new Set([...result.pendingChecks, ...pending])],
    validationStatus: failed ? "failed" : pending.length && result.validationStatus === "passed" ? "partial" : result.validationStatus }, opts);
  return scopeNotice(updated, assessment);
}

function matchingScopePlan(status, boundary) {
  const plan = status.records.findLast(record => record.kind === "task-decision");
  return plan?.evidenceBoundary?.scope === boundary.scope
    && (boundary.planEventId === undefined || boundary.planEventId === plan.eventId);
}

function scopeNotice(result, assessment) {
  const checks = assessment.checks.filter(check => check.status !== "passed");
  const observed = checks.map(check => ({ code: check.status, tool: "status-read-only", check: check.id, message: check.reason.slice(0, 1000) }));
  result.notice.validationIssues = [...observed, ...result.notice.validationIssues.filter(issue => !checks.some(check => check.id === issue.check))].slice(0, 50);
  const detail = checks.map(check => `${check.id}=${check.status}：${check.reason}`).join("；").slice(0, 2000);
  result.notice.summary += `\n状态读取时范围核验：${detail || "当前源码范围检查通过；不增加工具执行记录"}`;
  result.notice.usageChain = result.notice.usageChain.map(stage => stage.stage === "validation" ? { ...stage, currentScopeChecks: assessment.checks, evidence: "current-source-baseline-comparison; no new execution receipt" } : stage);
  if (checks.length) result.notice.nextActions.unshift({ code: "resolve-current-scope", message: "查看 changeScopeVerification 的当前范围差异/缺漏，按原授权修复并复验；状态读取没有新增执行记录。" });
  return result;
}

function taskResultReadiness(result, opts) {
  const kitProfile = profileInfo(opts.profile);
  const current = currentProfileResult(result, kitProfile, opts);
  const effective = projectResult(current, opts, { packageName: pkg.name, packageVersion: pkg.version }).integration;
  const profileBinding = profileBindingGuidance(kitProfile, opts.scope);
  const decision = current.decision || current;
  const { pageDelivery, projectVerification } = decision;
  const progress = kitProfile.id === "robot-admin" ? deliveryProgress(current, decision, opts.projectRoot) : null;
  const profileNotice = withProfileNotice(current.notice, kitProfile, profileBinding);
  const deliveryNotice = progress ? withDeliveryProgress(profileNotice, pageDelivery, progress) : withPageDeliveryNotice(profileNotice, pageDelivery, current.planStale);
  const notice = withBackendNotice(withRobotProjectNotice(deliveryNotice, projectVerification, current.planStale), decision, current);
  const ready = projectReady(kitProfile, effective);
  return compactScopeResult({ ...current, kitProfile, ...(profileBinding ? { profileBinding } : {}), ...(progress ? { deliveryProgress: progress } : {}),
    notice: ready && !current.records ? withRelatedTests(notice, decision, opts) : notice, ready });
}

function projectReady(profile, effective) {
  return profile.valid && effective.scope?.status === "applicable" && effective.ready === true;
}

function withDeliveryProgress(notice, delivery, progress) {
  if (!notice) return notice;
  const labels = { "scenario-output": "场景产物", "kit-static": "Kit 静态检查", "project-native": "项目原生验收" };
  const statuses = { passed: "已验证", failed: "未通过", partial: "部分验证", unverified: "待验证", stale: "证据过期", "not-applicable": "本次不适用" };
  const readout = progress.stages.map(stage => `${labels[stage.id]} ${stage.status === "passed" && stage.tool === "scenario-render" ? "已生成" : statuses[stage.status]}`).join("；");
  const { message, code: stageAction, argv } = progress.nextAction;
  const action = { code: "page-delivery-next", message, stageAction, ...(argv ? { argv } : {}) };
  const pageDelivery = delivery ? { ...delivery, next: action.message } : undefined;
  const reason = delivery?.blocked ? `\n${notice.reason}` : "";
  return { ...notice, ...(pageDelivery ? { pageDelivery } : {}), deliveryProgress: progress,
    summary: `${notice.summary}${reason}\n${readout}\n下一步：${action.message}`,
    nextActions: [...notice.nextActions.filter(({ code }) => code !== action.code), action] };
}

function withRobotProjectNotice(notice, guidance, stale) {
  if (!notice || !guidance) return notice;
  const live = notice.deliveryProgress?.stages.find(stage => stage.id === "project-native");
  const next = { ...notice, projectVerification: live ? { ...guidance, checks: live.checks } : guidance };
  if (stale) return next;
  const { instructions } = guidance;
  const readout = instructions.availability === "available" ? "项目规范 AGENTS.md 已列入任务依据，读取仍待验证"
    : "当前项目未发现可读取的 AGENTS.md，项目规范仍待补证";
  return { ...next, nextActions: robotProjectActions(notice.nextActions, guidance, live),
    summary: `${notice.summary}\n${readout}` };
}

function robotProjectActions(nextActions, { checks, mcp, editor }, live) {
  const available = checks.filter(check => check.availability === "available");
  const missing = checks.filter(check => check.availability !== "available");
  const actions = [...nextActions];
  if (editor) actions.push({ code: "robot-edit-session", message: editor.message });
  if (available.length && !live) actions.push({ code: "robot-project-checks",
    message: `按实际改动核对 RobotAdmin 项目验证，结果单独留证：${available.map(check => check.argv.join(" ")).join("、")}。` });
  if (missing.length) actions.push({ code: "robot-project-checks-unavailable", message: `项目未声明脚本：${missing.map(check => check.id).join("、")}。核对项目当前命令。` });
  if (mcp) actions.push({ code: "robot-native-mcp-evidence", message: `按需在已连接的 RobotAdmin MCP 查证：${mcp.tools.map(tool => tool.name).join("、")}。实际调用待确认。` });
  return actions;
}

function withPageDeliveryNotice(notice, delivery, stale) {
  if (!notice || !delivery || stale) return notice;
  const action = { code: "page-delivery-next", message: delivery.next };
  const nextActions = (delivery.stage === "parse-specification" || delivery.previewOnly) && !delivery.blocked
    ? notice.nextActions.filter(({ code }) => !["execute-required-checks", "stay-in-scope"].includes(code))
    : notice.nextActions;
  const reason = delivery.blocked ? `\n${notice.reason}` : "";
  return { ...notice, pageDelivery: delivery, summary: `${notice.summary}${reason}\n下一步：${delivery.next}`, nextActions: [...nextActions, action] };
}

function addCoverageNotice(summary, kitProfile) {
  return kitProfile.coverageNotice ? `${summary}\n${kitProfile.coverageNotice}` : summary;
}

function withProfileNotice(notice, kitProfile, profileBinding) {
  if (!notice) return notice;
  const summary = addCoverageNotice(`${notice.summary}\nKit 预设=${kitProfile.valid ? kitProfile.id : "待确认"}`, kitProfile);
  if (!profileBinding) return { ...notice, kitProfile, summary };
  return { ...notice, kitProfile, profileBinding, summary: `${summary}\n${profileBinding.message}${profileEvidenceText(kitProfile)}`,
    nextActions: [...notice.nextActions, ...profileBinding.actions] };
}

function profileEvidenceText({ recommendation }) {
  if (recommendation?.projectStage !== "existing") return "";
  const evidence = recommendation.evidence.slice(0, 4).map(({ source, detail }) => `${source} · ${detail}`);
  return evidence.length ? `\n识别依据：${evidence.join("；")}` : "";
}

function currentProfileResult(result, kitProfile, opts) {
  const replan = replanReason(result.decision, kitProfile, opts.projectRoot);
  if (!replan) return result;
  return core.attachNotice({ ...result, planStale: true, stale: true, validationStatus: "stale",
    pendingChecks: [...new Set([...(result.pendingChecks || []), replan])] }, opts);
}

function replanReason(decision, kitProfile, projectRoot) {
  const oldProfile = decision?.kitProfile;
  if (oldProfile && (!kitProfile.valid || oldProfile.fingerprint !== kitProfile.fingerprint)) return "profile-replan";
  if (kitProfile.id === "robot-admin" && decision?.projectVerification && robotGuidance.sourcesChanged(decision.projectVerification, projectRoot)) {
    return "project-guide-replan";
  }
  return null;
}

function compactScopeResult(result) {
  const value = { ...result };
  if (value.changeScope) value.changeScope = compactScope(value.changeScope);
  if (value.decision?.changeScope) value.decision = { ...value.decision, changeScope: compactScope(value.decision.changeScope) };
  if (value.records) value.records = value.records.map(compactScopeResult);
  return value;
}

function compactScope(scope) {
  const { files: capturedFiles, pages, ...baseline } = scope.baseline;
  const { witnesses, ...publicScope } = scope;
  const value = { ...publicScope, baseline: { ...baseline, fileCount: Object.keys(capturedFiles).length, pageCount: pages.length, pages: pages.slice(0, 200), truncated: pages.length > 200,
    fullInventory: "任务 recordPath 的 decision.changeScope.baseline（完整证据只保存在本地任务记录）" } };
  for (const key of ["affectedPages", "excludedPages", "linkedComponents", "separateProjects"]) {
    if (value[key]) { value[`${key}Count`] = value[key].length; value[key] = value[key].slice(0, 200); }
  }
  if (witnesses) value.explicitPageWitnesses = witnesses.named.slice(0, 30);
  return value;
}

function taskView(action, result, detail) {
  if (detail !== "summary" || action === "doctor-host" || result.historyOnly) return result;
  if (action === "status") return require("./task-status-view.cjs").compactTaskStatus(result);
  return require("./task-plan-view.cjs").compactTaskPlan(action, result);
}

function setDiagnosticExitCode(result) {
  if (result.entryReadiness !== "ready") process.exitCode = 1;
}

function taskCli(action, args, projectRoot) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    target: { type: "string", multiple: true }, project: { type: "string" }, text: { type: "string" },
    "run-id": { type: "string" }, host: { type: "string" }, skill: { type: "string" }, "page-scope": { type: "string" }, json: { type: "boolean" },
    detail: { type: "string" }, "event-id": { type: "string" },
  } });
  if (values.detail && !["summary", "full"].includes(values.detail)) {
    console.error("--detail 使用 summary 或 full。");
    process.exitCode = 1;
    return null;
  }
  const result = runTaskAction(action, { projectRoot: values.project || projectRoot, task: values.text || positionals.join(" "), targets: values.target, runId: values["run-id"], eventId: values["event-id"], host: values.host, skill: values.skill, pageScope: values["page-scope"] });
  if (action === "doctor-host") setDiagnosticExitCode(result);
  if (values.json) console.log(JSON.stringify(taskView(action, result, values.detail)));
  else if (action === "doctor-host") console.log(core.formatHostDiagnostic(result));
  else if (action === "status") console.log(`${core.formatStatus(result)}${formatScope(result)}`);
  else console.log(`${core.formatDecision(result)}${result.runId ? `\nrunId: ${result.runId}` : ""}${formatScope(result)}`);
  return result;
}

function formatScope(result) {
  const scope = result.decision?.changeScope || result.changeScope;
  if (!scope) return "";
  const details = result.changeScopeVerification;
  const body = details ? details.checks.map(check => `${check.id}=${check.status}: ${check.reason}`).join("\n")
    : scope.kind === "menu-order" ? "只允许已有菜单排序字段；页面目录、pages 注册分组和路由不得变更。"
      : `发现 ${scope.baseline.pageCount} 个页面候选（含独立页），声明影响 ${scope.affectedPagesCount} 页；静态扫描与功能验收分开记录。用 --json 查看候选，超过200页读取本地recordPath，用 --page-scope 明确范围、预期与排除理由。`;
  return `\n变更范围：${body}`;
}

function projectTaskResources(decision, projectRoot) {
  const resources = [];
  const formGuide = ".wl-skills/standards/frontend-form-prompt.md";
  if (decision.requiredRules.some(id => id.startsWith("11-")) && fs.existsSync(path.join(projectRoot, formGuide))) resources.push(formGuide);
  const pipeline = ".wl-skills/skills/_pipeline.md";
  if (decision.selectedSkills.some(id => ["spec-doc-parse", "prototype-scan", "page-codegen"].includes(id)) &&
    fs.existsSync(path.join(projectRoot, pipeline))) resources.push(pipeline);
  return resources;
}

function assetReadiness(decision, projectRoot, profile) {
  if (decision.applicable !== true) return;
  const resources = taskResources(decision, projectRoot, profile);
  const missing = resources.filter(resource => !isReadableAsset(resource.physicalPath)).map(resource => resource.resourceId);
  decision.resources = resources;
  decision.requiredFiles = resources.map(resource => resource.physicalPath);
  for (const rule of decision.ruleDetails || []) {
    const resource = resources.find(resource => resource.resourceId === rule.source);
    if (resource) { rule.resourceId = resource.resourceId; rule.source = resource.physicalPath; }
  }
  decision.ready = decision.ready !== false && missing.length === 0;
  decision.missingInputs = [...new Set([...(decision.missingInputs || []), ...missing])];
  if (missing.length) {
    decision.routingStatus ||= decision.status;
    decision.status = "gap";
    decision.reasons.push("本包所需 canonical Skill/规范不可读取");
    decision.reason = decision.reasons.join("；");
    decision.gaps.push({ reason: "本包所需 canonical Skill/规范不可读取", paths: missing, suggestion: "核对已安装的 Kit 版本与包资源完整性，再重新判定" });
  }
}

function taskResources(decision, projectRoot, profile) {
  const packageRoot = path.resolve(__dirname, "..");
  if (profile.id !== "wl-jh") {
    const resources = [...new Set(decision.requiredFiles)].map(resourceId =>
      packageResource(resourceId, resourceId.startsWith(".wl-skills/") ? `files/${resourceId}` : resourceId));
    const editor = decision.projectVerification?.editor;
    if (editor) resources.push(packageResource(editor.template));
    const instruction = decision.projectVerification?.instructions;
    if (instruction?.availability === "available") {
      const resource = resolveResource({ projectRoot, resourceId: instruction.path, packageRoot });
      if (resource.sourceKind === "project-override") resources.push(resource);
    }
    return resources;
  }
  const required = new Set([...decision.requiredFiles, ...decision.requiredRules.map(id => `.wl-skills/standards/${id}.md`)]);
  return [
    ...[...required].map(resourceId => packageResource(resourceId, `files/${resourceId}`)),
    ...projectTaskResources(decision, projectRoot).filter(resourceId => !required.has(resourceId))
      .map(resourceId => resolveResource({ projectRoot, resourceId, packageRoot })),
  ];
}

function isReadableAsset(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.R_OK);
    return true;
  } catch { return false; }
}

function pageCheck(summary, errors) {
  if (!summary.pages) return { id: "validate", status: "skipped", reason: "没有扫描到适用页面，请核对项目预设和页面路径" };
  return { id: "validate", status: errors > 0 ? "failed" : "passed", reason: errors > 0 ? "页面校验发现 " + errors + " 个错误，请按报告修复并复验" : "页面静态检查完成，业务语义仍需核对" };
}

function typeCheckFact(summary, issues) {
  const result = summary.typeCheckResult || {};
  if (!result.ran) return { id: "typecheck", status: "skipped", reason: "未启用类型检查或编译器不可用，请核对依赖后启用 typecheck 复验" };
  if (!(result.errors > 0)) return { id: "typecheck", status: "passed", reason: "已运行项目类型检查" };
  const issue = issues.find(item => item.rule === "K14" && item.level === "error");
  // Surface the location without persisting source literals from TypeScript diagnostics.
  const match = issue?.text?.match(/^(TS\d+) .* \(([^/\\\r\n]+:\d+)\)$/u);
  const first = match ? `，首项 ${match[1]} · ${path.posix.join(issue.dir || ".", match[2])}` : "";
  return { id: "typecheck", status: "failed", reason: `项目类型检查发现 ${result.errors} 个错误${first}` };
}

function astCheck(summary, issues) {
  if (!summary.astAvailable || !summary.astPages) return { id: "ast", status: "skipped", reason: "语法解析器不可用或没有适用的页面" };
  const errors = issues.some((issue) => issue.level === "error" && (issue.check === "ast" || issue.rule === "AST_PARSE" || /^K\d+$/.test(issue.rule) && issue.rule !== "K14"));
  return { id: "ast", status: errors ? "failed" : "passed", reason: `AST pages ${summary.astPages}; cache hits ${summary.astCacheHits || 0}` };
}

function dictionaryCheck(summary, issues) {
  if (!summary.dictContracts) return null;
  const dictionaryIssues = issues.filter((issue) => issue.rule === "D1" || issue.rule === "D2");
  const failure = dictionaryIssues.find((issue) => issue.level === "error");
  const issue = failure || dictionaryIssues[0];
  return {
    id: "dictionary-contract",
    status: failure ? "failed" : issue ? "unverified" : "passed",
    reason: issue ? `${issue.rule} ${issue.text}` : `已检查 ${summary.dictContracts} 个字典契约及其引用`,
  };
}

function apiBindingCheck(summary, issues) {
  const found = issues.filter(issue => issue.check === "api-contract-binding");
  const bindings = summary.apiBindings;
  if (!found.length && !bindings?.count) return null;
  if (!found.length) return { id: "api-contract-binding", status: "passed",
    reason: `已核对 ${bindings.count} 个本地数据集的唯一分页契约及显式查询字段`, evidencePaths: bindings.files };
  const failure = found.find(issue => issue.level === "error");
  return { id: "api-contract-binding", status: failure ? "failed" : "unverified", reason: (failure || found[0]).text };
}

function validationFacts(summary, issues, strict = false) {
  const errors = issues.filter((issue) => issue.level === "error").length;
  const warns = issues.filter((issue) => issue.level === "warn").length;
  const profileChecks = summary.profileChecks || [];
  const pageErrors = issues.filter(issue => issue.level === "error" && !profileChecks.some(check => check.id === issue.check)).length;
  const checks = [pageCheck(summary, pageErrors), typeCheckFact(summary, issues), astCheck(summary, issues)];
  const dictionary = dictionaryCheck(summary, issues);
  checks.push(...[dictionary, apiBindingCheck(summary, issues)].filter(Boolean));
  checks.push(...profileChecks);
  const failed = errors > 0 || strict && warns > 0;
  const coverage = validationCoverageStatus(summary, dictionary);
  if (strict && warns) checks.push({ id: "strict-warnings", status: "failed", reason: "严格检查仍有 " + warns + " 项警告" });
  const validationStatus = validationResultStatus(coverage, errors, checks, issues);
  return { exitCode: failed ? 1 : 0, validationStatus, checkedFiles: summary.checkedFiles || [], checks, summary: { ...summary, errors, warns } };
}

function validationResultStatus(coverage, errors, profileChecks, issues) {
  if (profileChecks.some(check => check.status === "failed")) return "failed";
  if (issues.some(issue => issue.rule === "PROFILE_BINDING")) return "failed";
  return coverage !== "unverified" && errors > 0 ? "failed" : coverage;
}

function validationCoverageStatus(summary, dictionary) {
  if (!(summary.pages > 0 || dictionary || summary.profileChecks?.some(check => check.evidencePaths?.length))) return "unverified";
  if (summary.profileCoverage === "partial") return "partial";
  return "passed";
}

function scopedValidationFacts(handle, summary, issues, strict = false, verifier) {
  const status = core.readStatus(handle.options);
  const assessment = assessValidationScope(handle, summary, status, verifier);
  if (assessment) {
    summary.changeScope = assessment;
    for (const check of assessment.checks.filter(check => check.status === "failed" || (check.blocksValidation && check.status !== "passed"))) {
      issues.push({ level: "error", dir: ".", rule: check.id, text: check.reason });
    }
  }
  const facts = validationFacts(summary, issues, strict);
  if (assessment) facts.checks.push(...assessment.checks);
  return facts;
}

function assessValidationScope(handle, summary, status, verifier) {
  const current = matchingScopePlan(status, handle.record.evidenceBoundary);
  try {
    if (verifier && (!current || status.decision?.changeScope?.kind !== "batch-pages")) {
      throw new Error("--page-verifier 需要同 runId、当前预设和计划声明批量页面范围；未运行脚本");
    }
    return current ? changeScope.assessScope(handle.options.projectRoot, status, summary.checkedFiles || [], verifier) : null;
  } catch (error) {
    return { problems: [error.message], checks: [{ id: "batch-page-behavior", status: "failed", reason: error.message }] };
  }
}

function taskToolDescriptors() {
  return ["task", "route", "explain", "status", "doctor-host"].map((action) => ({
    name: `wls_${action.replace(/-/g, "_")}`,
    description: `Kit ${action}: task decision, own execution evidence or static host diagnosis; never proves host loading from a model declaration.`,
    inputSchema: { type: "object", properties: { task: { type: "string" }, targets: { type: "array", items: { type: "string" } }, runId: { type: "string" }, host: { type: "string" }, skill: { type: "string" }, pageScope: { type: "string", description: "项目内批量页面范围 JSON：basis、affectedPages[{path,expectation,browserChecks?}]、excludedPages[{path,reason}]、可选 verifierInputs（项目内测试依赖文件）" },
      ...(action === "status" ? { eventId: { type: "string", minLength: 1, description: "配合明确的 runId 仅读取这一条原始历史证据。省略则核验当前状态。" } } : {}),
      ...(action !== "doctor-host" ? { detail: { type: "string", enum: ["summary", "full"], description: "默认摘要。已建任务用 wls_status 传原 runId 和 full 取证，勿重复建单。只读查询可原参传 full。" } } : {}) } },
    needsBackendConfig: false, observabilityAction: true,
    handle: (input) => {
      const detail = action === "doctor-host" ? "full" : input.detail || "summary";
      const structuredContent = taskView(action, runTaskAction(action, input), detail);
      return detail === "full" && !structuredContent.historyOnly ? { text: JSON.stringify(structuredContent), structuredContent } : { structuredContent };
    },
  }));
}

function beginMcpTool(desc, input, context = {}) {
  if (desc.observabilityAction) return null;
  const root = context.root || process.env.WL_PROJECT_ROOT || process.cwd();
  const targets = toolEvidenceTargets(desc.name, input, root);
  if (context.requestPath && !targets.includes(context.requestPath)) targets.push(context.requestPath);
  const options = taskOptions(root, {
    tool: desc.name, runId: input.runId || process.env.WL_TASK_RUN_ID, targets, readOnlyVerification: true,
    typecheck: desc.name === "wls_validate_page" && input.typecheck === true,
  });
  addFlowEvidence(options, desc.name);
  const backendRequest = prepareMcpBackendRequest(options, desc.name, input, context);
  const handle = core.beginExecution(options);
  if (backendRequest) handle.backendRequest = backendRequest;
  return handle;
}

function prepareMcpBackendRequest(options, name, input, { config, mcp }) {
  if (options.profile.id !== "wl-jh") return null;
  const backend = wlStandardMap().backendTools[name];
  if (!backend) return null;
  const confirmed = input[backend.confirmation] === true;
  const status = mcpTaskStatus(options, name, confirmed && mcp);
  changeScope.enforceMenuTask(options.projectRoot, status, name, input);
  const taskMatch = backendTaskMatches(status.decision, name);
  if (confirmed) checkTaskApply({ options, status, taskMatch, name, hash: input.planHash, mcp });
  return { confirmed, taskMatch, goal: status.decision?.backendWorkflow?.goal, planHash: input.planHash, orderOnly: name === "wls_menu_upsert" && input.orderOnly === true,
    ...(config ? { environmentHash: backendIdentity(config) } : {}) };
}

function checkTaskApply({ options, status, taskMatch, name, hash, mcp }) {
  if (!taskMatch) throw new Error("当前工具与任务的对象或动作不一致，请核对 runId 并重新预览。");
  // The independent flow CLI has a native plan store. MCP confirmations must
  // reference the preview receipt even when there was no prior wls_task.
  if (mcp || status.decision) requirePreview(status, name, hash);
  if (mcp && !options.runId) options.runId = status.runId;
}

function backendTaskMatches(decision, name) {
  return !decision || Boolean(decision.backendWorkflow?.tools?.includes(name));
}

function addFlowEvidence(options, name) {
  if (!name.startsWith("wls_flow_")) return;
  options.ruleFiles.push(...["model.js", "tools.js", "operations.js"].map(file => path.join(__dirname, "flow-template", file)));
  if (!["wls_flow_query", "wls_flow_change", "wls_flow_plan"].includes(name)) return;
  options.ruleFiles.push(path.join(__dirname, "../mcp/tools/flow-template-service.js"));
  const config = path.join(options.projectRoot, ".wl-skills/config/kit-sync.local.json");
  options.configFiles.push(...projectEvidencePaths(options.projectRoot, [config]));
}

function toolEvidenceTargets(name, input, root) {
  if (name === "wls_validate_page") return [mcpValidationScope(root, input.path || require("./project/kit-options.cjs").defaultPageRoot(root))];
  if (name.startsWith("wls_flow_")) return [input.specPath, input.payloadPath, input.currentPath, input.desiredPath, input.paramsPath].filter((file) => typeof file === "string");
  return input.path ? [input.path] : [];
}

function mcpValidationScope(root, target) {
  try { return validationPageScope(root, target); }
  catch { return target; }
}

function mcpTaskStatus(options, name, confirmLatest) {
  // Without runId, only an explicit confirmation may use the latest receipt.
  // Its hash, tool, task permission and freshness are checked before linking.
  const selected = options.runId || confirmLatest ? core.readStatus(options) : {};
  if (!selected.decision && /^wls_menu_(?:upsert|sync_from_report|delete)$/.test(name)) {
    const active = core.latestTask({ ...options, runId: undefined });
    if (active?.decision?.changeScope) throw new Error("当前已有范围约束任务，请传入原 runId 或先明确判定独立任务。");
  }
  return selected;
}

function recordMcpRejection(desc, input, reason) {
  const root = process.env.WL_PROJECT_ROOT || process.cwd();
  const options = taskOptions(root, { tool: desc.name, runId: input.runId || process.env.WL_TASK_RUN_ID });
  const execution = core.beginExecution(options);
  const backend = { stage: "blocked", reason, requestSent: false };
  const receipt = core.finishExecution(execution, { exitCode: 1, validationStatus: "unverified", checks: [], summary: { backend } });
  return { runId: receipt.runId, executionStatus: receipt.executionStatus, validationStatus: receipt.validationStatus, receiptPath: receipt.recordPath, backend };
}

function finishMcpTool(handle, desc, normalized) {
  if (!handle) return undefined;
  const validation = desc.name === "wls_validate_page" ? normalized.structuredContent : null;
  const facts = { exitCode: normalized.isError ? 1 : 0, validationStatus: "unverified", checks: [], summary: {} };
  if (validation) Object.assign(facts, validationMcpFacts(validation));
  else if (handle.backendRequest) Object.assign(facts, backendMcpFacts(handle, desc, normalized));
  else if (FLOW_LOCAL_CHECKS[desc.name]) Object.assign(facts, flowLocalFacts(desc.name, normalized, handle.options.targets));
  const assessment = finishedMcpScopeAssessment(handle);
  if (assessment?.kind === "menu-order") {
    facts.checks.push(...assessment.checks);
    facts.summary.changeScope = assessment;
  }
  const receipt = core.finishExecution(handle, facts);
  return { runId: receipt.runId, executionStatus: receipt.executionStatus, validationStatus: receipt.validationStatus, receiptPath: receipt.recordPath,
    ...(facts.summary.backend ? { backend: facts.summary.backend } : {}) };
}

function finishedMcpScopeAssessment(handle) {
  const status = core.readStatus(handle.options);
  return matchingScopePlan(status, handle.record.evidenceBoundary) ? changeScope.assessScope(handle.options.projectRoot, status) : null;
}

const FLOW_LOCAL_CHECKS = { wls_flow_generate: "flow-template-generate", wls_flow_validate: "flow-template-validate", wls_flow_diff: "flow-template-diff" };

function flowLocalFacts(name, normalized, targets) {
  const result = normalized.structuredContent || {};
  const checked = result.ok === true ? "passed" : "failed";
  const checkedFiles = ["generated", "verified", "invalid", "compared"].includes(result.state) ? targets : [];
  return { validationStatus: checked, checkedFiles,
    checks: [{ id: FLOW_LOCAL_CHECKS[name], status: checked, reason: "审批流模板本地工具的实际结果" }] };
}

function backendMcpFacts(handle, desc, normalized) {
  const config = wlStandardMap().backendTools[desc.name];
  const result = normalized.structuredContent || {};
  const success = normalized.isError !== true && result.ok === true;
  const failed = normalized.isError === true || result.ok === false;
  const hash = backendPlanHash(result.planHash);
  const backend = { stage: "unknown", query: "unverified", preview: "unverified", apply: "unverified", postverify: "unverified", scope: "backend-operation-only" };
  const checks = [];
  const context = { handle, desc, result, success, failed, hash, backend, checks };
  if (config.kind === "query") queryBackendFacts(context);
  else if (result.mode === "preview") previewBackendFacts(context);
  else if (result.mode === "apply") applyBackendFacts(context);
  if (hash) backend.planHash = hash;
  bindBackendFacts(handle.backendRequest, backend, checks);
  return { exitCode: failed ? 1 : 0, validationStatus: "unverified", checks, summary: { backend } };
}

function bindBackendFacts(request, backend, checks) {
  if (request.environmentHash) backend.environmentHash = request.environmentHash;
  if (!request.taskMatch) {
    backend.taskMatch = false;
    backend.reason = "工具与当前任务的对象或动作不一致，本次未核销任务。";
    checks.length = 0;
  }
}

function backendPlanHash(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : null;
}

function backendStageStatus(success, recognized, failed) {
  return success && recognized ? "passed" : failed ? "failed" : "unverified";
}

function recordBackendCheck(checks, id, status, reason) {
  if (status !== "unverified") checks.push({ id, status, reason });
}

function queryBackendFacts({ result, success, failed, backend, checks }) {
  const known = ["completed", "success"].includes(result.state) && Array.isArray(result.items) && result.count === result.items.length;
  backend.stage = "query";
  backend.query = backendStageStatus(success, known, failed);
  recordBackendCheck(checks, "backend-query", backend.query, "Actual registered query handler result; no write or source-rule verification inferred");
}

function unchangedOrder(request, result) {
  return request.orderOnly && Array.isArray(result.actions) && result.actions.length === 0;
}

function confirmedNoChange(name, result) {
  if (name === "wls_flow_change") return result.state === "unchanged";
  if (result.unchanged !== true || !Array.isArray(result.actions)) return false;
  if (name === "wls_dict_upsert") return !result.actions.length;
  return ["wls_role_upsert", "wls_action_upsert"].includes(name) && result.actions.length > 0 && result.actions.every(item => item.action === "skip");
}

function previewBackendFacts({ desc, handle, result, success, failed, hash, backend, checks }) {
  backend.stage = "preview";
  const noChange = confirmedNoChange(desc.name, result);
  backend.preview = backendStageStatus(success, (desc.name === "wls_flow_change" && noChange) || (result.state === "ready" && hash !== null), failed);
  if (backend.preview === "passed" && (noChange || unchangedOrder(handle.backendRequest, result))) {
    backend.unchanged = true;
    if (handle.backendRequest.goal === "apply") {
      for (const id of ["backend-apply", "backend-postverify"]) recordBackendCheck(checks, id, "not-applicable", "目标无需变更，未写入");
    }
  }
  recordBackendCheck(checks, "backend-preview", backend.preview, "Actual preview result; confirmation, apply and post-verification remain separate");
}

function confirmedBackendApply(handle, hash) {
  return handle.backendRequest?.confirmed === true && hash !== null && handle.backendRequest.planHash === hash;
}

function sameReceiptBoundary(left, right) {
  return left?.scope === right?.scope && left?.planEventId === right?.planEventId;
}

function matchingBackendPreview(handle, desc, hash) {
  return core.readStatus(handle.options).records.some((record) => record.kind === "tool-finished" && record.tool === desc.name
    && sameReceiptBoundary(record.evidenceBoundary, handle.record.evidenceBoundary)
    && record.summary?.backend?.preview === "passed" && record.summary.backend.planHash === hash);
}

function backendPostverify(desc, result) {
  if (desc.name === "wls_flow_change") return flowPostverify(result);
  if (["wls_menu_delete", "wls_role_upsert", "wls_action_upsert"].includes(desc.name)) return readbackResult(result.verification);
  if (["wls_menu_upsert", "wls_menu_sync_from_report"].includes(desc.name)) return menuReadback(result);
  return desc.name === "wls_dict_upsert" && result.state === "verified" ? "passed" : "unverified";
}

function menuReadback({ verification, visibility }) {
  const fields = readbackResult(verification);
  if (fields !== "passed") return fields;
  if (visibility?.checked !== true || !Number.isInteger(visibility.missingCount) || visibility.missingCount < 0) return "unverified";
  return visibility.missingCount === 0 ? "passed" : "failed";
}

function readbackResult(verification) {
  if (verification?.checked !== true || typeof verification.passed !== "boolean") return "unverified";
  return verification.passed === true ? "passed" : "failed";
}

function flowPostverify(result) {
  if (result.verification?.checked !== true) return "unverified";
  if (result.verification.passed === false) return "failed";
  return result.writeApplied === true && result.verification.passed === true ? "passed" : "unverified";
}

function backendApplyStatus(handle, desc, result, success, failed, hash) {
  if (!confirmedBackendApply(handle, hash)) return backendStageStatus(success, false, failed);
  if (desc.name === "wls_flow_change" && result.writeApplied === true) return "passed";
  if (["completed", "verified"].includes(result.state)) return backendStageStatus(success, true, failed);
  // 回查失败也会产生 partial。只有每一条实际更新都成功时才确认写入阶段。
  if (["wls_menu_upsert", "wls_menu_sync_from_report", "wls_menu_delete", "wls_role_upsert", "wls_action_upsert"].includes(desc.name) && everyWriteSucceeded(result)) return "passed";
  return backendStageStatus(success, false, failed);
}

function everyWriteSucceeded(result) {
  return result.state === "partial" && Array.isArray(result.results) && result.results.length && result.results.every(row => row?.ok === true);
}

function menuOrderPostverify(result) {
  const evidence = result.orderVerification;
  if (evidence?.checked !== true || typeof evidence.passed !== "boolean") return { status: "unverified", reason: "缺少有效菜单排序回查结果" };
  return evidence.passed
    ? { status: "passed", reason: "菜单排序写后回查通过" }
    : { status: "failed", reason: "菜单排序写后回查发现差异" };
}

function recordPostverification(handle, desc, result, backend, checks) {
  if (handle.backendRequest.orderOnly) {
    const check = menuOrderPostverify(result);
    backend.postverify = check.status;
    checks.push({ id: "backend-postverify", ...check });
    return;
  }
  backend.postverify = backendPostverify(desc, result);
  recordBackendCheck(checks, "backend-postverify", backend.postverify, "实际业务工具回读结果");
}

function applyBackendFacts({ handle, desc, result, success, failed, hash, backend, checks }) {
  backend.stage = "apply";
  backend.apply = backendApplyStatus(handle, desc, result, success, failed, hash);
  recordBackendCheck(checks, "backend-apply", backend.apply, "Actual guarded apply result with matching confirmed planHash; does not imply post-verification");
  if (backend.apply !== "passed") return;
  if (matchingBackendPreview(handle, desc, hash)) {
    backend.preview = "passed";
    recordBackendCheck(checks, "backend-preview", "passed", "Matching actual preview receipt exists in the same run");
    recordBackendCheck(checks, wlStandardMap().backendCheckCompatibility.legacy, "passed", "Legacy aggregate: actual matching preview plus guarded confirmed apply; post-verification is separate");
  }
  recordPostverification(handle, desc, result, backend, checks);
}

function validationMcpFacts(validation) {
  const checks = Array.isArray(validation.checks) ? validation.checks
    : [{ id: "validate", status: "unverified", reason: "实际 CLI 回执未提供逐项校验状态" }];
  return { validationStatus: validation.validationStatus || "unverified", checkedFiles: validation.summary?.checkedFiles || [], checks, summary: validation.summary || {} };
}

module.exports = { core, taskOptions, taskCatalog, decideTask, runTaskAction, taskCli, validationFacts, scopedValidationFacts, taskToolDescriptors, beginMcpTool, finishMcpTool, recordMcpRejection };
