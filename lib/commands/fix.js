"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { previewOnly } = require("../page-delivery-intent.cjs");
const { isWithin } = require("../project-path");
const { resolveProfileForValidation } = require("../project/profile-baseline.cjs");
const { assertProjectOwnership } = require("../project/target-scope.cjs");

function parseFix(args, defaultRoot) {
  const options = {};
  for (const name of ["target", "project", "run-id", "profile-base", "plan-hash"]) options[name] = { type: "string", multiple: true };
  for (const name of ["dry-run", "strict", "json", "typecheck"]) options[name] = { type: "boolean" };
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  flattenOptions(values);
  if (positionals.slice(1).some(value => !value.trim())) throw new Error("修复目标不能为空，请明确文件或目录");
  if (positionals.length > 2 || (values.target && positionals[1] && values.target !== positionals[1])) throw new Error("fix 只接受一个目标文件或目录");
  return { ...values, target: values.target || positionals[1] || defaultRoot() };
}

function flattenOptions(values) {
  for (const [name, value] of Object.entries(values)) {
    if (!Array.isArray(value)) continue;
    if (value.length !== 1 || !value[0].trim()) throw new Error("--" + name + " 只接受一个有效值");
    values[name] = value[0];
  }
}

function checkTask(root, opts, target) {
  const integration = require("../task-integration");
  const plan = integration.core.latestTask(opts);
  if (!plan) return;
  const { action } = plan.decision;
  if (action?.mode !== "apply" || !action.checksAllowed || previewOnly(plan.task)) throw new Error("本次任务仅允许检查或预览，请使用 fix --dry-run");
  if (plan.evidenceBoundary?.scope !== opts.evidenceBoundary.scope) throw new Error("任务预设已变化，请重新判定");
  if (plan.targets.length && !plan.targets.some(item => isWithin(path.resolve(root, item), target))) {
    throw new Error("修复范围超出本次任务，请指定已确认的目标");
  }
}

function prepareFix(root, args, defaultRoot) {
  const values = parseFix(args, defaultRoot);
  const target = assertProjectOwnership(root, values.target);
  const profile = resolveProfileForValidation(root, { base: values["profile-base"], legacyStandalone: true });
  if (profile.baselineConflict) throw new Error("修复预设与批准基线不同，请先确认绑定");
  const runId = values["run-id"] || process.env.WL_TASK_RUN_ID;
  if (runId && !values["dry-run"]) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(runId)) throw new Error("Invalid WL runId");
    checkTask(root, require("../task-integration").taskOptions(root, { runId, profile }), target);
  }
  return { target: values.target, dryRun: values["dry-run"], platformFixes: profile.id === "wl-jh",
    profile: profile.id, expectedPlanHash: values["plan-hash"] };
}

// Only re-read an owning page for a file when its index actually exists.
function recheckTarget(root, target) {
  const file = path.resolve(root, target);
  if (!fs.statSync(file).isFile() || path.basename(file) === "index.vue") return target;
  if (!fs.existsSync(path.join(path.dirname(file), "index.vue"))) return target;
  return path.relative(root, path.dirname(file)) || ".";
}

function bindRepair(summary, repair) {
  const checked = new Set(summary.checkedFiles || []);
  const uncovered = repair.files.map(f => f.rel).filter(file => !checked.has(file));
  summary.repair = { phase: "after-fix", fixedCount: repair.fixedCount, changedFiles: repair.files.length,
    planHash: repair.planHash, mechanical: "passed", outsidePageChecks: uncovered };
  if (uncovered.length) {
    summary.profileCoverage = "partial";
    summary.profileChecks = [...(summary.profileChecks || []), { id: "fix-page-coverage", status: "unverified",
      reason: uncovered.length + " 个文件已复核机械改动，未被页面规则直接覆盖，请核对相关样式或脚本" }];
  }
}

module.exports = { prepareFix, recheckTarget, bindRepair };
