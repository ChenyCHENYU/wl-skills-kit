"use strict";

// A host often sends the open Vue file even for a standalone platform query.
// Only an active request to work on source code creates a frontend obligation.
function includesFrontend(evidence, frontend) {
  return evidence.activeText.split(/[，。；;,\n]/u).some(clause => {
    const action = clause.search(/(?:检查|校验|验证|复扫|扫描|审计|修改|修复|编辑|更新|调整|改动|实现|开发|生成|创建|新增|改一下)/u);
    if (action === -1) return false;
    const subject = clause.slice(action).toLowerCase();
    return frontend.taskKeywords.some(word => subject.includes(word.toLowerCase()));
  });
}

function prohibitsService(text) {
  return /(?:不(?:要|用|许|再|得|允许|需要)?|别|禁止|无需|严禁)\s*(?:再|直接|实际|自动|主动)?\s*(?:联?网请求|联网|连网|(?:调(?:用)?|访问|请求|连接|使用|发起)\s*(?:任何|真实|实际|外部|业务|线上)?\s*(?:远端|远程|后端|后台|服务端|服务|接口|网络|外网|API\b))|仅限本地|只(?:在|用)本地(?:文件|资料|代码|数据|缓存)|\b(?:offline only|(?:do not|don't|without)\s+(?:call(?:ing)?|access(?:ing)?|using|use|contact(?:ing)?)\s+(?:the\s+|any\s+)?(?:api|backend|remote|network|server)\b)/iu.test(text);
}

function backendAction(evidence, requested, goal) {
  const mode = goal === "preview" && requested.mode === "apply" ? "inspect" : requested.mode;
  const forbidden = /(?:禁用|停用|禁止|禁调)\s*MCP\b/iu.test(evidence.activeText) || evidence.excluded.some(item => item.kind === "prohibited"
    && /(?:调用|使用|执行|调|用|禁用|禁止|运行)\s*(?:任何|所有|业务|相关)?\s*MCP\b|(?:call|invoke|use)\s+(?:any\s+)?MCP\b/iu.test(item.text));
  const localOnly = prohibitsService(evidence.activeText)
    || evidence.excluded.some(item => item.kind === "prohibited" && prohibitsService(item.text));
  return { ...requested, mode, checksAllowed: requested.checksAllowed && !forbidden && !localOnly };
}

function previewOnly(evidence) {
  const text = evidence.activeText;
  const exclusive = /(?:只|仅)[^，。；;,\n]{0,20}预览|预览(?:就好|即可|为止)|\b(?:preview only|only preview|dry[- ]?run)\b/iu;
  const forbidWrite = /(?:不|别|禁止|无需|切勿|拒绝|跳过)(?:要|用|再|去|先|实际|真正|真的?|直接|自动|正式|执行|进行|向后台|向后端|往后台|任何|做|允许|\s)*(?:写入|写库|落库|提交|应用变更|保存|更新数据|执行变更|变更|修改数据|改动数据|改后台|改后端|动数据|删除数据|(?:删(?:除)?|创建)$)|(?:do not|don't|without)\s+(?:apply|write|save|submit)/iu;
  if (exclusive.test(text) || forbidWrite.test(text)
    || evidence.excluded.some(item => item.kind === "prohibited" && forbidWrite.test(item.text))) return true;
  if (/(?:先|首先)[^，。；;,\n]{0,8}预览|预览[^，。；;,\n]{0,6}(?:后|再)|预览[，,]\s*再/u.test(text)) return false;
  return /^(?:请|帮我|给我|麻烦|请帮忙|\s)*预览|预览[。！？]?$|(?:只|仅)(?:想|要)?(?:看看|看下|看一下|了解|知道).{0,30}(?:效果|影响|会改什么)/u.test(text);
}

const STAGE_OBJECTS = {
  "menu-sync": /菜单|导航|menu/iu, "dict-sync": /字典/u, "permission-sync": /角色|权限|授权|分配/u,
  "approval-flow": /审批流|流程模板/u, "page-codegen": /页面|管理页|列表|界面/u,
};

function suggestStages(decision, catalog) {
  if (decision.status !== "ambiguous") return decision;
  const ids = new Set(decision.independentSkills || decision.candidates.map(item => item.id));
  if (decision.pageDelivery?.stage === "produce-code") ids.add("page-codegen");
  const skills = catalog.filter(skill => ids.has(skill.id));
  if (skills.length < 2 || !skills.some(skill => skill.baselinePolicy === "own-domain")) return decision;
  const position = skill => {
    const found = decision.taskEvidence.activeText.search(STAGE_OBJECTS[skill.id] || skill.id);
    return found < 0 ? Infinity : found;
  };
  const suggestedSteps = skills.sort((a, b) => position(a) - position(b)).map(({ id, name }) => ({ skill: id, name }));
  const order = suggestedSteps.map(item => item.name + "（" + item.skill + "）").join(" → ");
  const reason = "本次尚未启动。建议按顺序拆分为 " + order + "。先确认顺序，再用同一 runId 逐步提交单一目标，写入前单独确认。";
  return { ...decision, suggestedSteps, independentSkills: suggestedSteps.map(item => item.skill), reason, reasons: [reason],
    ...(decision.pageDelivery ? { pageDelivery: { ...decision.pageDelivery, next: reason } } : {}),
    requiredChecks: [], requiredFiles: [], baselineRules: [], requiredRules: [], ready: false };
}

function workflowFor(evidence, queryOnly, tools, domains) {
  const goal = queryOnly ? "query" : previewOnly(evidence) ? "preview" : "apply";
  const stages = goal === "apply" ? ["preview", "apply", "postverify"] : [goal];
  return { domains, goal, requiredStage: "backend-" + stages[0], tools, stages,
    applyRequires: "explicit-confirmation-and-matching-planHash", postverify: "reported-only-from-actual-tool-result" };
}

// An apply for a planned task must match its latest preview, not an older
// revision or another step that happens to share a runId and tool name.
function previewReceipt(status, name) {
  const step = status.taskSteps?.at(-1);
  if (step?.validationStatus === "stale" || (!step && status.stale)) return null;
  const receipt = status.tools?.findLast(tool => tool.tool === name && tool.planEventId === step?.planEventId);
  return receipt?.summary?.backend;
}

function requirePreview(status, name, hash) {
  if (status.decision?.backendWorkflow?.goal === "preview") {
    throw new Error("本次只允许预览。需要写入时请重新说明操作目标，预览并确认后再提交。");
  }
  const facts = previewReceipt(status, name);
  if (!facts || facts.stage !== "preview" || facts.preview !== "passed" || facts.unchanged || !hash || facts.planHash !== hash) {
    throw Object.assign(new Error("本步骤缺少有效的对应预览，未发送写入请求。请用同一 runId 重新预览并确认。"), { code: "stale-plan" });
  }
}

function latestBusinessRecord(result) {
  const step = result.taskSteps?.at(-1);
  const relevant = result.tools?.filter(record => record.summary?.backend && (!step || record.planEventId === step.planEventId));
  return relevant?.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt)).at(-1)?.summary.backend;
}

function outcome(state, message) { return { state, message }; }

function checkedWrite(latest) {
  if (latest.postverify === "passed") return outcome("verified", "已写入并完成回查。");
  if (latest.postverify === "failed") return outcome("verification-failed", "已写入，但回查不一致。请核对目标系统，勿重复提交。");
  return outcome("awaiting-verification", "写入已返回，尚未证实实际结果。请先回查目标系统，勿重复提交。");
}

function checkedPreview(latest, goal) {
  if (latest.unchanged) return outcome("unchanged", "已核对现状，目标无需变更，未写入。");
  if (goal === "preview") return outcome("previewed", "仅预览任务已完成，未写入。");
  return outcome("awaiting-confirmation", "已生成预览，尚未写入。请核对预览，明确确认后再用同一 runId 和 planHash 提交。");
}

function currentResult(latest, goal) {
  if (latest.stage === "blocked") return outcome("blocked", latest.reason === "configuration"
    ? "本地连接配置不完整，未向后端发出请求。请检查 Kit 连接设置后重试。"
    : "本次调用被阻止，未发出请求。请核对本步骤的操作范围和预览记录。");
  if (latest.taskMatch === false) return outcome("mismatch", latest.reason);
  if (latest.stage === "apply" && latest.apply === "passed") return checkedWrite(latest);
  if (latest.stage === "query" && latest.query === "passed") return outcome("queried", "查询已返回有效结果，未写入。");
  if (latest.stage === "preview" && latest.preview === "passed") return checkedPreview(latest, goal);
  return outcome("unconfirmed", "本次结果未能核实。请先核对原工具返回与实际状态，勿重复提交。");
}

function businessProgress(workflow, result) {
  if ((result.taskSteps?.at(-1)?.validationStatus === "stale") || (!result.taskSteps?.length && result.stale)) return outcome("stale", "任务依据或连接已变化，请核对环境和账号后重新查询或预览。");
  const latest = latestBusinessRecord(result);
  if (latest) return currentResult(latest, workflow.goal);
  const action = workflow.goal === "preview" ? "仅预览，本次不写入" : "预览范围，确认前不写入";
  return outcome("planned", `使用 ${workflow.tools.join(" / ")} ${workflow.requiredStage === "backend-query" ? "只读查询" : action}，传入同一 runId 关联回执。`);
}

function stageNotice(notice, { reason, suggestedSteps }) {
  const summary = notice.summary.includes(reason) ? notice.summary : notice.summary + "\n" + reason;
  return { ...notice, suggestedSteps, summary, nextActions: [{ code: "split-task", message: reason }] };
}

function withBackendNotice(notice, decision, result) {
  const workflow = decision.backendWorkflow;
  if (!notice) return notice;
  if (decision.suggestedSteps) return stageNotice(notice, decision);
  if (!workflow?.tools?.length || decision.action?.checksAllowed !== true) return notice;
  const progress = { goal: workflow.goal, ...businessProgress(workflow, result) };
  const done = ["queried", "previewed", "verified", "unchanged"].includes(progress.state);
  const next = { code: "backend-operation", message: progress.message, tools: workflow.tools };
  const keep = item => !["execute-required-checks", "complete-pending-checks", "complete-partial-validation"].includes(item.code)
    || decision.requiredChecks.some(check => !check.startsWith("backend-"));
  return { ...notice, backendProgress: progress, summary: `${notice.summary}\n${progress.message}`,
    nextActions: [...(done ? [] : [next]), ...notice.nextActions.filter(keep)] };
}

module.exports = { backendAction, includesFrontend, suggestStages, workflowFor, requirePreview, withBackendNotice };
