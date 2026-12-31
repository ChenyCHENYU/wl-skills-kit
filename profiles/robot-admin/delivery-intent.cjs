"use strict";

const unsupportedRobotShape = /主从|主子表|左树右表|树形(?:表格|列表)|行内编辑|可编辑|编辑(?:页面|表单|功能|操作)|看板|工位(?:页|操作站)|工作台|表单|无分页/u;
const robotOperations = /(?:导入|导出|删除|编辑|提交|新增)(?:按钮|操作|功能|入口|动作|流程|弹窗)|(?:支持|允许|提供|包含|带(?:有)?|有|加(?:上)?|保留|需要|实现|开发)(?:批量|一键|单条|行内|新增)?(?:导入|导出|删除|编辑|提交|新增)(?:Excel|Csv|文件|数据)?(?:$|[、，。；\s])|^\s*(?:实现|开发|新增|添加|提供|生成)?(?:批量|一键|单条|行内)?(?:导出|导入|删除|编辑|提交)(?![^，。；]{0,18}(?:列表|表格|查询))|导入导出/iu;
const robotUnsupportedWork = /^(?:执行|发送|发布|写入|更新|修改|配置|同步|授权|实现|开发|新增|创建|生成|编写)(?!分页|搜索|筛选|查询|加载|空状态|错误提示|重试)/u;
const excludedRobotFeature = /(?:不要|无需|不用|不需要|不(?:带|含|允许|支持|提供|包含|实现)|禁止|(?:先|暂时|暂)不)(?=\s*(?:带|加|任何|批量|一键|独立)?\s*(?:新增|编辑|删除|提交|导入|导出|主从|详情|表单|创建|同步|注册))/u;
const robotAudit = /^(?:检查|校验|验证|核对|审查|评审|审计|走查)(?:\s|既有|当前|现有|本次|一下|这份|这个)*[^，。；]{0,28}(?:页面|列表|表格|组件|前端)/u;
const robotParallel = /(?:同时|另外|顺便|然后|接着|并且|并|再|以及)(?=\s*(?:发送|导出|导入|执行|提交))/u;

function robotClause(clause) {
  return clause.split(excludedRobotFeature)[0].trim();
}

function unsupportedRobotPage(clause) {
  const shape = clause.replace(/(?:查询|搜索|筛选)表单/gu, "");
  return unsupportedRobotShape.test(shape) || robotOperations.test(clause);
}

function inspect(clauses, stages) {
  const row = /(?:查看|显示|展示|只读|行|带有?|附带|支持)详情|详情(?:抽屉|面板|按钮)/u;
  const separate = /详情(?:页|接口|请求|弹窗|路由|编辑|修改|保存)|详情.{0,8}(?:单独|独立|额外|调用|请求).{0,5}接口|(?:请求|跳转|调用|独立|可编辑|单独加载)[^，。；]{0,8}详情/u;
  const actions = new Set(clauses.filter(clause => /^(?:实现|开发|新增|创建|生成)(?:点击)?(?:查看|显示|展示|只读|行)?详情(?:抽屉|面板|按钮)?[。！]?$/u.test(clause)));
  const unsupportedRobot = clauses.some((clause, index) => unsupportedRobotPage(clause) || separate.test(clause)
    || !stages[index] && robotUnsupportedWork.test(clause) && !actions.has(clause));
  return { unsupportedRobot, rowDetail: clauses.some(c => row.test(c) || actions.has(c)) };
}

module.exports = { inspect, robotAudit, robotClause, robotParallel };
