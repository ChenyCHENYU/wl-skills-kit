"use strict";

const { execFileSync } = require("node:child_process");

function git(root, args, failure) {
  try {
    return execFileSync("git", ["--no-optional-locks", ...args], {
      cwd: root, encoding: "utf8", timeout: 10000, maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw new Error(failure);
  }
}

function committedRevision(root, revision) {
  return git(root, ["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`],
    "无法读取 Git 提交，请提供已拉取的基线及有效的 HEAD。").trim();
}

function parseDiff(output) {
  const fields = output.split("\0");
  fields.pop();
  const entries = [];
  for (let index = 0; index < fields.length; index += 2) {
    const [status, file] = fields.slice(index, index + 2);
    if (!/^[AMDT]$/u.test(status) || !file || file.split("/").some(segment => !segment || segment === "." || segment === "..")) {
      throw new Error("Git 返回了无法确认的变更文件，未将结果视为通过。");
    }
    entries.push({ status, file });
  }
  return entries;
}

function committedDiff(root, revision) {
  const base = committedRevision(root, revision);
  const head = committedRevision(root, "HEAD");
  const mergeBases = git(root, ["merge-base", "--all", base, head], "无法计算合并基线，请拉取必要的 Git 历史后重试。").trim().split("\n");
  const mergeBase = mergeBases[0];
  if (!mergeBase || mergeBases.length !== 1) throw new Error("Git 历史有多个合并基线，无法唯一确定校验范围。");
  const dirty = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=no", "--", "."],
    "无法核验工作区与 HEAD 一致。");
  if (dirty) throw new Error("--changed-from 需要当前项目已跟踪的文件与 HEAD 一致。请在 CI 检出的提交上校验。");
  const untrackedInputs = git(root, ["ls-files", "--others", "--exclude-standard", "-z", "--", "src", "AGENTS.md", ".wl-skills/config.json", ".wl-skills-validate.json", "tsconfig.json"],
    "无法核验当前项目的源码及校验配置。");
  if (untrackedInputs) throw new Error("--changed-from 检测到未跟踪的源码或校验输入。请在 CI 检出的提交上校验。");
  const output = git(root, ["diff", "--no-ext-diff", "--no-textconv", "--relative", "--no-renames", "--name-status", "-z", mergeBase, head, "--", "."],
    "无法读取合并范围的文件差异。");
  return { base, head, mergeBase, entries: parseDiff(output) };
}

function recordDiffCoverage(range, summary, issues, acceptsFile) {
  const { entries, ...revisions } = range;
  const existing = entries.filter(({ file, status }) => status !== "D" && acceptsFile(file)).map(({ file }) => file);
  const checked = new Set(summary.checkedFiles);
  const missing = existing.filter(file => !checked.has(file));
  const required = (summary.profileChecks || []).filter(check => check.status === "unverified"
    && ["robot-delivery-policy", "robot-auto-imports"].includes(check.id));
  for (const file of missing) {
    issues.push({ level: "error", rule: "ROBOT_DIFF_UNCHECKED_FILE", dir: file, text: "此变更文件未被 RobotAdmin 校验读取，请核对项目范围及文件类型。" });
  }
  for (const check of required) {
    issues.push({ level: "error", rule: "ROBOT_DIFF_POLICY_EVIDENCE", dir: ".", text: check.reason });
  }
  const status = missing.length || required.length ? "failed" : existing.length ? "passed" : "skipped";
  const reason = { failed: "合并差异存在未检查文件或缺少静态校验依据。", passed: "已覆盖合并差异中的适用文件。", skipped: "合并差异中没有适用的现存源码或路由样本。" }[status];
  summary.changeRange = { ...revisions, changedCount: entries.length, checkedCount: existing.length - missing.length, deletedCount: entries.filter(entry => entry.status === "D").length };
  summary.profileChecks.push({ id: "robot-diff-scope", status, reason, evidencePaths: existing.filter(file => checked.has(file)) });
}

module.exports = { committedDiff, recordDiffCoverage };
