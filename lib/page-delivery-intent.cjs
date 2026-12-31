"use strict";

const robot = require("../profiles/robot-admin/delivery-intent.cjs");
const preparation = /^(?:解析|解构|扫描|识别|梳理|阅读|提取|整理)/u;
const specification = /详设|详细设计|需求设计说明书|需求说明书|需求文档|说明书/u;
const visualInput = /原型|截图|axure/iu;
const page = /页面|管理页|列表页|列表|表单|界面|首页|详情页|看板|工作台/u;
const codeOutput = /(?:代码|源码|页面实现|vue\s*(?:代码|源码|页面|组件)|(?:index\.vue|data\.ts))/iu;
const prefix = /^(?:(?:请你?|麻烦你?|帮我|帮忙|给我|我希望|我想要?|本次|这次|现在|先|再|重新|只|仅|需要)\s*)+/u;
const mutation = /生成|创建|新建|新增|实现|开发|编写|输出|搭建|写/u;
const codeRequest = new RegExp(`^(?:(?:根据|基于|参照|按|用|使用|采用|沿用|复用|为|给|据)[^，。；;\\n]{1,40}?)?(?:${mutation.source}|做(?:一[个份套版]|个))`, "u");
const structuredOutput = /(?:页面|界面|列表页|字段|交互|模块)(?:结构|清单|规格|盘点|列表|索引|映射表|说明|报告)|(?:page-spec|页面规格)\s*json/iu;
const list = /列表|表格|分页查询|查询分页/u;
const platformVerb = /(?:批量)?(?:同步|配置|更新|注册|挂载|登记|发布|查询|查看|获取|列出|查一下|查下|删除|写入|创建|新建|新增|建(?:一个|个)?|添加|增加|修改|分配|授权|授予)/u;
const platformOperation = new RegExp(
  String.raw`${platformVerb.source}[^，。；;\n]{0,16}(?:菜单|字典|权限|审批流|环境配置|路由\s*(?:注册|挂载)?|角色)(?!页面|列表页|界面|管理页|表格)`
  + String.raw`|生成(?:一个|一份)?(?:审批流程?|流程模板|菜单|字典)(?!管理|页面|列表|组件)|(?:菜单|字典|权限|审批流|环境配置|路由)[^，。；;\n]{0,12}(?:同步|注册|挂载|写入|发布)|(?:menu|permission|workflow|dictionary)\s+(?:sync|update|deploy|upload)`, "iu");
const parallel = new RegExp(
  String.raw`(?:同时|另外|顺便|然后|接着|并且|并|再|以及|和|完成后|(?<=列表|表格|页面|页|代码|界面)后)`
  + String.raw`(?=\s*(?:(?:请你?|需要|重新|帮我|帮忙|再)\s*)*(?:${platformVerb.source}|生成|实现|开发|输出|提取|解析|检查|校验|编写|写|对齐|定义|确认|完成|为))`, "u");

function requestedInspection(clause, robotAdmin) {
  if (robotAdmin && robot.robotAudit.test(clause)) return true;
  if (/^(?:检查|校验|核对|评审|审查)(?:已)?(?:用|使用|基于)[^，。；]{1,28}生成的/u.test(clause) && page.test(clause)) return true;
  if (/^(?:审核|审计|审查|评审|走查)[^，。；;\n]{0,24}(?:页面|列表页|管理页|查询页)(?:的?(?:代码|源码))?$/u.test(clause)) return true;
  if (/^(?:检查|排查|核对|验证)[^，。；;\n]{0,24}(?:页面|列表页|表格|组件)[^，。；;\n]{0,24}(?:不同步|未同步|不更新|未更新)(?:的问题|问题|原因)?$/u.test(clause)) return true;
  if (/^(?:检查|审核|审计|校验|验证)(?:已有|现有|既有)[^，。；]{0,24}(?:列表页|管理页|台账|AGGrid)/iu.test(clause)) return true;
  return /^(?:(?:检查|校验|验证|核对|审查|评审|审计)(?:(?:已经|已|刚刚|刚)\s*)?生成(?:的|过)|验收(?:已|刚|刚刚)?生成(?:的)?)/u.test(clause)
      && (page.test(clause) || codeOutput.test(clause));
}

