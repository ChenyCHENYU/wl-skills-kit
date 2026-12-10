"use strict";

const runFlowLocal = (...args) => require("../../lib/flow-template/tools").runFlowLocal(...args);
const { LOCAL_OPERATIONS, QUERY_OPERATIONS, CHANGE_OPERATIONS, PLAN_OPERATION, PAGE_LIMITS, QUERY_MODES, PROBE_MODES } = require("../../lib/flow-template/operations");
const handleFlowTemplate = (...args) => require("./flow-template-service").handleFlowTemplate(...args);

const text = (description) => ({ type: "string", description });
const object = (description) => ({ type: "object", description });
const flag = (description) => ({ type: "boolean", description });
const amount = (description, maximum) => ({ type: "integer", minimum: 1, maximum, description });
const choice = (values, description) => ({ type: "string", enum: values, description });
const list = (items, description) => ({ type: "array", items, description });

const payloadFields = {
  payload: object("平台审批流模板 JSON"), payloadPath: text("项目内模板 JSON 文件路径，与 payload 二选一"),
  autoFillHuaxin: flag("明确允许为兼容的历史模板补齐空能力节"),
};
const targetFields = {
  sn: text("审批流模板编码"), tempId: text("精确模板 ID，与编码二选一"),
  version: amount("精确模板版本；同编码多版本时须明确", Number.MAX_SAFE_INTEGER),
};
const planHash = text("本次预览实际返回的 64 位 planHash");
const connectionFields = {
  environment: text("与项目连接一致的目标环境"), profile: text("与项目连接一致的平台版本配置"),
};

function flowToolName(operation) {
  if (LOCAL_OPERATIONS.includes(operation)) return `wls_flow_${operation}`;
  if (QUERY_OPERATIONS.includes(operation)) return "wls_flow_query";
  if (operation === PLAN_OPERATION) return "wls_flow_plan";
  return CHANGE_OPERATIONS.includes(operation) ? "wls_flow_change" : undefined;
}

function flowDescriptor(name, description, properties, required, invoke, operation) {
  return {
    name: `wls_flow_${name}`,
    description,
    inputSchema: { type: "object", properties, required },
    needsBackendConfig: false,
    async handle(args, context) {
      const root = context?.root || process.env.WL_PROJECT_ROOT || process.cwd();
      const result = await invoke(operation ? { ...args, operation } : args, { root });
      if (result.structuredContent) return result;
      return { text: JSON.stringify(result), structuredContent: result, ...(result.ok === false ? { isError: true } : {}) };
    },
  };
}

function flowToolDescriptors() {
  return [
    flowDescriptor("generate", "按项目审批流规格生成模板 JSON。仅返回候选模板，不写项目或平台。", {
      spec: object("审批流规格 JSON"), specPath: text("项目内审批流规格路径，与 spec 二选一"),
    }, [], runFlowLocal, "generate"),
    flowDescriptor("validate", "离线校验平台审批流模板的图、身份、外键和平台能力配置，返回具体问题。", {
      ...payloadFields, includePayload: flag("同时返回完成归一化的模板供审阅"),
    }, [], runFlowLocal, "validate"),
    flowDescriptor("diff", "离线对比当前审批流模板与期望模板，显示会影响审批行为的具体变化。", {
      current: object("当前模板 JSON"), currentPath: text("项目内当前模板 JSON 路径"),
      desired: object("期望模板 JSON"), desiredPath: text("项目内期望模板 JSON 路径"),
    }, [], runFlowLocal, "diff"),
    flowDescriptor("query", "只读查询本应用审批流模板、参数、画布或 RPC 注册。探测仅发开放白名单的 GET。", {
      operation: choice(QUERY_OPERATIONS, "模板查询、端点探测或 RPC 查询"),
      mode: choice(QUERY_MODES, "平台模板查询视图"),
      ...connectionFields,
      ...targetFields,
      queryType: { type: "integer", enum: [1, 2], description: "普通详情或平台组包详情" },
      probes: list(choice(PROBE_MODES, "探测类型"), "固定的只读探测项"),
      keyword: text("RPC 编码或名称过滤"), page: amount("查询页码", PAGE_LIMITS.maxPage), size: amount("查询每页条数", PAGE_LIMITS.maxSize),
    }, ["operation"], handleFlowTemplate),
    flowDescriptor("change", "预览并按明确确认执行审批流模板变更。先展示环境、应用、目标和计划哈希，只有回查匹配才算已核验。", {
      operation: choice(CHANGE_OPERATIONS, "导入、更新参数、启停、删除、保存画布或登记 RPC"),
      ...connectionFields,
      ...targetFields,
      ...payloadFields,
      confirmApply: flag("用户已明确确认本计划才传 true"), planHash,
      action: choice(["enable", "disable"], "启用或停用模板"),
      params: list(object("参数项"), "全量参数 JSON 数组"), paramsPath: text("项目内参数 JSON 路径"),
      confirmFullReplace: flag("明确接受用给出的全量参数替换现有参数"),
      patch: choice(["edge_labels", "drop_recall_listens"], "画布标签或撤回作废监听补丁"),
      labels: object("以连线 ID 为键、目标标签为值的对象"), rpcPath: text("项目审核过的撤回作废回调"),
      taskIds: list(text("精确审批节点 ID"), "选定的审批节点"),
      code: text("RPC 注册编码"), name: text("RPC 注册名称"), path: text("项目审核过的 RPC 路由"),
      description: text("RPC 备注"),
    }, ["operation"], handleFlowTemplate),
    flowDescriptor("plan", "查看审批流变更计划状态，或取消尚未执行的本地计划。", {
      action: choice(["list", "status", "cancel"], "列出、查询单项或取消计划"), planHash, ...connectionFields,
    }, ["action"], handleFlowTemplate, PLAN_OPERATION),
  ];
}

module.exports = { flowToolDescriptors, flowToolName };
