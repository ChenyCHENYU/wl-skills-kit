"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { readProjectConfig } = require("../project-integration.cjs");
const { assertProjectOwnership } = require("./target-scope.cjs");

const PACKAGE_ROOT = path.resolve(__dirname, "../..");
const PROFILE_ROOT = path.join(PACKAGE_ROOT, "profiles");
const registry = Object.freeze(require("../../profiles/registry.json"));
const profileManifests = new Map();
const emptyManifest = { skills: {}, routing: {}, standards: [], tools: [] };
const legacyManifests = [".wl-skills/state/kit/manifest.json", ".wl-skills-manifest.json"];

function kitProfileIds() {
  return Object.keys(registry);
}

function bindableKitProfileIds() {
  return kitProfileIds().filter(id => id !== "common");
}

function readManifest(id) {
  const raw = JSON.parse(fs.readFileSync(path.join(PROFILE_ROOT, id, "profile.json"), "utf8"));
  if (raw.id !== id || !raw.skills || !Array.isArray(raw.standards) || !Array.isArray(raw.tools)) {
    throw new Error(`Kit 预设 ${id} 清单不完整`);
  }
  if (raw.documents !== undefined && !Array.isArray(raw.documents)) throw new Error(`Kit 预设 ${id} 的参考资料必须是数组`);
  return raw;
}

function loadManifest(id) {
  if (profileManifests.has(id)) return profileManifests.get(id);
  const raw = readManifest(id);
  const base = id === "common" ? emptyManifest : loadManifest("common");
  // A preset can add its own intent patterns without duplicating the shared
  // skill name or keywords. An explicit field still replaces that whole field.
  const routing = { ...base.routing };
  for (const [skill, entry] of Object.entries(raw.routing || {})) {
    routing[skill] = Object.freeze({ ...routing[skill], ...entry });
  }
  const manifest = Object.freeze({
    id,
    title: registry[id],
    ...(raw.coverageNotice ? { coverageNotice: raw.coverageNotice } : {}),
    ...(raw.trial === true ? { trial: true } : {}),
    skills: Object.freeze({ ...base.skills, ...raw.skills }),
    routing: Object.freeze(routing),
    standards: Object.freeze([...new Set([...base.standards, ...raw.standards])]),
    ...(raw.documents ? { documents: Object.freeze([...raw.documents]) } : {}),
    tools: Object.freeze([...new Set([...base.tools, ...raw.tools])]),
    generators: Object.freeze((raw.generators ?? []).map(generator => Object.freeze(generator))),
    validator: raw.validator ?? null,
  });
  profileManifests.set(id, manifest);
  return manifest;
}

function registeredKitProfile(id) {
  return typeof id === "string" && Object.hasOwn(registry, id) ? loadManifest(id) : null;
}

function kitScenarioActions(profile) {
  if (profile.id === "wl-jh") return ["validate", "render", "extract", "verify", "from-spec"];
  return profile.manifest.generators.length ? ["validate", "render", "verify"] : [];
}

function selected(id, source, details = {}, kit) {
  const explicit = source === "configuration" || source === "preview";
  const bindingStatus = { configuration: "bound", preview: "planned", unbound: "unbound" }[source] ?? "legacy";
  const manifest = registeredKitProfile(id);
  if (!manifest) {
    return { id: typeof id === "string" ? id : null, source, explicit, valid: false, bindingStatus: "invalid", ...details,
      diagnostics: [`未知 Kit 预设，支持 ${bindableKitProfileIds().join("、")}`] };
  }
  const policy = require("./kit-options.cjs").profileOptions(id, kit);
  if (policy.diagnostics.length) {
    return { id, source, explicit, ...details, valid: false, bindingStatus: "invalid", diagnostics: policy.diagnostics };
  }
  const { options, explicit: configuredOptions } = policy;
  const fingerprint = crypto.createHash("sha256")
    .update(require("../../package.json").version).update(JSON.stringify(policy.customized ? [manifest, options] : manifest)).digest("hex");
  return { id, source, explicit, valid: true, bindingStatus, ...details, diagnostics: [], manifest, fingerprint, options, configuredOptions };
}

function readProjectMetadata(root, file) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) return undefined;
  const canonicalRoot = fs.realpathSync(root);
  const resolved = fs.realpathSync(full);
  if (!resolved.startsWith(`${canonicalRoot}${path.sep}`)) throw new Error(`${file} 越出 Kit 项目边界`);
  if (path.dirname(file) !== "." || resolved !== path.join(canonicalRoot, file)) assertProjectOwnership(root, file);
  return JSON.parse(fs.readFileSync(resolved, "utf8"));
}

