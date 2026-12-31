"use strict";

function severity(item) {
  if (item.executionStatus === "failed" || item.validationStatus === "failed") return 0;
  if (item.validationStatus === "stale" || item.pendingChecks?.length) return 1;
  return ["passed", "not-applicable"].includes(item.validationStatus) ? 3 : 2;
}

// Keep the most recent entries within each priority when truncation is needed.
// Do not change ordering of complete histories or mutate the underlying receipt.
function prioritized(items, limit, rank = severity) {
  if (items.length <= limit) return items;
  return [...items].reverse().sort((a, b) => rank(a) - rank(b)).slice(0, limit);
}

function compactTaskStatus(status) {
  const { decision, notice, tools = [], records = [], currentScope, deliveryProgress, ...result } = status;
  // Keep the live result and latest tool outcomes. Snapshots can be requested with detail: "full".
  delete result.stages;
  delete result.evidenceDiagnostics;
  narrowEvidence(result);
  if (result.changeScopeVerification) result.changeScopeVerification = scopeView(result.changeScopeVerification);
  if (Array.isArray(result.taskSteps)) {
    result.taskStepsCount = result.taskSteps.length;
    result.openStepCount = result.taskSteps.filter(step => severity(step) < 3).length;
    result.taskSteps = prioritized(result.taskSteps, 10).map(step => narrowEvidence({ ...step }, 2));
  }
  const openSteps = new Set(result.taskSteps?.filter(step => severity(step) < 3).map(step => step.stepId));
  const finished = tools.filter(record => record.kind === "tool-finished");
  const selected = prioritized(finished, 5, tool => severity(tool) * 2 - Number(openSteps.has(tool.stepId)));
  return { ...result, detail: "summary", recordsCount: records.length, toolsCount: tools.length,
    fullEvidence: { tool: "wls_status", arguments: { runId: status.runId, detail: "full" } },
    currentScope, deliveryProgress,
    notice: statusNoticeView(notice),
    decision: decision && { status: decision.status, reason: decision.reason, selectedSkills: decision.selectedSkills,
      requiredChecks: decision.requiredChecks },
    tools: selected.map(record => ({
      eventId: record.eventId, stepId: record.stepId, planEventId: record.planEventId, targets: record.targets?.slice(0, 2),
      tool: record.tool, recordedAt: record.recordedAt, invocation: record.invocation,
      ...(record.summary?.backend ? { summary: { backend: record.summary.backend } } : {}),
      executionStatus: record.executionStatus, validationStatus: record.validationStatus, durationMs: record.durationMs,
      checks: record.checks?.map(({ id, status, reason }) => ({ id, status, reason })),
      checkedFilesCount: record.checkedFiles?.length,
    })),
  };
}

function narrowEvidence(value, limit = 10, fields = ["scopeGaps", "targets"]) {
  for (const field of fields) {
    if (!Array.isArray(value[field])) continue;
    value[`${field}Count`] = value[field].length;
    if (value[field].length > limit) value[`${field}Truncated`] = true;
    value[field] = value[field].slice(0, limit);
  }
  return value;
}

function scopeView(scope) {
  const view = narrowEvidence({ ...scope }, 5, ["changes", "problems", "missing", "unclassifiedCandidates", "outsideWitnesses"]);
  if (!scope.behavior) return view;
  view.behavior = { ...scope.behavior };
  for (const field of ["pages", "browserChecks"]) {
    const items = scope.behavior[field];
    if (!items || items.length <= 5) continue;
    view.behavior[`${field}Count`] = items.length;
    view.behavior[`${field}Truncated`] = true;
    view.behavior[field] = prioritized(items, 5, item => severity({ validationStatus: item.status }));
  }
  return view;
}

function statusNoticeView(notice) {
  if (!notice) return notice;
  const { summary, skills, reason, nextActions, projectVerification, pageDelivery, profileBinding, validationIssues, unverified } = notice;
  return { summary, skills, reason, nextActions, projectVerification, pageDelivery, profileBinding, unverified,
    backendProgress: notice.backendProgress, validationIssues: validationIssues?.slice(0, 10) };
}

module.exports = { compactTaskStatus };