// A noun such as 列表页 or AGGrid is a useful generation hint only when the
// request isn't a review. Preserve more specific API, column and fix skills.
function pageInspectionFallback({ action, selectedSkills, taskEvidence }) {
  if (selectedSkills.some(id => id !== "page-codegen")) return null;
  const text = taskEvidence.activeText.replace(prefix, "");
  const checking = action.mode === "inspect" || (action.mode === "unspecified" && /^(?:核查|复核)/u.test(text));
  if (!checking || !/^(?:检查|校验|核对|核查|复核|验证|审查|审计|评审|走查|排查|查看|扫描)/u.test(text)) return null;
  const subject = /列表页|管理页|查询页|台账|Vue\s*页面|(?:页面|界面)[^，。；]{0,16}(?:表格|布局|按钮|样式|滚动)|\bAG[ -]?Grid\b|BaseTable/iu;
  return subject.test(text) ? { stage: "inspect-code" } : null;
}

function pageRequest(clause, robotAdmin) {
  if (requestedInspection(clause, robotAdmin)) return "inspect-code";
  if (preparation.test(clause)) return requestsInputExtraction(clause) ? "parse-input" : null;
  if (requestsPrototypeArtifact(clause)) return "render-prototype";
  if (colloquialList(clause)) return "produce-code";
  if (requestsPageSource(clause)) return "produce-code";
  return null;
}

function colloquialList(clause) {
  return /^(?:做(?:一[个份套版]|个)?|搭一个|造一个|建一个|建个)/u.test(clause) && list.test(clause)
    && !structuredOutput.test(clause) && !/(?:方案|步骤|思路|规划)(?:即可|就行)?$/u.test(clause);
}

function requestsInputExtraction(clause) {
  if (/(?:模块职责|业务规则|业务知识|模块文档|实体字典)/u.test(clause) && !structuredOutput.test(clause)) return false;
  return specification.test(clause) || visualInput.test(clause);
}

function requestsPrototypeArtifact(clause) {
  return /^(?:(?:根据|基于|参照|按|用|使用|采用|沿用|复用|将|把|为|给)[^，。；;\n]{1,38}?)?(?:生成|输出|制作|设计|绘制|画(?:出)?|出|做(?:一[个份套版])?)[^，。；;\n]{0,20}(?:低保真(?:草图)?|设计稿|页面稿|线框图|界面草图|交互原型|页面原型|原型(?:页面|界面|图|预览)?)(?!内|中|上|的(?:字段|结构|组件))/u.test(clause)
    && !/转(?:成|为)|按原型生成[^，。；;\n]+(?:页面|界面)/u.test(clause);
}

function requestedCodeOutput(clause) {
  clause = clause.replace(/^(?:mach[ -]?table|C_Table|BaseTable)\s*(?=生成|创建|新建|开发|做)/iu, "");
  const conversion = /^(?:将|把)[^，。；;\n]{1,36}?(?:转(?:换)?(?:成|为)|改成|实现成)/u.exec(clause);
  const sourceConversion = conversion && (visualInput.test(conversion[0]) || specification.test(conversion[0]));
  const verb = (sourceConversion ? conversion : codeRequest.exec(clause))?.[0];
  return verb ? clause.slice(verb.length) : "";
}

function requestsPageSource(clause) {
  const output = requestedCodeOutput(clause);
  const hasCodeOutput = codeOutput.test(output);
  if (!hasCodeOutput && (structuredOutput.test(output) || /(?:方案|步骤|思路|规划)(?:即可|就行)?$/u.test(output))) return false;
  const vueTable = /^用\s*vue/iu.test(clause) && /表(?:格)?$/u.test(output);
  return page.test(output) || vueTable || hasCodeOutput && (visualInput.test(clause) || specification.test(clause));
}

