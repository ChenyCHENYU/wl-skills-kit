"use strict";

const preparation = /^(?:解析|解构|扫描|识别|梳理|阅读|提取|整理)/u;
const specification = /详设|详细设计|需求设计说明书|需求说明书|需求文档|说明书/u;
const visualInput = /原型|截图|axure/iu;
const page = /页面|管理页|列表页|列表|表单|界面|首页|详情页|看板|工作台/u;
const codeOutput = /(?:代码|源码|页面实现|vue\s*(?:代码|源码|页面|组件)|(?:index\.vue|data\.ts))/iu;
const prefix = /^(?:(?:请你?|麻烦你?|帮我|给我|本次|这次|先|再|重新|只|仅|需要)\s*)+/u;
const mutation = /生成|创建|新建|新增|实现|开发|编写|输出|搭建|写/u;
const codeRequest = new RegExp(`^(?:(?:根据|基于|参照|按|用|为|给|据)[^，。；;\\n]{1,32}?)?(?:${mutation.source})`, "u");
const structuredOutput = /(?:页面|界面|列表页|字段|交互|模块)(?:结构|清单|规格|盘点|列表|索引|映射表|说明|报告)|(?:page-spec|页面规格)\s*json/iu;
const unsupportedRobotShape = /主从|主子表|左树右表|树形(?:表格|列表)|行内编辑|可编辑|编辑(?:页面|表单|功能|操作)|看板|工位(?:页|操作站)|工作台|详情(?:页|面板|表单)|表单|无分页/u;
const robotOperations = /(?:导入|导出|删除|编辑|提交|新增)(?:按钮|操作|功能|入口|动作|流程|弹窗)|(?:支持|允许|提供|包含|带(?:有)?|有|加(?:上)?|保留|需要|实现|开发)(?:批量|一键|单条|行内|新增)?(?:导入|导出|删除|编辑|提交|新增)(?:Excel|Csv|文件|数据)?(?:$|[、，。；\s])|^\s*(?:实现|开发|新增|添加|提供|生成)?(?:批量|一键|单条|行内)?(?:导出|导入|删除|编辑|提交)(?![^，。；]{0,18}(?:列表|表格|查询))|导入导出/iu;
const robotUnsupportedWork = /^(?:执行|发送|发布|写入|更新|修改|配置|同步|授权|实现|开发|新增|创建|生成|编写)(?!分页|搜索|筛选|查询|加载|空状态|错误提示|重试)/u;
const excludedRobotFeature = /(?:不要|无需|不用|不需要|不(?:带|含|允许|支持|提供|包含|实现)|禁止|(?:先|暂时|暂)不)(?=\s*(?:带|加|任何|批量|一键|独立)?\s*(?:新增|编辑|删除|提交|导入|导出|主从|详情|表单|创建|同步|注册))/u;
const robotAudit = /^(?:检查|校验|验证|核对|审查|评审|审计|走查)(?:\s|既有|当前|现有|本次|一下|这份|这个)*[^，。；]{0,28}(?:页面|列表|表格|组件|前端)/u;
const robotList = /列表|表格|分页查询|查询分页/u;
const platformOperation = /(?:同步|配置|更新|注册|挂载|登记|发布|查询|删除|写入|创建|新建|新增|修改|分配|授权|授予)[^，。；;\n]{0,16}(?:菜单|字典|权限|审批流|环境配置|路由\s*(?:注册|挂载)?|角色分配)(?!页面|列表|界面|管理页|表格)|(?:菜单|字典|权限|审批流|环境配置|路由)[^，。；;\n]{0,12}(?:同步|注册|挂载|写入|发布)|(?:menu|permission|workflow|dictionary)\s+(?:sync|update|deploy|upload)/iu;
const parallel = /(?:同时|另外|顺便|然后|接着|并且|并|再|以及|和)(?=\s*(?:(?:请|需要|重新)\s*)?(?:生成|创建|新建|新增|实现|开发|输出|提取|解析|同步|配置|注册|挂载|登记|更新|发布|查询|删除|写入|修改|分配|授权|授予|检查|校验|编写|写|对齐|定义|确认|完成|为))/u;
const robotParallel = /(?:同时|另外|顺便|然后|接着|并且|并|再|以及)(?=\s*(?:发送|导出|导入|执行|提交))/u;

function requestedInspection(clause, robotAdmin) {
  if (robotAdmin && robotAudit.test(clause)) return true;
  return /^(?:(?:检查|校验|验证|核对|审查|评审|审计)(?:(?:已经|已|刚刚|刚)\s*)?生成(?:的|过)|验收(?:已|刚|刚刚)?生成(?:的)?)/u.test(clause)
      && (page.test(clause) || codeOutput.test(clause));
}

