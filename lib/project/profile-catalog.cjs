"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const projectScope = require("../project-scope.cjs");
const { resolveKitScope } = require("./target-scope.cjs");
const { PROFILE_ROOT, bindableKitProfileIds, registeredKitProfile, resolveKitProfile } = require("./kit-profile.cjs");
const { name: packageName, version: packageVersion } = require("../../package.json");

const packageRoot = path.dirname(PROFILE_ROOT);
const bootstrapTools = Object.freeze(["wls_route", "wls_explain", "wls_status", "wls_doctor_host"]);

function presetChoices() {
  return bindableKitProfileIds().map(id => {
    const { title, coverageNotice, trial } = registeredKitProfile(id);
    return { id, title, ...(coverageNotice ? { coverageNotice } : {}), ...(trial ? { trial } : {}) };
  });
}

function profileInfo(profile) {
  const { id, source, valid, explicit, configPath, suggestion, diagnostics, fingerprint, bindingStatus, recommendation } = profile;
  const coverageNotice = profileCoverageNotice(profile);
  return { id, source, valid, explicit, configPath, suggestion, diagnostics, fingerprint, bindingStatus, recommendation, coverageNotice, ...(profile.valid && profile.configuredOptions?.length ? { options: profile.options } : {}) };
}

function profileCoverageNotice(profile) {
  return profile?.valid ? profile.manifest?.coverageNotice : undefined;
}

const inspectBinding = Object.freeze({ code: "inspect-kit-profile", message: "在目标项目根查看预设识别依据和可选项。",
  commandHint: "wl-skills profile --json", readOnly: true });

function previewAction(id) {
  return { code: "preview-kit-profile", profileId: id, message: `在目标项目根预览 ${id} 的规则与能力。`,
    commandHint: `wl-skills profile --kit-profile ${id} --json`, readOnly: true };
}

function namedProfileActions(id) {
  return [previewAction(id),
    { code: "bind-kit-profile", profileId: id, message: `用户确认选择后绑定 ${id}。`,
      commandHint: `wl-skills init --kit-profile ${id}`, requiresConfirmation: true },
  ];
}

function reviewOptions(prefix, detail) {
  const choices = presetChoices();
  return { message: `${prefix}${detail}`, choices, actions: [inspectBinding, ...choices.map(({ id }) => previewAction(id))] };
}

function unboundProfileGuidance(profile, adopted) {
  const { profileId, confidence, candidates, projectStage } = profile.recommendation || { profileId: profile.suggestion, confidence: "possible" };
  const prefix = adopted ? "项目尚未绑定 Kit 预设，当前只启用通用检查（临时模式）。" : "项目尚未接入 Kit，当前仅提供只读诊断。";
  const choices = presetChoices();
  const recommendation = choices.find(({ id }) => id === profileId);
  if (recommendation) {
    const match = confidence === "verified" ? "根据项目依赖与实际源码" : "根据依赖线索";
    const detail = recommendation.coverageNotice || "";
    return { message: `${prefix}${match}建议 ${profileId}。预览并经用户确认后才会绑定。${detail}`,
      choices, actions: namedProfileActions(profileId) };
  }
  if (confidence === "ambiguous") {
    return reviewOptions(prefix, `识别到多套技术栈${candidates?.length ? `（${candidates.join("、")}）` : ""}，请核对实际组件后确认。`);
  }
  const detail = projectStage === "new" ? "可先比较可用预设，再按准备采用的技术栈确认。" : "现有线索不足以推荐专项预设，可查看识别依据后确认。";
  return reviewOptions(prefix, detail);
}

function scopeAllowsKitBinding(scope) {
  return !scope || scope.status === "applicable" || scope.reason === "package-not-adopted-in-target-project";
}