function prepareSpecification(clauses, stages, targets) {
  const index = stages.findIndex(stage => stage?.startsWith("parse-"));
  if (index < 0 || clauses.some(clause => platformOperation.test(clause))) return null;
  // 整理业务说明、绘制流程图本身不要求从文档中提取页面。
  if (/^(?:整理|梳理)/u.test(clauses[index]) && clauses.some(clause => /流程图/u.test(clause))
    && !clauses.some(clause => structuredOutput.test(clause) || visualInput.test(clause))) return null;
  const isStandard = /标准详设|标准(?:需求)?(?:设计)?说明书|wl-skills-design|\bipo\b|^(?:解析|解构|阅读)(?:这份|该)?说明书/iu.test(clauses[index])
    || targets.some(target => /(?:^|\/)\.wl-skills\/docs\/spec\//iu.test(String(target).replace(/\\/g, "/")));
  return { stage: "parse-specification", skill: isStandard ? "spec-doc-parse" : "prototype-scan" };
}

function pageDeliveryIntent(active, targets = [], robotAdmin = false) {
  const clauses = active.split(/，|；|、/u).flatMap(clause => clause.split(parallel))
    .flatMap(clause => robotAdmin ? clause.split(robot.robotParallel) : [clause])
    .map(clause => clause.trim().replace(prefix, ""))
    .map(clause => robotAdmin ? robot.robotClause(clause) : clause).filter(Boolean);
  const stages = clauses.map(clause => pageRequest(clause, robotAdmin));
  const isRender = stages.includes("render-prototype");
  const isProduction = stages.includes("produce-code");
  if (isRender) return { stage: "render-prototype", compound: isProduction };
  if (isProduction) return producePage(clauses, stages, active, robotAdmin);
  if (stages.includes("inspect-code") && clauses.every((clause, index) => stages[index] === "inspect-code" || !mutation.test(clause))) return { stage: "inspect-code" };
  return prepareSpecification(clauses, stages, targets);
}

function producePage(clauses, stages, active, robotAdmin) {
  const platform = clauses.filter((clause, index) => stages[index] !== "produce-code" && platformOperation.test(clause));
  const platformStage = platform.some(clause => /菜单|字典|权限|审批流|环境配置|角色|menu|permission|workflow|dictionary/iu.test(clause));
  const apiDesign = clauses.some(clause => /^(?:生成|编写|定义|补齐|新建|设计)[^，。；;\n]{0,12}(?:api\s*(?:契约|接口)|接口契约|接口定义)/iu.test(clause));
  const multiplePages = robotAdmin && stages.filter(stage => stage === "produce-code").length > 1;
  const feature = robotAdmin ? robot.inspect(clauses, stages) : {};
  return { stage: "produce-code", compound: apiDesign || platformStage || multiplePages || stages.includes("parse-input") || stages.includes("inspect-code"),
    platform: platform.length > 0, apiDesign,
    ...feature,
    readOnlyList: clauses.some(clause => list.test(clause)),
    fromSource: visualInput.test(active) || specification.test(active),
  };
}

// Retain current prohibitions even when excluded from positive skill matching.
function generationRequest({ activeText, excluded = [] }) {
  const prohibitions = excluded.filter(item => item.kind === "prohibited").map(item => item.text);
  return [...activeText.split("，").filter(text => !/^(?:上一版|旧版|原来|之前的版本)/u.test(text)), ...prohibitions].join("，");
}

function previewOnly(text) {
  if (/(?:^|，)(?:请|麻烦)?(?:仅|只|先)(?:给我|给出?|列出?|提供|输出)(?:一个|一份)?(?:前端|页面|代码)?(?:实现|生成|开发|修改|重构)?(?:计划|方案|步骤)(?:即可|就好)?(?:，|$)/u.test(text)) return true;
  const plan = /(?:仅|只|先)(?:需要|想|做|给我|看|出|生成|给出|提供|输出|说明|介绍)?(?:一下|一个|一份)?(?:预览|方案|步骤|思路|计划|草稿|分析|讨论)|(?:确认|批准|同意)(?:后|之后)再(?:生成|写入|修改)/u;
  const noFiles = /(?:不要|不允许|不需要|不用|禁止|不能|别|暂不|不)(?:直接|实际|自动)?(?:落盘|写入|写|改动?|修改|动|生成|创建)\s*(?:任何|项目|现有|本地|页面|源|业务)*(?:文件|代码|源码|页面|磁盘|工程|项目|$|[，。；])/u;
  return plan.test(text) || noFiles.test(text) || /\b(?:preview only|dry[ -]run|do not write)\b/iu.test(text);
}

module.exports = { pageDeliveryIntent, pageInspectionFallback, generationRequest, previewOnly };