function pageRequest(clause, robotAdmin) {
  if (requestedInspection(clause, robotAdmin)) return "inspect-code";
  if (preparation.test(clause)) return requestsInputExtraction(clause) ? "parse-input" : null;
  if (requestsPrototypeArtifact(clause)) return "render-prototype";
  if (robotAdmin && colloquialRobotList(clause)) return "produce-code";
  if (requestsPageSource(clause)) return "produce-code";
  return null;
}

function colloquialRobotList(clause) {
  return /^(?:做(?:一[个份套版]|个)?|搭一个)/u.test(clause) && robotList.test(clause)
    && !structuredOutput.test(clause) && !/(?:方案|步骤|思路|规划)(?:即可|就行)?$/u.test(clause);
}

function requestsInputExtraction(clause) {
  if (/(?:模块职责|业务规则|业务知识|模块文档|实体字典)/u.test(clause) && !structuredOutput.test(clause)) return false;
  return specification.test(clause) || visualInput.test(clause);
}

function requestsPrototypeArtifact(clause) {
  return /^(?:(?:根据|基于|参照|按|用|将|把|为|给)[^，。；;\n]{1,38}?)?(?:生成|输出|制作|设计|绘制|画(?:出)?|出|做(?:一[个份套版])?)[^，。；;\n]{0,20}(?:低保真(?:草图)?|设计稿|页面稿|线框图|界面草图|交互原型|页面原型|原型(?:页面|界面|图|预览)?)(?!内|中|上|的(?:字段|结构|组件))/u.test(clause)
    && !/转(?:成|为)|按原型生成[^，。；;\n]+(?:页面|界面)/u.test(clause);
}

function requestedCodeOutput(clause) {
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
  const isStandard = /标准详设|标准(?:需求)?(?:设计)?说明书|wl-skills-design|\bipo\b|^(?:解析|解构|阅读)(?:这份|该)?说明书/iu.test(clauses[index])
    || targets.some(target => /(?:^|\/)\.wl-skills\/docs\/spec\//iu.test(String(target).replace(/\\/g, "/")));
  return { stage: "parse-specification", skill: isStandard ? "spec-doc-parse" : "prototype-scan" };
}

function pageDeliveryIntent(active, targets = [], robotAdmin = false) {
  const clauses = active.split(/，|；|、/u).flatMap(clause => clause.split(parallel))
    .flatMap(clause => robotAdmin ? clause.split(robotParallel) : [clause])
    .map(clause => clause.trim().replace(prefix, ""))
    .map(clause => robotAdmin ? robotClause(clause) : clause).filter(Boolean);
  const stages = clauses.map(clause => pageRequest(clause, robotAdmin));
  const isRender = stages.includes("render-prototype");
  const isProduction = stages.includes("produce-code");
  if (isRender) return { stage: "render-prototype", compound: isProduction };
  if (isProduction) return producePage(clauses, stages, active, robotAdmin);
  if (stages.includes("inspect-code") && clauses.every((clause, index) => stages[index] === "inspect-code" || !mutation.test(clause))) return { stage: "inspect-code" };
  return prepareSpecification(clauses, stages, targets);
}

function robotClause(clause) {
  return clause.split(excludedRobotFeature)[0].trim();
}

function unsupportedRobotPage(clause) {
  const shape = clause.replace(/(?:查询|搜索|筛选)表单/gu, "");
  return unsupportedRobotShape.test(shape) || robotOperations.test(clause);
}

function producePage(clauses, stages, active, robotAdmin) {
  const platform = clauses.filter((clause, index) => stages[index] !== "produce-code" && platformOperation.test(clause));
  const platformStage = platform.some(clause => /菜单|字典|权限|审批流|环境配置|角色分配|menu|permission|workflow|dictionary/iu.test(clause));
  const apiDesign = clauses.some(clause => /^(?:生成|编写|定义|补齐|新建|设计)[^，。；;\n]{0,12}(?:api\s*(?:契约|接口)|接口契约|接口定义)/iu.test(clause));
  const multiplePages = robotAdmin && stages.filter(stage => stage === "produce-code").length > 1;
  return { stage: "produce-code", compound: apiDesign || platformStage || multiplePages || stages.includes("parse-input") || stages.includes("inspect-code"),
    platform: platform.length > 0, apiDesign,
    unsupportedRobot: robotAdmin && clauses.some((clause, index) => unsupportedRobotPage(clause)
      || !stages[index] && robotUnsupportedWork.test(clause)),
    readOnlyList: clauses.some(clause => robotList.test(clause)),
    fromSource: visualInput.test(active) || specification.test(active),
  };
}

module.exports = { pageDeliveryIntent };
