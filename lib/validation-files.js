"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { loadValidationConfig } = require("./validate-config");
const { assertProjectOwnership, isNestedProject } = require("./project/target-scope.cjs");

// A project-wide page check must not enter installed packages or generated output.
// Keep the installer walk independent: it also copies the package's own assets.
const GENERATED = new Set(["node_modules", ".git", "dist", "build", "target", "coverage"]);
function excludedPart(name) { return GENERATED.has(name) || /^\.wl-skills(?:-|$)/.test(name); }
function walkValidationFiles(directory, projectRoot, result = []) {
  if (isNestedProject(projectRoot, directory)) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || excludedPart(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) walkValidationFiles(absolute, projectRoot, result);
    else if (entry.isFile()) result.push(path.relative(projectRoot, absolute).split(path.sep).join("/"));
  }
  return result;
}

function ownedValidationFile(projectRoot, file) {
  try {
    const absolute = assertProjectOwnership(projectRoot, file);
    return fs.statSync(absolute, { throwIfNoEntry: false })?.isFile() ? absolute : null;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code) || /^(?:路径越界|目标位于另一个项目边界)/u.test(error.message)) return null;
    throw error;
  }
}

function validationScopeFilter(projectRoot, profileId = "wl-jh") {
  const config = loadValidationConfig(projectRoot);
  return (relative, plan) => {
    if (!plan.decision?.requiredChecks?.includes("validate")) return true;
    if ((plan.targets || []).some(target => path.resolve(projectRoot, target) === path.resolve(projectRoot, relative))) return true;
    if (relative.split(/[\\/]/).some(excludedPart)) return false;
    if (profileId !== "wl-jh") return profileSource(projectRoot, profileId, relative, config, plan.targets);
    return wlPageSource(projectRoot, relative, config);
  };
}

function profileSource(root, profileId, file, config, targets = []) {
  if (config.isPageExcluded(path.dirname(file))) return false;
  return file.endsWith(".vue") || profileId === "robot-admin" && robotDeliverySource(root, file, targets);
}

function robotDeliverySource(root, file, targets) {
  const { isDeliveryFile, PROJECT_WIDE_SCOPES } = require("../profiles/robot-admin/delivery-policy.cjs");
  if (!isDeliveryFile(file)) return false;
  return targets.some(target => {
    const scope = path.relative(root, path.resolve(root, target)).split(path.sep).join("/") || ".";
    return !PROJECT_WIDE_SCOPES.has(scope) && file.startsWith(`${scope}/`);
  });
}

function wlPageSource(root, relative, config) {
  const basename = path.basename(relative);
  if (basename === "dicts.ts") return true;
  const directory = path.dirname(relative);
  if (config.isPageExcluded(directory)) return false;
  // These are the page pipeline's code inputs. Unrelated files remain freshness inputs.
  return ["index.vue", "data.ts", "index.scss"].includes(basename)
    && fs.existsSync(path.join(root, directory, "index.vue"));
}

module.exports = { ownedValidationFile, walkValidationFiles, validationScopeFilter };
