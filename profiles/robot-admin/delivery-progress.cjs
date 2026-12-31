"use strict";

const path = require("node:path");
const { NATIVE_CHECK_PREFIX, nativeEvidenceFresh } = require("./native-check.cjs");

const validators = new Set(["validate", "validate-page"]);
const planFailures = new Set(["gap", "ambiguous", "needs-context", "not-applicable"]);

function matchesScope(record, targets, root) {
  if (!targets?.length) return true;
  return record.targets?.some(checked => targets.some(target => {
    const a = path.resolve(root, checked);
    const b = path.resolve(root, target);
    return a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep);
  }));
}

function afterPlan(record, plan) {
  if (!plan) return true;
  if (record.evidenceBoundary) return record.evidenceBoundary.planEventId === plan.eventId;
  return (record.executionStartedAt || record.recordedAt) > plan.recordedAt;
}

function readTools(result, root) {
  const plan = result.records?.findLast(record => record.kind === "task-decision");
  const currentTools = result.tools || [];
  return currentTools.filter(record => afterPlan(record, plan) && matchesScope(record, result.targets, root));
}

function generationState(records) {
  const latest = records.filter(record => ["scenario-render", "scenario-verify"].includes(record.tool))
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt)).at(-1);
  if (!latest) return { status: "unverified" };
  return { status: latest.executionStatus === "completed" ? "passed" : "failed",
    tool: latest.tool, receiptId: latest.eventId, outputDir: latest.summary?.outputDir };
}

function checkStatus(checks, hasScopeGaps) {
  if (checks.some(check => check.status === "failed")) return "failed";
  if (!checks.length) return "unverified";
  if (hasScopeGaps || checks.some(check => !["passed", "not-applicable"].includes(check.status))) return "partial";
  return "passed";
}

function staticVerification(records, result, allowed) {
  if (!allowed) return { id: "kit-static", status: "not-applicable" };
  const relevant = records.filter(record => validators.has(record.tool));
  // Keep project-native script evidence separate from Kit's optional compiler invocation.
  const checks = relevant.flatMap(record => (record.checks || []).filter(check => check.id !== "typecheck"));
  const status = checkStatus(checks, Boolean(result.scopeGaps?.length));
  return { id: "kit-static", status, checkedFiles: new Set(relevant.flatMap(record => (record.checkedFiles || []).map(file => file.path))).size };
}

function blockedPlan(decision) {
  const delivery = decision.pageDelivery;
  if (delivery?.blocked) return { code: "resolve-task", message: delivery.next };
  return planFailures.has(decision.status) ? { code: "resolve-task", message: decision.reason || "先解决任务回执中的范围或能力缺口。" } : null;
}

function blockingAction(result, decision, generation, staticCheck) {
  if (result.planStale) return { code: "replan", message: "项目依据已变更。重新判定本任务后，按新范围处理。" };
  const blocked = blockedPlan(decision);
  if (blocked) return blocked;
  if (result.stale) return { code: "refresh-evidence", message: "已有检查证据已过期。按当前文件和项目依据重新验证。" };
  if (generation?.status === "failed") return { code: "fix-scenario", message: "核对最近一次场景生成或复验报错，修正后重试。" };
  if (staticCheck.status === "failed") return { code: "fix-static-check", message: "先修复最近页面检查列出的错误，再用同一 runId 复验。" };
  return null;
}

function nextAction(result, decision, generation, staticCheck, native) {
  const blocker = blockingAction(result, decision, generation, staticCheck);
  if (blocker) return blocker;
  if (result.executionStatus === "running") return { code: "await-result", message: "已有工具正在执行，完成后再查看同一 runId 的回执。" };
  if (generation?.status === "unverified" && staticCheck.status === "unverified") {
    if (decision.pageDelivery.pattern === "list-detail") return {
      code: "prepare-scenario",
      message: `用 ${decision.pageDelivery.tableComponent} 和修订 5 的 list-detail，按列表接口声明 detailFields。预览只读抽屉，复用同一 runId 验证翻页与切页返回。`,
    };
    const setup = decision.pageDelivery.tableComponent === "MachTable"
      ? '当前使用 MachTable 服务端分页。在修订 4 场景顶层填写 "tableComponent": "MachTable"。'
      : "当前模板使用 C_Table 和内置分页。";
    return { code: "prepare-scenario", message: setup + "确认接口与字段后预览只读列表，生成或复验时复用同一 runId。" };
  }
  if (["unverified", "partial"].includes(staticCheck.status)) {
    return { code: "verify-source", message: "按目标文件或页面目录完成 Kit 静态检查，补齐回执中待核验的检查项。" };
  }
  if (native.pendingChecks.length) return nativeNextAction(result.runId, native);
  return { code: "check-evidence", message: "查看本任务已确认的产物和检查证据。" };
}

