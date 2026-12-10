"use strict";

function compactTaskStatus(status) {
  const { decision, notice, tools = [], records = [], currentScope, deliveryProgress, ...result } = status;
  // Keep the live result and latest tool outcomes. Snapshots can be requested with detail: "full".
  delete result.stages;
  delete result.evidenceDiagnostics;
  return { ...result, detail: "summary", recordsCount: records.length, toolsCount: tools.length,
    currentScope, deliveryProgress,
    notice: statusNoticeView(notice),
    decision: decision && { status: decision.status, reason: decision.reason, selectedSkills: decision.selectedSkills,
      requiredChecks: decision.requiredChecks },
    tools: tools.filter(record => record.kind === "tool-finished").slice(-5).map(record => ({
      tool: record.tool, recordedAt: record.recordedAt,
      executionStatus: record.executionStatus, validationStatus: record.validationStatus, durationMs: record.durationMs,
      checks: record.checks?.map(({ id, status, reason }) => ({ id, status, reason })),
      checkedFilesCount: record.checkedFiles?.length,
    })),
  };
}

function statusNoticeView(notice) {
  if (!notice) return notice;
  const { summary, skills, reason, nextActions, projectVerification, pageDelivery, profileBinding, validationIssues, unverified } = notice;
  return { summary, skills, reason, nextActions, projectVerification, pageDelivery, profileBinding, unverified,
    validationIssues: validationIssues?.slice(0, 10) };
}

module.exports = { compactTaskStatus };
