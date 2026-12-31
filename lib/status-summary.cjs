"use strict";

// A status projection is never fed back into execution or used to infer a pass.
// The original event store remains the only authority for follow-up operations.
const MAX_BYTES = 32768;
const bytes = value => Buffer.byteLength(JSON.stringify(value));
function preview(items, limit, budget) {
  const values = [];
  for (const item of items || []) {
    if (values.length === limit || bytes(item) > budget) break;
    values.push(item);
    budget -= bytes(item);
  }
  return { total: items?.length || 0, items: values, omitted: (items?.length || 0) - values.length };
}

function issueIndex(records = []) {
  const counts = Object.create(null);
  const attention = [];
  let checks = 0;
  for (const record of records) {
    for (const check of record.checks || []) {
      checks++;
      counts[check.status] = (counts[check.status] || 0) + 1;
      if (check.severity || !["passed", "not-applicable"].includes(check.status)) {
        const { id, status, reason, severity, findingCount, suggestion } = check;
        attention.push({ eventId: record.eventId, id, status, reason, severity, findingCount, suggestion });
      }
    }
  }
  return { checks, counts, attention: preview(attention.reverse(), 16, 4600) };
}

function summarize(result) {
  const { integration, runId, executionStatus, validationStatus, stale, planStale, stages, notice = {} } = result;
  const records = result.records || [];
  const history = records.slice(-16).reverse().map(({ eventId, kind, tool, stepId, validationStatus }) =>
    ({ eventId, kind, tool, stepId, validationStatus }));
  const summary = {
    detail: "summary", runId, executionStatus, validationStatus, stale, planStale, stages, integration,
    summary: notice.summary, nextActions: preview(notice.nextActions, 4, 2200),
    pendingChecks: preview(result.pendingChecks, 16, 1800),
    diagnostics: preview(result.evidenceDiagnostics, 8, 1500),
    issues: preview(notice.validationIssues, 8, 2300),
    history: { total: records.length, recent: history, ...issueIndex(records) },
    fullRequest: { operation: "status", detail: "full", runId, projectRoot: integration.projectRoot }
  };
  if (bytes(summary) > MAX_BYTES) {
    // Never truncate a target or executor list into a different valid permission.
    const { scope, ...core } = integration;
    const { schemaVersion, status, reason, adopted, projectType, inherited } = scope || {};
    summary.integration = { ...core, ready: false, allowedExecutors: [], ruleRefs: [], targets: [],
      selectedSkills: [], requiredChecks: [], runtime: null,
      scope: scope ? { schemaVersion, status, reason, adopted, projectType, inherited } : null };
    summary.requiresFullResult = true;
    summary.summary = "记录较长，请使用 fullRequest 查阅完整范围和判定依据。";
  }
  if (bytes(summary) > MAX_BYTES) throw new Error("状态超出摘要上限，请使用 detail=full 读取完整结果");
  return summary;
}

module.exports = { summarize, MAX_BYTES };
