"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { CONFIG, MANIFESTS, resolveScope, excludedDecision } = require("../project-scope.cjs");
const { isWithin, resolveProjectPath } = require("../project-path");

const KIT_PACKAGE = "@agile-team/wl-skills-kit";

const MARKERS = ["package.json", ".git", "pom.xml", CONFIG, ...Object.values(MANIFESTS), ...Object.keys(MANIFESTS).map((name) => `.wl-skills/state/${name}/manifest.json`)];

function isNestedProject(root, directory) {
  return path.resolve(root) !== path.resolve(directory) && MARKERS.some((file) => fs.existsSync(path.join(directory, file)));
}

function assertOwnerAncestors(root, directory) {
  for (let current = directory; path.relative(root, current); current = path.dirname(current)) {
    if (isNestedProject(root, current)) throw new Error("目标位于另一个项目边界内，请从该项目根目录操作");
  }
}

function assertProjectOwnership(root, target) {
  const projectRoot = path.resolve(root);
  const full = resolveProjectPath(projectRoot, target, { allowRoot: true });
  let existing = full;
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  const physical = fs.realpathSync(existing);
  const directory = fs.statSync(existing).isDirectory();
  assertOwnerAncestors(projectRoot, directory ? existing : path.dirname(existing));
  assertOwnerAncestors(fs.realpathSync(projectRoot), directory ? physical : path.dirname(physical));
  return full;
}

function lexicalTargetOwner(root, target) {
  let directory = root;
  let owner = root;
  for (const segment of path.relative(root, target).split(path.sep).filter(Boolean)) {
    directory = path.join(directory, segment);
    const entry = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (!entry?.isDirectory()) break;
    if (isNestedProject(root, directory)) owner = directory;
  }
  return owner;
}

function misplacedAlias(root, lexical, physical, owner) {
  if (lexical === physical) return false;
  if (!isWithin(root, lexical) || lexicalTargetOwner(root, lexical) !== owner) return true;
  // A link that leaves the authorized root at an intermediate segment is also excluded.
  try {
    resolveProjectPath(root, lexical, { allowRoot: true });
    return false;
  } catch (error) {
    if (!error.message.includes("路径越界")) throw error;
    return true;
  }
}

function rootRelativeTarget(projectRoot, canonicalRoot, target) {
  const lexical = path.resolve(projectRoot, target);
  return isWithin(projectRoot, lexical) ? path.resolve(canonicalRoot, path.relative(projectRoot, lexical)) : lexical;
}

function resolveKitScope({ projectRoot, targets = [] }) {
  const lexicalRoot = path.resolve(projectRoot || process.cwd());
  const root = fs.realpathSync(lexicalRoot);
  const candidates = targets.filter(target => typeof target === "string" && target.trim());
  const lexical = candidates.map(target => rootRelativeTarget(lexicalRoot, root, target));
  const admitted = resolveScope({ projectRoot: root, packageName: KIT_PACKAGE, targets: lexical });
  if (admitted.scope.status === "needs-context") return admitted;
  const owner = admitted.projectRoot;
  const mismatch = admitted.targets.some((target, index) => misplacedAlias(root, lexical[index], path.resolve(owner, target), owner));
  if (!mismatch) return admitted;
  const scope = {
    schemaVersion: 1, status: "needs-context", reason: "target-outside-authorized-project",
    adopted: false, projectType: "unknown", evidence: [], inherited: false, projectRoot: root,
    diagnostics: ["目标在路径和符号链接解析后位于不同项目边界内，请使用实际所属项目的根目录"],
  };
  return { projectRoot: root, targets: candidates, scope };
}

function assertTargetProject(root, target) {
  const projectRoot = fs.realpathSync(root);
  const resolved = resolveKitScope({ projectRoot: root, targets: [target] });
  if (resolved.projectRoot !== projectRoot) {
    throw new Error("目标位于另一个项目边界内，请使用该项目根目录加载对应的 Kit 预设");
  }
  const { scope } = resolved;
  if (scope.status !== "applicable" && scope.reason !== "package-not-adopted-in-target-project") {
    throw new Error(excludedDecision(scope).reason);
  }
}

function resolveKitProjectPath(root, target, options) {
  const full = resolveProjectPath(root, target, options);
  assertTargetProject(root, path.relative(path.resolve(root), full) || ".");
  return full;
}

module.exports = { assertProjectOwnership, assertTargetProject, isNestedProject, resolveKitProjectPath, resolveKitScope };
