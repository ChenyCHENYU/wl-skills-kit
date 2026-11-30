"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { loadValidationConfig } = require("./validate-config");

// A project-wide page check must not enter installed packages or generated output.
// Keep the installer walk independent: it also copies the package's own assets.
const GENERATED = new Set(["node_modules", ".git", "dist", "build", "target", "coverage"]);
function excludedPart(name) { return GENERATED.has(name) || /^\.wl-skills(?:-|$)/.test(name); }
function walkValidationFiles(directory, projectRoot, result = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || excludedPart(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) walkValidationFiles(absolute, projectRoot, result);
    else if (entry.isFile()) result.push(path.relative(projectRoot, absolute).split(path.sep).join("/"));
  }
  return result;
}

function validationScopeFilter(projectRoot) {
  const config = loadValidationConfig(projectRoot);
  return (relative, plan) => {
    if (!plan.decision?.requiredChecks?.includes("validate")) return true;
    if ((plan.targets || []).some(target => path.resolve(projectRoot, target) === path.resolve(projectRoot, relative))) return true;
    if (relative.split(/[\\/]/).some(excludedPart)) return false;
    if (path.basename(relative) === "dicts.ts") return true;
    const directory = path.dirname(relative);
    if (config.isPageExcluded(directory)) return false;
    // These are the page pipeline's code inputs; Markdown and unrelated
    // framework/config files remain freshness inputs, not fake code coverage.
    return ["index.vue", "data.ts", "index.scss"].includes(path.basename(relative))
      && fs.existsSync(path.join(projectRoot, directory, "index.vue"));
  };
}

module.exports = { walkValidationFiles, validationScopeFilter };