function nativeNextAction(runId, native) {
  const available = native.checks.filter(check => check.status !== "passed" && check.availability === "available");
  const failed = available.find(check => check.status === "failed");
  const next = failed || available[0];
  if (!next) return { code: "verify-project", message: "项目原生检查脚本缺失，按项目约定补齐对应命令后再核验。" };
  const argv = ["bun", "run", "wl-skills", "verify-project", "--run-id", runId, "--check", next.id];
  return failed
    ? { code: "fix-project-check", message: `查看项目检查 ${next.id} 的退出信息。修复后复用当前任务复验。`, argv }
    : { code: "verify-project", message: `本次还需运行项目检查 ${next.id}，结果会记在当前任务。`, argv };
}

function progressStatus(result, next, stages) {
  if (["replan", "refresh-evidence"].includes(next.code)) return "stale";
  if (next.code === "resolve-task") return "blocked";
  if (stages.some(stage => stage.status === "failed")) return "failed";
  if (next.code === "await-result") return "running";
  if (stages.some(stage => stage.status === "stale")) return "stale";
  return stages.every(stage => ["passed", "not-applicable"].includes(stage.status)) ? "passed" : "pending";
}

function nativeCheckResult(check, records, stale, root) {
  const matches = records.filter(record => record.tool === NATIVE_CHECK_PREFIX + check.id && record.summary?.nativeCheck?.id === check.id);
  if (matches.length !== 1) return { ...check, status: "unverified" };
  const [receipt] = matches;
  const { argv, exitCode, outcome } = receipt.summary.nativeCheck;
  const status = stale || !nativeEvidenceFresh(receipt, root) ? "stale" : nativeReceiptStatus(receipt);
  return { ...check, status, argv, exitCode, outcome, receiptId: receipt.eventId };
}

function nativeReceiptStatus(receipt) {
  if (receipt.changedDuringCheck || receipt.summary?.nativeCheck?.inputRootsChanged) return "stale";
  if (["passed", "failed"].includes(receipt.validationStatus)) return receipt.validationStatus;
  return "unverified";
}

function projectVerification(decision, records, stale, root) {
  const checks = (decision.projectVerification?.checks || []).map(check => nativeCheckResult(check, records, stale, root));
  const pendingChecks = checks.filter(check => check.status !== "passed").map(check => check.id);
  const status = !checks.length ? "not-applicable"
    : checks.some(check => check.status === "failed") ? "failed"
    : checks.some(check => check.status === "stale") ? "stale"
    : pendingChecks.length === 0 ? "passed"
    : checks.some(check => check.status === "passed") ? "partial" : "unverified";
  return { id: "project-native", status, pendingChecks, checks };
}

function progressStages(result, generation, staticCheck, native) {
  const stages = [generation, staticCheck, native].filter(Boolean);
  if (!result.stale) return stages;
  return stages.map(stage => stage.status === "passed" ? { ...stage, status: "stale" } : stage);
}

function hasDeliveryWork(decision) {
  return (decision?.projectVerification || decision?.pageDelivery) && !decision.pageDelivery?.previewOnly
    && !["explain", "plan"].includes(decision.action?.mode);
}

function deliveryProgress(result, decision, root) {
  if (!hasDeliveryWork(decision)) return null;
  const records = readTools(result, root);
  const generation = decision.pageDelivery?.stage === "produce-code" ? { id: "scenario-output", ...generationState(records) } : null;
  const staticCheck = staticVerification(records, result, decision.action?.checksAllowed);
  const native = projectVerification(decision, records, result.stale, root);
  const stages = progressStages(result, generation, staticCheck, native);
  const next = nextAction(result, decision, generation, staticCheck, native);
  return { status: progressStatus(result, next, stages), stages, nextAction: next };
}

module.exports = { deliveryProgress };