function profileBindingGuidance(profile, scope) {
  if (!profile) return null;
  if (profile.recommendation?.confidence === "unsupported") {
    return { message: "该目录不适用 Kit 的 PC Vue 预设。请定位到具体的 PC Vue 项目后重试。", actions: [] };
  }
  if (!scopeAllowsKitBinding(scope)) return excludedBindingGuidance(scope);
  if (!profile.valid) return { message: "Kit 预设配置待修正。", actions: [inspectBinding] };
  if (profile.bindingStatus === "unbound" || profile.source === "unbound") {
    return unboundProfileGuidance(profile, scope?.reason !== "package-not-adopted-in-target-project");
  }
  if (profile.bindingStatus === "legacy") return legacyProfileGuidance(profile);
  return null;
}

function excludedBindingGuidance(scope) {
  const { reason } = projectScope.excludedDecision(scope);
  return { message: [reason, ...(scope.diagnostics || [])].join("；"), actions: [] };
}

function legacyProfileGuidance(profile) {
  const message = `项目沿用 ${profile.id} 存量规则。`;
  if (profile.recommendation?.confidence === "ambiguous") {
    return reviewOptions(message, "同时识别到多套技术栈，请核对实际组件再确认绑定。");
  }
  if (profile.suggestion === "robot-admin" && profile.recommendation?.confidence === "possible") {
    return reviewOptions(message, "检测到 RobotAdmin 依赖，尚缺少实际组件使用依据。请核对后再确认绑定。");
  }
  return { message: `${message}可预览绑定，用户确认后才会保存。`, choices: presetChoices(), actions: namedProfileActions(profile.id) };
}

function projectToolContext(projectRoot, targets = []) {
  if (!fs.existsSync(projectRoot)) {
    return { projectRoot, tools: bootstrapTools, scope: { status: "needs-context", reason: "project-directory-missing" } };
  }
  const root = fs.realpathSync(projectRoot);
  const profile = resolveKitProfile(root);
  const { scope, projectRoot: targetRoot } = resolveKitScope({ projectRoot, targets });
  const tools = targetRoot === root && scope.status === "applicable" && profile.valid ? profile.manifest.tools : bootstrapTools;
  return { projectRoot: root, profile, scope, tools, outside: targetRoot !== root || scope.status === "needs-context" };
}

function effectiveProjectKitProfile(context) {
  return context?.scope.status === "applicable" && !context.outside && context.profile?.valid ? context.profile : null;
}

function validationToolDescription(tool, profile) {
  if (profile?.id === "robot-admin") return {
    ...tool,
    description: "检查 RobotAdmin 页面结构、C_Table/MachTable 绑定和本地模拟路由。指定交付范围时核对文件头、自动导入与操作按钮。",
    inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties,
      typecheck: { type: "boolean", description: "用 vue-tsc 检查项目引用图。自动导入声明缺失时先运行 bun run typecheck。" },
    } },
  };
  if (profile?.id === "common") return { ...tool, description: "检查 Vue 页面与脚本语法，可选运行类型检查。" };
  return tool;
}

function projectMcpTools(descriptors, context) {
  if (!context) return descriptors;
  const profile = effectiveProjectKitProfile(context);
  return descriptors.filter(tool => context.tools.includes(tool.name))
    .map(tool => tool.name === "wls_validate_page" ? validationToolDescription(tool, profile) : tool);
}

function packageResource(resourceId, relative = resourceId) {
  const candidate = path.resolve(packageRoot, relative);
  if (!candidate.startsWith(packageRoot + path.sep)) throw new Error("Kit 包资源路径越界");
  const present = fs.existsSync(candidate);
  const physicalPath = present ? fs.realpathSync(candidate) : candidate;
  if (!physicalPath.startsWith(packageRoot + path.sep)) throw new Error("Kit 包资源链接越界");
  return { resourceId, packageName, packageVersion, sourceKind: "package", physicalPath, present,
    sha256: present && fs.statSync(physicalPath).isFile() ? createHash("sha256").update(fs.readFileSync(physicalPath)).digest("hex") : null };
}

module.exports = { profileInfo, profileBindingGuidance, profileCoverageNotice, projectToolContext, effectiveProjectKitProfile, projectMcpTools, packageResource, scopeAllowsKitBinding };
