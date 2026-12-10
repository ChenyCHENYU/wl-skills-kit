"use strict";

const { execFileSync } = require("node:child_process");
const { requireKitProfile, resolveProfileMetadata, legacyInstallation } = require("./kit-profile.cjs");

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function approvedRevision(root, base) {
  try {
    return git(root, ["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`]);
  } catch {
    throw new Error("Kit 基线提交不可读取，请给出已拉取的受保护目标分支提交 SHA");
  }
}

function committedJson(root, commit, prefix, file) {
  const treePath = `${prefix}${file}`;
  if (!git(root, ["ls-tree", "--name-only", "--full-tree", commit, "--", treePath])) return undefined;
  return JSON.parse(git(root, ["show", `${commit}:${treePath}`]));
}

function sameBindingStatus(approved, active) {
  if (approved.bindingStatus === active.bindingStatus) return true;
  return approved.id !== "common" && approved.bindingStatus === "legacy" && active.bindingStatus === "bound";
}

function approvalAt(root, commit) {
  const prefix = git(root, ["rev-parse", "--show-prefix"]);
  const metadata = committedJson(root, commit, prefix, "package.json");
  const fallback = metadata && Object.hasOwn(metadata, "wlSkills") ? null : committedJson(root, commit, prefix, ".wl-skills/config.json");
  return resolveProfileMetadata(metadata, fallback, () => legacyInstallation(file => committedJson(root, commit, prefix, file)));
}

function resolveProfileForValidation(root, { base = process.env.WL_KIT_PROFILE_BASE, legacyStandalone } = {}) {
  const active = requireKitProfile(root, { legacyStandalone });
  if (base === undefined) return active;
  if (typeof base !== "string" || !base.trim()) throw new Error("Kit 基线引用不能为空");
  const commit = approvedRevision(root, base);
  const approved = approvalAt(root, commit);
  if (!approved.valid) throw new Error(`Kit 基线预设无法解析：${approved.diagnostics.join("；")}`);
  if (approved.id === active.id && sameBindingStatus(approved, active)) return { ...active, approvedCommit: commit };
  return { ...approved, source: "approved-baseline", approvedCommit: commit,
    baselineConflict: { active: active.id, approved: approved.id, activeStatus: active.bindingStatus, approvedStatus: approved.bindingStatus, commit } };
}

module.exports = { resolveProfileForValidation };
