"use strict";

const path = require("node:path");

// Project only after startTask has saved the evidence. A route or a split
// suggestion has no event to fetch, even if the caller supplied a runId.
function evidenceFor(action, plan) {
  if (plan.kind === "task-decision" && plan.eventId && plan.recordPath && plan.runId) {
    return { tool: "wls_status", arguments: { runId: plan.runId, eventId: plan.eventId, detail: "full" }, eventId: plan.eventId };
  }
  return { tool: action === "explain" ? "wls_explain" : "wls_route", reuseInput: true, detail: "full" };
}

function planNotice(notice) {
  const { summary, skills, rules, unverified, warnings, usageChain, nextActions, backendProgress } = notice;
  return { summary, skills, unverified, warnings, backendProgress, decision: notice.decision,
    executionStatus: notice.executionStatus, validationStatus: notice.validationStatus,
    rules: rules?.map(({ id, name }) => ({ id, name })),
    usageChain: usageChain?.map(({ stage, status, evidence }) => ({ stage, status, evidence })),
    nextActions: nextActions?.map(action => action.code === "read-selected-files"
      ? { code: action.code, message: action.message } : action) };
}

function sample(view, key, limit) {
  const items = view[key];
  if (!Array.isArray(items) || items.length <= limit) return;
  view[key] = items.slice(0, limit);
  view[`${key}Count`] ??= items.length;
  view[`${key}Truncated`] = true;
}

function planScope(scope) {
  const { fileCount, pageCount, problems, fingerprint } = scope.baseline;
  const view = { ...scope, baseline: { fileCount, pageCount, problems, fingerprint } };
  for (const field of ["affectedPages", "excludedPages", "linkedComponents", "separateProjects", "explicitPageWitnesses", "scanRoots", "verifierInputs"]) sample(view, field, 10);
  return view;
}

function compactTaskPlan(action, plan) {
  const view = { ...plan, detail: "summary", fullEvidence: evidenceFor(action, plan), notice: planNotice(plan.notice) };
  for (const field of ["decision", "task", "taskEvidence", "inputSnapshot", "ruleSnapshot", "configSnapshot",
    "resourceOverrides", "resources", "ruleRefs", "ruleDetails"]) delete view[field];
  if (plan.taskEvidence?.excluded?.length) view.taskEvidence = { excluded: plan.taskEvidence.excluded };
  if (plan.candidates) view.candidates = plan.candidates.map(({ id, name, score, hits, contextHits }) => ({ id, name, score, hits, contextHits }));
  if (plan.decision) {
    const { status, selectedSkills, requiredChecks } = plan.decision;
    view.decision = { status, selectedSkills, requiredChecks };
  }
  if (plan.changeScope) view.changeScope = planScope(plan.changeScope);
  view.targets ??= plan.notice.targets;
  for (const field of ["targets", "contextTargets"]) sample(view, field, 10);
  return view;
}

function groupedPaths(files) {
  const groups = new Map();
  for (const file of files) {
    const dir = path.dirname(file);
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(path.basename(file));
  }
  return [...groups].map(([dir, names]) => names.length === 1
    ? path.join(dir, names[0]) : `${dir}${path.sep} 下的 ${names.join("、")}`).join("\n");
}

function nextSteps(plan) {
  const { notice } = plan;
  const alignment = notice.nextActions.find(item => item.code === "align-runtime");
  if (alignment) return [alignment.message];
  return notice.nextActions.filter(item => item.code !== "read-selected-files")
    .map(item => item.message).filter(message => message && !notice.summary.includes(message));
}

// Text-only hosts still need a usable next step without a second JSON copy.
function planReceiptHint(plan, tool) {
  if (plan.detail !== "summary" || tool === "wls_status") return "";
  const { fullEvidence, requiredFiles } = plan;
  const hints = nextSteps(plan);
  if (plan.action?.checksAllowed === false) hints.unshift("仅供参考，不执行检查或写入。");
  if (plan.ready && requiredFiles.length) hints.push(`按需读取：${groupedPaths(requiredFiles)}`);
  if (plan.changeScope?.kind === "batch-pages") {
    hints.push(`本次选中 ${plan.changeScope.affectedPagesCount} 项，项目候选 ${plan.changeScope.baseline.pageCount} 项。${plan.changeScope.basis}`);
  }
  hints.push(fullEvidence.tool === "wls_status"
    ? `用 wls_status 传原 runId 和 eventId=${plan.eventId} 查看本条原始证据。整次任务传 runId 和 detail="full"。`
    : `复核用 ${fullEvidence.tool} 传原参数和 detail="full"。`);
  return "\n" + hints.join("\n");
}

module.exports = { compactTaskPlan, planReceiptHint };
