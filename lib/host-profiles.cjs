"use strict";

const { skillName, ...catalog } = require("./host-catalog.cjs");
const { resolveIntegration } = require("./project-integration.cjs");

function gatewayInstallPaths(packageName, options = {}) {
  const skill = skillName(packageName);
  // ZCode 3.16.2 discovers .agents and .zcode together and injects both copies
  // without name deduplication. Reuse its verified .agents compatibility root.
  const policy = options.gatewayRoots ? options : resolveIntegration({ ...options, packageKey: skill.slice("wl-skills-".length) });
  return policy.gatewayRoots.map((root) => `${root}/${skill}/SKILL.md`);
}

// A project can install several gateways. Never send a native rule to another
// host's directory merely because that host happened to be selected first.
function gatewayForEntry(packageName, policy, entry) {
  const skill = skillName(packageName);
  const expand = file => file.replaceAll("<skill>", skill);
  const roots = policy.hosts.map(host => catalog.compactHostIntegration(host, policy.hosts))
    .filter(host => host.entryFiles.some(file => expand(file) === expand(entry)))
    .map(host => host.gatewayRoot)
    .filter(root => policy.gatewayRoots.includes(root));
  const root = roots.includes(".agents/skills") ? ".agents/skills" : roots[0];
  if (!root) throw new Error(`没有为 ${entry} 选择可用的 ${skill} 技能入口`);
  return `${root}/${skill}/SKILL.md`;
}

module.exports = { ...catalog, gatewayInstallPaths, gatewayForEntry };
