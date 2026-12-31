"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readProjectConfig, saveProjectConfig } = require("../project-integration.cjs");
const { atomicWriteFile } = require("../atomic-write.cjs");
const { PROFILE_ROOT, bindableKitProfileIds, requireKitProfile } = require("./kit-profile.cjs");
const { resolveScope, excludedDecision } = require("../project-scope.cjs");

function assertKitInstallationScope(root) {
  const { scope } = resolveScope({ projectRoot: root, packageName: "@agile-team/wl-skills-kit" });
  if (scope.status === "applicable" || scope.reason === "package-not-adopted-in-target-project") return;
  throw new Error(excludedDecision(scope).reason);
}

function previousPreset(installed) {
  if (!installed?.version) return null;
  return installed.kitProfile?.id ?? "wl-jh";
}

function checkPresetSwitch(root, requested) {
  const {kit} = readProjectConfig(root).value;
  if (kit?.profile !== requested && kit?.options !== undefined) {
    throw new Error("切换预设前请先核对并移除上一预设的 kit.options，避免跨项目沿用组件配置");
  }
}

function planKitBinding(root, { requested, installed }) {
  if (requested === "common") throw new Error(`common 用于未绑定时的通用检查；请选择 ${bindableKitProfileIds().join("、")} 后再绑定`);
  if (requested !== undefined) {
    checkPresetSwitch(root, requested);
    return { profile: requireKitProfile(root, { requested }), action: "bind", persist: true };
  }
  const profile = requireKitProfile(root);
  if (profile.bindingStatus === "bound") return { profile, action: "keep", persist: true };
  const previous = previousPreset(installed);
  if (previous && previous !== "common" && previous !== profile.id) {
    throw new Error(`安装记录使用 ${previous}，当前项目无法确认原预设；请先运行 wl-skills profile，再显式绑定预设`);
  }
  return { profile, action: profile.bindingStatus === "legacy" ? "legacy" : "unbound", persist: false };
}

function profileDocuments(profile) {
  if (profile.id === "wl-jh") return new Map();
  const resources = [...Object.values(profile.manifest.skills), ...profile.manifest.standards, ...(profile.manifest.documents || [])];
  return new Map(resources.map(resource => {
    const relative = resource.replace(/^profiles\//u, "");
    return [`.wl-skills/profiles/${relative}`, path.join(PROFILE_ROOT, relative)];
  }));
}

function saveKitProjectConfig(root, policy) {
  saveProjectConfig(root, policy);
  if (!policy.kitProfile.persist) return;
  const config = readProjectConfig(root);
  if (config.value.kit?.profile === policy.kitProfile.id) return;
  const value = { ...config.value, kit: { ...config.value.kit, profile: policy.kitProfile.id } };
  const output = config.inPackageJson ? { ...JSON.parse(fs.readFileSync(config.configPath, "utf8")), wlSkills: value } : value;
  atomicWriteFile(config.configPath, `${JSON.stringify(output, null, 2)}\n`);
}

module.exports = { assertKitInstallationScope, planKitBinding, profileDocuments, saveKitProjectConfig };