function readInstallation(readMetadata, file) {
  let manifest;
  try { manifest = readMetadata(file); } catch (error) {
    throw new Error(`${file}：${error.message}`);
  }
  if (manifest === undefined) return null;
  if (!validInstallationIdentity(manifest) || (Object.hasOwn(manifest, "files") && !validFileMap(manifest.files))) {
    throw new Error(`${file} 的 Kit 安装记录结构无效`);
  }
  return { manifest, file };
}

function validFileMap(files) {
  return files && typeof files === "object" && !Array.isArray(files);
}

function validInstallationIdentity(manifest) {
  return validFileMap(manifest) && typeof manifest.version === "string" && manifest.version.trim()
    && (!manifest.package || manifest.package === "@agile-team/wl-skills-kit");
}

function legacyInstallation(readMetadata) {
  const [currentFile, previousFile] = legacyManifests;
  const current = readInstallation(readMetadata, currentFile);
  // A version-only record has neither ownership data nor a preset decision.
  if (current && (Object.hasOwn(current.manifest, "kitProfile") || validFileMap(current.manifest.files))) return current;
  const previous = readInstallation(readMetadata, previousFile);
  return legacyManifestEvidence(previous) ? previous : current || previous;
}

function hasLegacyProfile(manifest) {
  const { kitProfile, package: name, version } = manifest;
  if (name && name !== "@agile-team/wl-skills-kit") return false;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+/.test(version)) return false;
  return !kitProfile || kitProfile.id === "wl-jh" && kitProfile.legacy === true;
}

function legacyManifestEvidence(previous) {
  if (!previous) return null;
  const { manifest, file } = previous;
  const { files } = manifest;
  return validFileMap(files) && hasLegacyProfile(manifest) ? file : null;
}

function dependencies(metadata) {
  return { ...metadata?.dependencies, ...metadata?.devDependencies, ...metadata?.optionalDependencies };
}

function suggestedProfile(deps) {
  const robot = Boolean(deps["@robot-admin/naive-ui-components"]);
  const wl = Boolean(deps["@jhlc/common-core"] || deps["@jhlc/jh-ui"]);
  return robot === wl ? null : robot ? "robot-admin" : "wl-jh";
}

function checkBinding(profile, recommendation) {
  const suggestion = recommendation.profileId;
  const exclusive = recommendation.confidence === "verified" && recommendation.candidates.length === 1;
  if (profile.valid && exclusive && ["wl-jh", "robot-admin"].includes(profile.id) && profile.id !== suggestion) {
    return { ...profile, valid: false, bindingStatus: "invalid", diagnostics: [`项目声明 ${profile.id}，但依赖指向 ${suggestion}；请先核对目标项目和组件注册`] };
  }
  return profile;
}

function resolveConfiguredProfile(configuration, details) {
  if (configuration == null) return null;
  if (typeof configuration !== "object" || Array.isArray(configuration)) {
    return { ...selected(null, "configuration", details), diagnostics: ["wlSkills 必须是对象"] };
  }
  const configured = configuration.kit;
  if (configured === undefined) return null;
  if (!configured || typeof configured !== "object" || Array.isArray(configured) || !Object.hasOwn(configured, "profile")) {
    return { ...selected(null, "configuration", details), diagnostics: ["wlSkills.kit 必须声明 profile"] };
  }
  if (configured.profile === "common") return selected("common", "unbound", details, configured);
  return checkBinding(selected(configured.profile, "configuration", details, configured), details.recommendation);
}

function resolveLegacyProfile(metadata, previous, options, details) {
  const prior = previous();
  const verifiedRobot = details.suggestion === "robot-admin" && details.recommendation.confidence === "verified";
  if (!verifiedRobot) {
    const evidence = legacyManifestEvidence(prior);
    if (evidence) return selected("wl-jh", "legacy-installation", { ...details, evidence });
  }
  if (options.legacyStandalone && !metadata && !prior) return selected("wl-jh", "legacy-standalone", details);
  return selected("common", "unbound", details);
}

function metadataRecommendation(metadata) {
  const deps = dependencies(metadata);
  const profileId = suggestedProfile(deps);
  const candidates = [Boolean(deps["@robot-admin/naive-ui-components"]) && "robot-admin",
    Boolean(deps["@jhlc/common-core"] || deps["@jhlc/jh-ui"]) && "wl-jh"].filter(Boolean);
  const confidence = profileId ? "possible" : candidates.length ? "ambiguous" : "unknown";
  return { profileId, confidence, candidates, evidence: [], projectStage: "existing" };
}

function previewProfile(configuration, requested, details) {
  const kit = configuration?.kit;
  return checkBinding(selected(requested, "preview", details, kit?.profile === requested ? kit : undefined), details.recommendation);
}

