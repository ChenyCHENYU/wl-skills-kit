"use strict";

/**
 * Dependency-free task evidence snapshot. Domain routing remains in each package.
 * Preserve the prompt; exclude explicit prohibitions and historical clauses from
 * capability scoring. Intent never substitutes for business write authorization.
 */
const HISTORY = /^(?:原来(?:要|想|计划|要求)|旧(?:需求|文档|任务|方案)|历史(?:需求|任务|记录)|上(?:次|一轮|轮|一版)|之前|以前|(?:用户|客户).{0,8}(?:曾|原先)(?:说|要求|提)|曾(?:说|要求|提到)|previous(?:\s+(?:request|task))?|previously|used to|historical)/iu;
const CURRENT = /(?:本次|这次|此次|现在|当前任务|实际要求|改为|而是|this time|now|instead)/iu;
const NEGATIVE = /^(?:(?:请|本次|这次|此次|本轮|现在|这里|暂时|暂|先|也|并且|且|同时|还)\s*)*(?:不允许|严禁|不要|不用|无需|禁止|不得|不可|不能|切勿|别|不再|不需要|不必|不(?:动(?!产)|做|用|画|生成|执行|运行|跑|调用|使用|检查|校验|扫描|测试|新增|实现|修改|改写|改|修|补|删|迁移|创建|编写|写|修复|修正|美化|切换|适配|设计|自动)|跳过|do not\b|don't\b|don’t\b|without\b|skip\b)/iu;
const INDIRECT_NEGATIVE = /^(?:(?:请你?|本次|这次|此次|本轮|现在|这里|暂时|暂|先|也|并且|且|同时|还)\s*)*(?:(?:我|我们)(?:暂时|暂|先|现在)?不(?:想|打算|希望|需要)(?:你们?|帮我)?|(?:我|我们)?(?:并)?不是(?:让你|要你|要|想让你)|你(?:暂时|先)?不要|不要)/u;
const APPLY = /生成|绘制|画出|新增|增加|实现|修改|改写|改成|改为|编写|写清楚|修复|修正|修一下|修好|美化|切换|适配|整改|创建|(?:批量)?建(?:一个|个)?(?:菜单|角色|字典|页面|接口)|删除|移除|更新|分配|授权|授予|登记|迁移|重构|同步|统一|调整|收紧|优化|完善|补充|补齐|补上|补[^，。;\n]{0,12}(?:注释|单元测试|单测|测试用例|正反例)|\b(?:generate|draw|create|delete|remove|update|assign|grant|implement|modify|write|fix|repair|migrate|refactor|adjust|optimize|improve|beautify)\b/iu;
const INSPECT = /查(?:角色|菜单|权限|字典)|检查|校验|验证|审查|审计|扫描|评审|核对|走查|梳理|查询|查看|排查|诊断|巡检|定位(?:异常|错误|问题|故障|原因)|看看(?:后台|服务|系统|异常|运行)?日志|查一下|查找|列出|读取|预览|评估(?:版本|发布|测试|放行)|(?:运行|执行|跑)(?:自动)?(?:测试|质量门)|(?:运行|执行|跑)[^，。;\n]{0,16}冒烟|(?:挑选|选取|选出)[^，。;\n]{0,16}冒烟|\b(?:check|validate|verify|inspect|review|audit|scan|query|lookup|list|read|preview|run\s+(?:tests?|checks?|quality\s+gates?))\b/iu;
// Keep short prohibitions aligned with action vocabulary as that vocabulary grows.
const SHORT_NEGATIVE = new RegExp(`^不(?:${APPLY.source}|${INSPECT.source})`, "iu");
const PREFIX = /^(?:(?:本次|这次|此次|现在|先|暂时|请问|请|麻烦你?|帮我|给我|我(?:只|仅)?(?:希望|想要|想)|你(?:能否|可以|能不能)?|能否|可以|能不能|只是|仅是|只|仅|需要)|(?:please|can you|could you|would you|only|just|first|this time|now|instead)\b)\s*/iu;
const EXPLAIN = /^(?:解释|说明|介绍|讨论|分析|了解|咨询|说说|讲讲|如何|怎么|为什么|explain\b|describe\b|discuss\b|analy[sz]e\b|how\b|why\b)/iu;
const BACKGROUND = /^(?:为了|为(?:了)?(?=修复|生成|实现|修改)|目的是|背景是|in order to\b|for the purpose of\b)/iu;
const PLAN = /^(?:(?:列|制定|提供|给出|做)(?:一个|一份|个)?[^，。;\n]{0,40}(?:计划|步骤|方案)|(?:一个|一份)?[^，。;\n]{0,40}(?:计划|步骤)\s*$|[^，。;\n]{1,40}(?:做|拟定|制定)(?:一个|一份|个)?方案\s*$|plan\b)/iu;
const QUOTES = new Map([['"','"'],["'","'"],["“","”"],["‘","’"],["「","」"],["『","』"]]);
const CONTRAST = /^(?:(?:但是|但|而是|改为)(?=\s*(?:本次|这次|现在|实际|当前|我|你|我们|请|只|仅|先|要|需要|不|别|检查|审查|生成|修改|修复|修正|创建|实现|补充|优化|美化|扫描|评审|解释|说明|设计|执行))|(?:本次|这次|此次|现在)(?=\s*(?:只|仅|请|要|需要|检查|审查|生成|修改|补充))|(?:but|instead|this time|now)\b)/iu;

function normalized(text) { return String(text || "").normalize("NFKC").toLowerCase().trim(); }

function quoteEnd(text,index,stack) {
  const character = text[index];
  if (stack.at(-1) === character) { stack.pop(); return true; }
  if (!QUOTES.has(character) || character === "'" && /[a-z]/iu.test(text[index - 1] || '') && /[a-z]/iu.test(text[index + 1] || '')) return false;
  stack.push(QUOTES.get(character)); return true;
}

function isSeparator(text, index) {
  return /[，,。；;!?！？\n]/u.test(text[index]) || text[index] === "." && /\s/u.test(text[index + 1] || " ");
}

function clausesFor(text) {
  const parts = []; const stack = []; let raw = ''; let visible = ''; let hasText = false;
  const finish = () => {if(raw.trim())parts.push({raw:raw.trim(),visible:visible.trim()});raw = '';visible = '';hasText = false;};
  for(let index = 0;index < text.length;index += 1){
    const character = text[index]; const outside = stack.length === 0;
    if(outside && isSeparator(text, index)){finish();continue;}
    if(outside && hasText && CONTRAST.test(text.slice(index)))finish();
    if (character.trim()) hasText = true;
    const delimiter = quoteEnd(text,index,stack);
    raw += character; visible += outside && !delimiter ? character : ' ';
  }
  finish();return parts;
}

function analyzeTask(task) {
  const original = String(task || "").normalize("NFKC");
  const clauses = clausesFor(original);
  const excluded = [];
  const active = [];
  for (const {raw,visible} of clauses) {
    const clause = raw.replace(/^(?:(?:但是|不过|但|而是)\s*|改为(?=\s*(?:只|仅|检查|审查|扫描|解释|说明|生成|修改|修复|创建|执行))\s*)/u, "").trim();
    if (BACKGROUND.test(visible)) {
      excluded.push({ kind: "background", text: clause });
    } else if (HISTORY.test(visible) && !CURRENT.test(visible)) {
      excluded.push({ kind: "historical", text: clause });
    } else if (NEGATIVE.test(clause) || INDIRECT_NEGATIVE.test(clause) || SHORT_NEGATIVE.test(requestText(clause).replace(/^(?:我|我们|你|你们)(?=不)/u, ""))) {
      excluded.push({ kind: "prohibited", text: clause });
    } else {
      appendCurrentClause(raw, visible, clause, active, excluded);
    }
  }
  const activeText = active.join("，");
  return {schemaVersion:1,activeText,excluded,action:actionEvidence(activeText,excluded)};
}

function appendCurrentClause(raw, visible, clause, active, excluded) {
  // A restriction may follow the action without punctuation. Quoted button
  // names and examples have already been masked in visible.
  const stop = visible.search(/(?:不要|别|禁止|不得|不用|无需|不必|不需要|跳过)(?=(?:再|先|自动|直接|执行|运行|跑|调用|使用|任何|所有)*(?:检查|校验|扫描|工具|命令))/u);
  const suffix = stop > 0 ? raw.slice(stop) : "";
  if (suffix && stopsChecks(suffix)) {
    active.push(raw.slice(0, stop).trim());
    excluded.push({ kind: "prohibited", text: suffix });
  } else active.push(clause);
}

function requestText(text) {
  let value = text.trim(); let next = value.replace(PREFIX,'');
  while(next !== value){value = next;next = value.replace(PREFIX,'');}
  return value;
}

// A reproduction step supplies context. It must not outweigh an explicit
// request for an explanation or authorize changes to the project.
function describesReproduction(text) {
  const step = /^(?:当|每次|我)?切换(?:到)?[^，。；;\n]{0,18}(?:主题|模式|菜单|页签|标签页|页面|tab)[^，。；;\n]{0,12}(?:后|时|回来|返回|之后|再打开)/iu;
  return step.test(text) && !APPLY.test(text.replace("切换", ""));
}

function verificationQuestion(text) {
  return /^(?:检查|核对|校验|确认|验证|查看|查询|排查|审查)[^，。；;\n]{0,60}(?:是否|有没有|有无|是不是|能否)[^，。；;\n]{0,24}(?:同步|更新|写入|生效|修改|调整|授权|生成|删除|迁移|创建|修复)(?:过|完|成功|完成|了|到位|一致|正确|的?情况)?$/u.test(text)
    && !/(?:然后|并且|再|同时|并)(?:请|帮我)?(?:同步|修复|更新|修改|删除|创建|生成)/u.test(text);
}

function inspectsExisting(text) {
  const request = requestText(text);
  return /^(?:检查|核对|查看|查询|查一下|验证|列出|审查|审计|校验)(?:已经|已|刚刚|刚)(?:批量)?(?:创建|新增|修改|生成|更新|同步|分配|授权)(?:过|完成)?的/u.test(request)
    && !/(?:然后|再|同时|并|之后|后)(?:请|帮我)?(?:同步|修复|更新|修改|删除|创建|生成|分配|授权|调整|重构)/u.test(request);
}

function inspectsRowCount(request) {
  // An UPDATE count is a verification object, not a request to execute SQL.
  return /^(?:检查|审查|核对|验证|排查|查看|校验|review\b|verify\b|check\b)/iu.test(request)
    && /(?:更新|删除|修改)(?:影响的?)?行数|update\s+(?:row\s+)?count/iu.test(request)
    && !APPLY.test(request.replace(/(?:更新|删除|修改)(?:影响的?)?行数|update\s+(?:row\s+)?count/giu, ""));
}

function readOnlyRequest(request) {
  if(EXPLAIN.test(request) || asksForInstructions(request))return 'explain';
  if(describesReproduction(request))return 'context';
  if(verificationQuestion(request))return 'inspect';
  if (inspectsRowCount(request)) return 'inspect';
  if (inspectsExisting(request)) return 'inspect';
  if (asksForPlan(request)) return 'plan';
  if (/^(?:查询|查看|列出|查一下).{0,30}可(?:分配|授权|用).{0,12}(?:角色|菜单|权限)$/u.test(request))return 'inspect';
  return null;
}

function asksForPlan(request) {
  if (/^(?:列出|指出|给出|整理|提供|写出|输出).{0,24}(?:修改|修复|调整|优化|整改)建议$/u.test(request)) return true;
  if(/^(?:看|看看|生成|输出|给出)?(?:下|一下|一份)?(?:方案|计划|思路)$/u.test(request)) return true;
  if(PLAN.test(request) || /^(?:给我)?(?:生成|输出|拟定|写|整理).{0,40}(?:的方案|设计方案|实现方案|修改方案|修复方案)$/u.test(request)) return true;
  return false;
}

function asksForInstructions(request) {
  // “批量创建菜单怎么做” names the operation as the topic of a question.
  // Keep separate, explicit follow-up clauses eligible for their own action.
  return /^(?:想知道|想了解|要告诉我|告诉我|讲一下|讲解|说一下|请教)/u.test(request)
    || /(?:是什么原因|什么原因|前(?:应当|应该|需要|要)?(?:核对|检查|确认)什么)(?:呢|啊|好)?$/u.test(request)
    || /^[^，。；;\n]{1,64}(?:怎么(?:样)?|如何|为什么|怎样)(?!样式).{0,70}$/u.test(request)
      && !/(?:然后|再帮我|顺便|并且|并)(?:解释|说明|介绍|告诉我|演示|说说)|(?:怎么|如何|为什么).{0,28}(?:然后|再|并)(?:请|帮我)?(?:检查|修复|修改|更新|生成|创建|执行)/u.test(request);
}

function clauseMode(text,visible) {
  const request = requestText(visible || text);
  const readOnly = readOnlyRequest(request);
  if (readOnly) return readOnly;
  if(APPLY.test(visible || text) || requestedArtifact(request))return 'apply';
  if(INSPECT.test(visible || text))return 'inspect';
  return 'unspecified';
}

function requestedArtifact(request) {
  if (/(?:不要|不必|别|无需|禁止|不设计|不做|不画)/u.test(request)) return false;
  return /^(?:(?:给|为)[^，。;\n]{1,32})?(?:设计|写)|^design\b|^(?:按|根据|依据|参考)[^，。;\n]{1,40}设计[^，。;\n]{0,24}(?:接口|数据库|架构)|^(?:给|为|按|根据|依据|参考)[^，。;\n]{1,32}(?:做|画)[^，。;\n]{0,16}(?:低保真草图|原型)/iu.test(request);
}

function stopsChecks(text) {
  text = text.replace(INDIRECT_NEGATIVE, "不要");
  const parts = text.split(/(?:也|并且|且|同时|以及)\s*(?=(?:先|暂时)?(?:不|别|禁止|无需))/u);
  if (parts.length > 1) return parts.some(stopsChecks);
  const chinese = /^(?:(?:请你?|本次|这次|此次|本轮|现在|这里|暂时|暂|先|也|并且|且|同时|还)\s*)*(?:不允许|严禁|不要|不用|无需|禁止|不得|不可|不能|切勿|别|不再|不需要|不必|跳过|不)(?:再|自动|进行|做)?(?:(?:调用|使用)(?:任何|所有)?(?:工具|命令)|(?:执行|运行|跑)?(?:任何|所有|自动)?(?:工具|命令|检查|校验|测试|扫描|审查)?(?:代码|规范|质量门|任何检查|自动检查)?)\s*$/u;
  const english = /^(?:please\s+)?(?:do not|don't|don’t|skip|without)\s+(?:(?:call|invoke|use)(?:\s+(?:any|all|the))*\s+(?:tools?|commands?)|(?:execute|run|check|validate|verify|inspect|review|audit|scan)(?:\s+(?:any|all|automatic|the))*(?:\s+(?:tools?|commands?|checks?|tests?|code))?)\s*$/iu;
  const scan = /^(?:(?:请你?|本次|这次|本轮|暂时|暂|先|也|并且|且|同时|还)\s*)*(?:不允许|严禁|不要|不用|无需|禁止|不得|不可|不能|切勿|别|不再|不需要|不必|跳过|不)(?:再|先|直接|自动|手动)?(?:进行|调用|执行|运行|使用|跑|做)?(?:任何|所有)?(?:自动|全量|本地|代码|项目|规则)?(?:检查|校验|扫描|验证|测试)(?:项目|工程|代码|命令|脚本|工具|程序|任务)?$/u;
  const command = /^(?:please\s+)?(?:do not|don't|don’t|skip|without)\s+(?:(?:execute|run|use|invoke)\s+)?(?:(?:any|all|the|automatic|code)\s+)*(?:scans?|checks?|validation|tests?)(?:\s+(?:tools?|scripts?|commands?))?$/iu;
  return chinese.test(text) || english.test(text) || scan.test(text.replace(/\s+/gu, "")) || command.test(text);
}

function actionEvidence(activeText, excluded) {
  const clauses = clausesFor(activeText);
  const modes = clauses.map(({raw,visible}) => clauseMode(raw,visible));
  // “看看” by itself is insufficient. Require a fault or a concrete
  // verification question, outside quotations and historical clauses.
  const current = clauses.map(part => part.visible).join("，");
  if (modes.includes("context") && modes.every(mode => mode === "unspecified" || mode === "context")
    && /留白|空白|滚动条|溢出|看不清|看不见|错位|变窄|变宽|变高|异常|消失|白屏|卡死|闪烁|不显示|被遮挡|丢失|报错/u.test(current)) modes.push("inspect");
  if (modes.every(mode => mode === "unspecified") && /帮我看看|帮忙看看|请看看|确认一下有没有/u.test(current)
    && /留白|空白|滚动条|溢出|服务崩溃|版本不一致|样式问题|数据库报错|加载失败|高度污染/u.test(current)) modes.push("inspect");
  const mode = ['apply','inspect','plan','explain'].find(value => modes.includes(value)) || 'unspecified';
  const genericStop = excluded.some((item) => item.kind === "prohibited" && stopsChecks(item.text));
  return {
    mode, checksAllowed: !genericStop && ["inspect", "apply"].includes(mode), businessWritesAuthorized: false,
      authorization: "intent-is-not-business-write-authorization",
  };
}

// Keep normalization local to the current request. A batch of trigger words
// shares a single analysis without retaining the previous prompt.
function phraseMatcher(text) {
  const haystack = normalized(analyzeTask(text).activeText);
  return phrase => containsPhrase(haystack, phrase);
}

function phraseMatches(text, phrase) {
  return phraseMatcher(text)(phrase);
}

function containsPhrase(haystack, phrase) {
  const needle = normalized(phrase);
  if (!needle) return false;
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    const before = haystack.slice(Math.max(0, at - 32), at);
    const boundary = !/^[a-z0-9_.+-]+$/iu.test(needle)
      || !/[a-z0-9_-]/iu.test((haystack[at - 1] || "") + (haystack[at + needle.length] || ""));
    const negated = /(?:不允许|严禁|不要|不用|无需|禁止|别|不做|不|do not|don't|without)\s*(?:生成|创建|做|画|绘制|进行|设计|美化|修正|切换|适配|编写|写|用|使用|执行|运行)?\s*$/iu.test(before);
    if (boundary && !negated) return true;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return false;
}

module.exports = { analyzeTask, phraseMatches, phraseMatcher, inspectsExisting };