function resolveProfileMetadata(metadata, fallback, previous, options = {}) {
  const configuration = metadata && Object.hasOwn(metadata, "wlSkills") ? metadata.wlSkills : fallback;
  const recommendation = options.recommendation ?? metadataRecommendation(metadata);
  const details = { configPath: options.configPath, suggestion: recommendation.profileId, recommendation };
  if (recommendation.confidence === "unsupported") {
    return { ...selected(null, "configuration", details), diagnostics: ["该项目类型不在 Kit 的 PC Vue 支持范围内"] };
  }
  if (options.requested === "common") {
    return { ...selected(null, "preview", details), diagnostics: [`common 是临时通用检查模式；项目请选择 ${bindableKitProfileIds().join("、")}`] };
  }
  if (options.requested !== undefined) {
    return previewProfile(configuration, options.requested, details);
  }
  return resolveConfiguredProfile(configuration, details) ?? resolveLegacyProfile(metadata, previous, options, details);
}

function nearestParentProject(root) {
  const markers = ["package.json", ".git", ".wl-skills-scope.json", ".wl-skills/config.json", ...legacyManifests];
  const hasMarker = directory => markers.some(marker => fs.existsSync(path.join(directory, marker)));
  if (hasMarker(root)) return null;
  for (let parent = path.dirname(root); path.dirname(parent) !== parent; parent = path.dirname(parent)) {
    if (hasMarker(parent)) return parent;
  }
  return null;
}

function projectRecommendation(root, metadata, currentId, inspectSources) {
  const { inspectProfileEvidence } = require("./profile-detection.cjs");
  const metadataOnly = !inspectSources && typeof currentId === "string" && currentId !== "common";
  const inspected = inspectProfileEvidence(root, metadata, { metadataOnly });
  const evidence = metadataOnly && inspected.suggestion && inspected.suggestion !== currentId
    ? inspectProfileEvidence(root, metadata) : inspected;
  const { suggestion: profileId, ...details } = evidence;
  return { ...details, profileId };
}

function resolveKitProfile(projectRoot, options = {}) {
  const root = path.resolve(projectRoot);
  try {
    const metadata = readProjectMetadata(root, "package.json");
    const fallback = metadata && Object.hasOwn(metadata, "wlSkills") ? null : readProjectMetadata(root, ".wl-skills/config.json");
    const parent = !metadata && !fallback ? nearestParentProject(root) : null;
    if (parent) throw new Error(`请选择实际项目根目录 ${parent}；子目录不能单独选择 Kit 预设`);
    const config = readProjectConfig(root);
    const recommendation = projectRecommendation(root, metadata, config.value.kit?.profile, options.inspectSources || options.requested !== undefined);
    const profile = resolveProfileMetadata(metadata, fallback, () => legacyInstallation(file => readProjectMetadata(root, file)),
      { ...options, configPath: config.configPath, recommendation });
    return projectPolicy(root, profile, metadata);
  } catch (error) {
    return { id: null, source: "configuration", explicit: false, valid: false, bindingStatus: "invalid", diagnostics: [error.message] };
  }
}

function projectPolicy(root, profile, metadata) {
  if (!profile.valid || profile.id !== "wl-jh") return profile;
  const { options } = profile;
  if (profile.configuredOptions.includes("page.root")) assertProjectOwnership(root, options.page.root);
  const { activeExceptions } = require("../../profiles/wl-jh/options.cjs");
  const expired = options.validation.exemptions.filter(entry => !activeExceptions([entry]).length);
  const diagnostics = expired.map(e => `${e.page} 的 ${e.rule} 豁免已在 ${e.until} 到期，请移除或重新审批`);
  if (options.components.pagination === "el-pagination") {
    const missing = require("../../profiles/wl-jh/templates/pagination.cjs").dependencyGap(metadata);
    if (missing) diagnostics.push(missing);
  }
  const { mockPolicy } = options.validation;
  const legacy = readProjectMetadataIfValid(root);
  if (legacy && profile.configuredOptions.includes("validation.mockPolicy") && legacy !== mockPolicy) {
    diagnostics.push("wlSkills.kit.options.validation.mockPolicy 与 .wl-skills-validate.json 冲突，请保留一处一致的设置");
  }
  return diagnostics.length ? { ...profile, valid: false, bindingStatus: "invalid", diagnostics } : profile;
}

function readProjectMetadataIfValid(root) {
  const file = ".wl-skills-validate.json";
  if (!fs.existsSync(path.join(root, file))) return undefined;
  try { return readProjectMetadata(root, file)?.mockPolicy; }
  catch (error) {
    if (error instanceof SyntaxError) return undefined; // Legacy parser emits the diagnostic.
    throw error;
  }
}

function requireKitProfile(root, options) {
  const result = resolveKitProfile(root, options);
  if (!result.valid) throw new Error(result.diagnostics.join("；"));
  return result;
}

module.exports = { PROFILE_ROOT, kitProfileIds, bindableKitProfileIds, registeredKitProfile, resolveKitProfile, requireKitProfile, resolveProfileMetadata, legacyInstallation, kitScenarioActions };
