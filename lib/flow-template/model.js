const { createHash } = require("node:crypto");

// jh4j-cloud-flow 3.1.0-huaxin import and export projection.
const CAPABILITIES = [
  ["flowTemplateHierarchyConfig", "hierarchyConfig"],
  ["flowTemplateApprovalPosition", "orderedPositions"],
  ["flowTemplateRoleFieldPermission", "roleFieldPermissions"],
  ["flowTemplateBatchScope", "batchScope"],
];
const ARRAY_SECTIONS = [
  "flowTemplateCc", "flowTemplateChart", "flowTemplateSeq", "flowTemplateSeqCondition",
  "flowTemplateUserTask", "flowTemplateUserTaskAuth", "flowTemplateUserTaskListen",
  "flowTemplateUserTaskPersons", "flowParam", "flowRpc", ...CAPABILITIES.map(([key]) => key),
];
const APPROVERS = { users: "列表", rpc: "RPC", api: "接口", group: "审批组", position: "岗位" };
const TASK_TYPES = ["", "开始节点", "一般节点", "结束节点", "并行网关"];
const LISTEN_TYPES = ["", "活动创建后", "活动审批后", "活动驳回后", "活动撤回后", "挑选审批人", "流程终止"];
const OPERATORS = new Set([
  "MORE_THAN", "LESS_THAN", "EQUALS", "MORE_THAN_OR_EQUALS", "LESS_THAN_OR_EQUALS",
  "NOT_NULL", "NULL", "NOT_EQUALS", "CONTAINS", "NOT_CONTAINS", "WITHIN",
]);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const useful = (value) => typeof value === "string" && value.trim().length > 0;
const identifier = (value) => useful(value) && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const enumeration = (key, value) => ({ logicType: "enums", value, key });

function enumKey(value) {
  const key = object(value) ? value.key ?? value.value : value;
  return (typeof key === "string" && /^\d+$/.test(key)) || Number.isInteger(key) ? Number(key) : null;
}

function callbackPath(value) {
  return useful(value) && /^(GET|POST);\/(?!\/)[A-Za-z0-9/_.-]+$/.test(value) &&
    !/\/\.{1,2}(?:\/|$)/.test(value);
}

function parseChart(payload) {
  const row = Array.isArray(payload?.flowTemplateChart) ? payload.flowTemplateChart[0] : null;
  const chart = typeof row?.chartJson === "string" ? JSON.parse(row.chartJson) : row?.chartJson;
  if (!object(chart) || !Array.isArray(chart.cells)) throw Error("画布 chartJson 必须包含 cells 数组");
  return chart;
}

function indexRows(rows, label, errors, tempId, allowNullTempId = false) {
  const index = new Map();
  for (const [position, row] of rows.entries()) {
    if (!object(row) || !identifier(row.id)) {
      errors.push(`${label}[${position}] 缺少有效字符串 id`);
      continue;
    }
    if (index.has(row.id)) errors.push(`${label} id 重复：${row.id}`);
    else index.set(row.id, row);
    if (tempId !== undefined && tempId !== row.tempId && !(allowNullTempId && row.tempId == null)) errors.push(`${label} ${row.id} 的 tempId 不属于当前模板`);
  }
  return index;
}

function relationGroups(rows, ownerKey, owners, label, errors, onePerOwner = false) {
  const groups = new Map();
  for (const row of rows.filter(object)) {
    const key = row[ownerKey];
    if (!owners.has(key)) {
      errors.push(`${label} ${row.id ?? "?"} 的 ${ownerKey} 无对应关系行`);
      continue;
    }
    const list = groups.get(key) || [];
    if (onePerOwner && list.length) errors.push(`${label} ${ownerKey}=${key} 只能有一行`);
    list.push(row);
    groups.set(key, list);
  }
  return groups;
}

function reachable(adjacency, root) {
  const visited = new Set([root]);
  const pending = [root];
  while (pending.length) {
    for (const id of adjacency.get(pending.pop()) || []) {
      if (visited.has(id)) continue;
      visited.add(id);
      pending.push(id);
    }
  }
  return visited;
}

function inspectGraph(tasks, seqs, conditions, errors) {
  const outgoing = new Map([...tasks.keys()].map((id) => [id, []]));
  const incoming = new Map([...tasks.keys()].map((id) => [id, []]));
  const {start, end} = indexTaskTypes(tasks, errors);
  for (const row of seqs.values()) {
    if (!tasks.has(row.sourceId) || !tasks.has(row.targetId) || row.sourceId === row.targetId) {
      errors.push(`连线 ${row.id} 的起止节点无效`);
    } else {
      outgoing.get(row.sourceId).push(row);
      incoming.get(row.targetId).push(row.sourceId);
    }
  }
  for (const [id, edges] of outgoing) inspectBranch(id, edges, tasks.get(id), conditions, errors);
  inspectPaths(start, end, outgoing, incoming, errors);
}

function indexTaskTypes(tasks, errors) {
  const start = [], end = [], approvals = [];
  for (const row of tasks.values()) {
    const type = enumKey(row.taskType);
    if (!TASK_TYPES[type]) errors.push(`未知节点类型：${row.id}`);
    if (row.rejectTaskId != null && !tasks.has(row.rejectTaskId)) errors.push(`节点 ${row.id} 的驳回目标不存在`);
    [null, start, approvals, end][type]?.push(row.id);
  }
  if (!approvals.length) errors.push("流程缺少审批节点");
  return {start, end};
}

function inspectBranch(id, edges, task, conditions, errors) {
  const fallback = edges.filter((row) => row.defaultSeq === true);
  if (fallback.length > 1) errors.push(`节点 ${id} 存在多条默认连线`);
  const unspecified = edges.some((row) => row.defaultSeq !== true && !conditions.has(row.id));
  if (edges.length > 1 && enumKey(task.taskType) !== 4 && (fallback.length !== 1 || unspecified)) {
    errors.push(`条件分支 ${id} 须明确默认连线和各分支条件`);
  }
  if (fallback.some((row) => conditions.has(row.id))) errors.push(`节点 ${id} 的默认连线不得带条件行`);
}

function inspectPaths(start, end, outgoing, incoming, errors) {
  if (start.length !== 1 || end.length !== 1) {
    errors.push("流程要求一个开始节点和一个结束节点");
    return;
  }
  if (incoming.get(start[0]).length || outgoing.get(end[0]).length) errors.push("开始节点不可有入边，结束节点不可有出边");
  const forward = new Map([...outgoing].map(([id, rows]) => [id, rows.map((row) => row.targetId)]));
  const fromStart = reachable(forward, start[0]);
  const toEnd = reachable(incoming, end[0]);
  for (const id of outgoing.keys()) {
    if (!fromStart.has(id) || !toEnd.has(id)) errors.push(`节点 ${id} 不在从开始到结束的路径上`);
  }
}

function configsOf(cell) {
  return [cell?.newConfig, cell?.data?.newConfig].filter(object);
}

const listenerKey = (row) => JSON.stringify([enumKey(row.type), enumKey(row.invokeType), row.rpcId]);
const conditionKey = (row) => JSON.stringify([row.paramCode, row.operatorCode, row.targetValue, row.groupNo ?? 1, row.orderNo ?? 0]);
const keysOf = (rows, key) => rows.map(key).sort().join("\n");

const edgeLabel = (seq) => seq.strName ?? "";

function sameEdgeConfig(config, seq, relation, repairLabels) {
  const row = config.seq;
  if (!object(row) || row.id !== seq.id || row.sourceId !== seq.sourceId || row.targetId !== seq.targetId) return false;
  const labelMatches = repairLabels || edgeLabel(row) === edgeLabel(seq);
  const conditions = Array.isArray(config.conditions) ? config.conditions : [];
  const regular = conditions.filter((condition) => object(condition) && enumKey(condition.conditionType) !== 3);
  return labelMatches && Boolean(row.defaultSeq) === Boolean(seq.defaultSeq) && keysOf(regular, conditionKey) === keysOf(relation, conditionKey);
}

function checkEdge(cell, seq, conditions, repairLabels) {
  const configs = configsOf(cell);
  const {sourceId, targetId} = seq;
  if (!cell || cell.shape !== "edge" || cell.source?.cell !== sourceId || cell.target?.cell !== targetId) return false;
  return configs.length > 0 && configs.every((config) => sameEdgeConfig(config, seq, conditions, repairLabels));
}

function checkNode(cells, task, persons, listens, errors) {
  const {id} = task;
  const configs = configsOf(cells.get(id));
  if (!configs.length || configs.some((config) => config.userTask?.id !== id ||
    enumKey(config.userTask.taskType) !== enumKey(task.taskType))) {
    errors.push(`画布节点 ${id} 缺失或节点类型与关系行不一致`);
    return;
  }
  for (const config of configs) checkNodeApprovals(id, config, persons, listens, errors);
}

function checkNodeApprovals(id, config, persons, listens, errors) {
  const chartPerson = config.persons ?? {};
  if (persons && (enumKey(chartPerson.approverType) !== enumKey(persons.approverType) || chartPerson.approvers !== persons.approvers)) {
    errors.push(`画布节点 ${id} 审批人与关系行不一致`);
  }
  const chartListens = Array.isArray(config.listens) ? config.listens.map((row) => row?.listen).filter(object) : [];
  const selector = chartPerson.rpcApprovers?.listen;
  if (selector?.rpcId) chartListens.push(selector);
  if (keysOf(chartListens, listenerKey) !== keysOf(listens, listenerKey)) errors.push(`画布节点 ${id} 监听与关系行不一致`);
}

function checkChart({payload, tasks, seqs, groups, repairLabels}, errors) {
  let chart;
  try { chart = parseChart(payload); }
  catch { errors.push("画布 chartJson 无法解析或 cells 无效"); return 0; }
  const cells = indexRows(chart.cells, "画布", errors);
  for (const [id, seq] of seqs) {
    if (!checkEdge(cells.get(id), seq, groups.conditions.get(id) ?? [], repairLabels)) errors.push(`画布连线 ${id} 与关系行不一致`);
  }
  for (const [id, task] of tasks) checkNode(cells, task, groups.persons.get(id)?.[0], groups.listens.get(id) ?? [], errors);
  const known = new Set([...seqs.keys(), ...tasks.keys()]);
  for (const id of cells.keys()) {
    if (!known.has(id)) errors.push(`画布元素 ${id} 没有对应的节点或连线关系行`);
  }
  return cells.size;
}

function inspectListeners(listens, errors) {
  const listenerKeys = new Set();
  for (const row of listens.values()) {
    const type = enumKey(row.type), invokeType = enumKey(row.invokeType);
    const callback = invokeType === 1 ? identifier(row.rpcId) : invokeType === 2 && callbackPath(row.rpcId);
    if (!LISTEN_TYPES[type] || !callback) errors.push(`监听 ${row.id} 的类型或回调格式无效`);
    const key = JSON.stringify([row.taskId, listenerKey(row)]);
    if (listenerKeys.has(key)) errors.push(`节点 ${row.taskId} 的监听重复`);
    listenerKeys.add(key);
  }
}

function inspectSelector(id, mode, select, params, errors) {
  const invokeType = mode === 2 ? 1 : 2;
  if (select.length !== 1 || enumKey(select[0].invokeType) !== invokeType) {
    errors.push(`审批节点 ${id} 的动态审批人须绑定唯一且类型匹配的挑选监听`);
  } else if (mode === 5 && !params.some((row) => row?.listenId === select[0].id && row.code === "id" && useful(row.value))) {
    errors.push(`审批节点 ${id} 的岗位审批人需指定岗位或部门 id`);
  }
}

function inspectApproval(id, groups, params, errors) {
  const person = groups.persons.get(id)?.[0];
  const mode = enumKey(person?.approverType);
  if (![1, 2, 3, 4, 5].includes(mode) || ([1, 4].includes(mode) && !useful(person?.approvers))) {
    errors.push(`审批节点 ${id} 缺少有效审批人配置`);
  }
  const select = (groups.listens.get(id) ?? []).filter((row) => enumKey(row.type) === 5);
  if ([2, 3, 5].includes(mode)) inspectSelector(id, mode, select, params, errors);
  else if (select.length) errors.push(`审批节点 ${id} 的挑选监听只能用于动态审批人`);
}

function inspectTemplateCallbacks(head, approvals, purpose, errors, warnings) {
  if (approvals > 1 && !callbackPath(head.defaultRefuseInterfaceId)) {
    (purpose === "export" ? warnings : errors).push("多审批节点必须指定有效的驳回兜底接口");
  }
  for (const key of ["defaultRefuseInterfaceId", "dropRpcId", "recallRpcId"]) {
    if (useful(head[key]) && !callbackPath(head[key])) {
      (purpose === "export" ? warnings : errors).push(`${key} 须为 GET;/path 或 POST;/path`);
    }
  }
}

function inspectApprovals({tasks, listens, groups, params, head, purpose}, errors, warnings) {
  inspectListeners(listens, errors);
  const approvals = [...tasks.values()].filter((row) => enumKey(row.taskType) === 2);
  for (const {id} of approvals) inspectApproval(id, groups, params, errors);
  inspectTemplateCallbacks(head, approvals.length, purpose, errors, warnings);
  if (![4, 6].every((type) => [...listens.values()].some((row) => enumKey(row.type) === type))) warnings.push("节点级撤回或作废监听未齐全，业务联动仍需确认");
}

function readHeader(payload, purpose, errors) {
  const head = object(payload.flowTemplate) ? payload.flowTemplate : {};
  if (!identifier(head.id) || !identifier(head.strSn) || !useful(head.strName)) errors.push("模板头要求有效 id、编码和名称");
  if (head.version != null && (!Number.isInteger(head.version) || head.version < 1)) errors.push("模板版本须为正整数");
  checkHeaderSections(payload, purpose, errors);
  return head;
}

function checkHeaderSections(payload, purpose, errors) {
  const validSnapshot = payload.flowTempJson === null || object(payload.flowTempJson);
  if (!validSnapshot) errors.push("flowTempJson 须为 null 或快照对象");
  const validParams = Object.hasOwn(payload, "flowParamTemplate") && (purpose === "export" || payload.flowParamTemplate === null);
  if (!validParams) errors.push("导入模板的 flowParamTemplate 必须为 null，参数通过独立流程提交");
}

function readSections(payload, autoFillHuaxin, autoFilled, errors) {
  for (const [key] of CAPABILITIES) {
    if (autoFillHuaxin && !Object.hasOwn(payload, key)) { payload[key] = []; autoFilled.push(key); }
  }
  const rows = {};
  for (const section of ARRAY_SECTIONS) {
    if (!Array.isArray(payload[section])) errors.push(`${section} 必须为数组`);
    rows[section] = Array.isArray(payload[section]) ? payload[section] : [];
  }
  if (rows.flowTemplateChart.length !== 1) errors.push("画布必须有且只有一条关系行");
  return rows;
}

function checkConditions(rows, errors) {
  for (const row of rows.filter(object)) {
    const validTarget = ["NULL", "NOT_NULL"].includes(row.operatorCode) || row.targetValue != null;
    if (!useful(row.paramCode) || !OPERATORS.has(row.operatorCode) || !validTarget) {
      errors.push(`连线条件 ${row.id} 缺少参数、有效运算符或目标值`);
    }
  }
}

function checkRelations(rows, {tasks, seqs, listens}, errors) {
  const groups = {
    conditions: relationGroups(rows.flowTemplateSeqCondition, "seqId", seqs, "连线条件", errors),
    persons: relationGroups(rows.flowTemplateUserTaskPersons, "taskId", tasks, "审批人", errors, true),
    listens: relationGroups(rows.flowTemplateUserTaskListen, "taskId", tasks, "监听", errors),
  };
  relationGroups(rows.flowTemplateUserTaskAuth, "taskId", tasks, "节点权限", errors);
  relationGroups(rows.flowParam, "listenId", listens, "回调参数", errors);
  for (const [section] of CAPABILITIES) relationGroups(rows[section], "taskId", tasks, section, errors, section === "flowTemplateBatchScope");
  checkConditions(rows.flowTemplateSeqCondition, errors);
  return groups;
}

function validateImportPayload(input, { autoFillHuaxin = false, purpose = "import", repairLabels = false } = {}) {
  const errors = [], warnings = [], autoFilled = [];
  if (!object(input)) return {ok: false, errors: ["payload 不是 JSON 对象"], warnings, autoFilled, payload: null, summary: null};
  const payload = structuredClone(input);
  const head = readHeader(payload, purpose, errors);
  const rows = readSections(payload, autoFillHuaxin, autoFilled, errors);
  if (purpose === "import" && rows.flowRpc.length) errors.push("flowRpc 注册表独立维护，模板导入必须保留空数组");
  const indexes = new Map(ARRAY_SECTIONS.filter((key) => key !== "flowRpc").map((key) => [
    key, indexRows(rows[key], key, errors, head.id, purpose === "export"),
  ]));
  const tasks = indexes.get("flowTemplateUserTask"), seqs = indexes.get("flowTemplateSeq"), listens = indexes.get("flowTemplateUserTaskListen");
  const groups = checkRelations(rows, {tasks, seqs, listens}, errors);
  inspectApprovals({tasks, listens, groups, params: rows.flowParam, head, purpose}, errors, warnings);
  inspectGraph(tasks, seqs, groups.conditions, errors);
  const chartCells = checkChart({payload, tasks, seqs, groups, repairLabels}, errors);
  const summary = {id: head.id, sn: head.strSn, name: head.strName, version: head.version,
    nodes: tasks.size, seqs: seqs.size, listens: listens.size, persons: rows.flowTemplateUserTaskPersons.length,
    flowParamRows: rows.flowParam.length, chartCells};
  return {ok: errors.length === 0, errors: [...new Set(errors)], warnings, autoFilled, payload, summary};
}

function checkedExport(source, repairLabels = false) {
  const result = validateImportPayload(source, {purpose: "export", repairLabels});
  if (!result.ok) throw Error(result.errors.join("；"));
  return result.payload;
}

function buildBo(source) {
  const payload = checkedExport(source);
  const covered = new Set(["flowTemplate", "flowTempJson", "flowParamTemplate", "capabilityDrafts", ...ARRAY_SECTIONS]);
  const unmapped = Object.keys(payload).filter((key) => !covered.has(key) &&
    payload[key] !== null && !(Array.isArray(payload[key]) && payload[key].length === 0));
  if (unmapped.length) throw Error(`画布保存不能保留未映射的节：${unmapped.join(", ")}`);
  // Export may include RPC registry metadata. saveBo only binds listeners to the existing registry.
  const byTask = (section, taskId) => payload[section].filter((row) => row.taskId === taskId);
  const taskIds = new Set(payload.flowTemplateUserTask.map((row) => row.id));
  const explicit = payload.capabilityDrafts ?? [];
  if (!Array.isArray(explicit) || explicit.some((row) => !object(row) || !taskIds.has(row.taskId))) throw Error("capabilityDrafts 含无对应节点的项");
  if (new Set(explicit.map((row) => row.taskId)).size !== explicit.length) throw Error("capabilityDrafts 节点重复");
  const seqs = payload.flowTemplateSeq.map((seq) => ({seq, conditions: payload.flowTemplateSeqCondition.filter((row) => row.seqId === seq.id)}));
  const userTasks = payload.flowTemplateUserTask.map((userTask) => {
    const {id} = userTask;
    const previousDraft = explicit.find((row) => row.taskId === id);
    const draft = {taskId: id, ...previousDraft};
    for (const [section, field] of CAPABILITIES) {
      const values = byTask(section, id);
      if (values.length || !Object.hasOwn(draft, field)) draft[field] = field === "batchScope" ? values[0] ?? null : values;
    }
    const capabilityDraft = previousDraft || CAPABILITIES.some(([section]) => byTask(section, id).length) ? draft : null;
    return {userTask, persons: byTask("flowTemplateUserTaskPersons", id)[0] ?? null,
      auths: byTask("flowTemplateUserTaskAuth", id), capabilityDraft,
      listens: byTask("flowTemplateUserTaskListen", id).map((listen) => ({listen, params: payload.flowParam.filter((row) => row.listenId === listen.id)}))};
  });
  const capabilityDrafts = userTasks.map((task) => task.capabilityDraft).filter(Boolean);
  const personsTotal = payload.flowTemplateUserTaskPersons.length;
  const listensTotal = payload.flowTemplateUserTaskListen.length;
  return {bo: {info: payload.flowTemplate, chart: payload.flowTemplateChart[0], seqs, userTasks, ccs: payload.flowTemplateCc, capabilityDrafts},
    stats: {seqs: seqs.length, userTasks: userTasks.length, personsTotal, listensTotal, capabilityDrafts: capabilityDrafts.length}};
}

const renderLabel = (text) => ({attrs: {text: {text}}, position: {distance: 0.5}});

function resolveEdge(seqs, inputId) {
  const exact = seqs.find((seq) => seq.id === inputId);
  const matches = exact ? [exact] : seqs.filter((seq) => inputId.length >= 8 && seq.id.startsWith(inputId));
  if (matches.length !== 1) throw Error(`连线 ${inputId} 不存在或无法唯一匹配`);
  return matches[0];
}

function setEdgeLabel(seq, cell, text) {
  const configs = configsOf(cell);
  const labels = cell.labels ?? [];
  if (!Array.isArray(labels)) throw Error(`连线 ${seq.id} 标签结构无效`);
  const rendered = labels.map((label) => label?.attrs?.text?.text);
  const actual = [seq.strName, ...configs.map((config) => config.seq.strName), ...rendered].filter(useful);
  if (actual.some((value) => value !== text)) throw Error(`连线 ${seq.id} 已有不同标签，请先确认现有配置`);
  if (seq.strName === text && configs.every((config) => config.seq.strName === text) && rendered.includes(text)) return false;
  seq.strName = text;
  for (const cfg of configs) cfg.seq.strName = text;
  if (!rendered.includes(text)) cell.labels = [...labels, renderLabel(text)];
  return true;
}

function patchEdgeLabels(source, labels) {
  const payload = checkedExport(source, true), chart = parseChart(payload);
  if (!object(labels) || !Object.keys(labels).length) throw Error("请提供 edgeId 与连线名称映射");
  const fixed = [], skipped = [], selected = new Set();
  for (const [inputId, text] of Object.entries(labels)) {
    if (!identifier(inputId) || !useful(text)) throw Error("连线 ID、前缀或名称无效");
    const seq = resolveEdge(payload.flowTemplateSeq, inputId);
    if (selected.has(seq.id)) throw Error(`同一连线 ${seq.id} 被重复指定`);
    selected.add(seq.id);
    const cell = chart.cells.find((entry) => entry.id === seq.id);
    (setEdgeLabel(seq, cell, text) ? fixed : skipped).push(seq.id);
  }
  payload.flowTemplateChart[0].chartJson = JSON.stringify(chart);
  return {payload, fixed, skipped};
}

function stableId(seed, key) {
  const raw = createHash("sha256").update(JSON.stringify([seed, key])).digest("hex");
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-5${raw.slice(13, 16)}-8${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}

function ensureRecallListener(payload, cell, type, rpcPath) {
  const {id} = cell;
  const matches = payload.flowTemplateUserTaskListen.filter((row) => row.taskId === id && enumKey(row.type) === type);
  if (matches.length) {
    if (matches.some((row) => row.rpcId !== rpcPath || enumKey(row.invokeType) !== 2)) throw Error(`节点 ${id} 已有不同的 type ${type} 回调`);
    return false;
  }
  const listen = {id: stableId(payload.flowTemplate.id, [id, type, rpcPath]), tempId: payload.flowTemplate.id,
    taskId: id, type: enumeration(type, LISTEN_TYPES[type]), rpcId: rpcPath, invokeType: enumeration(2, "接口")};
  payload.flowTemplateUserTaskListen.push(listen);
  for (const cfg of new Set(configsOf(cell))) {
    cfg.listens = [...(cfg.listens ?? []), {listen: {...listen, type, invokeType: 2}, params: []}];
  }
  return true;
}

function patchDropRecallListens(source, rpcPath, taskIds) {
  const payload = checkedExport(source), chart = parseChart(payload);
  if (!callbackPath(rpcPath)) throw Error("撤回与作废回调须为 GET;/path 或 POST;/path");
  const approvals = new Set(payload.flowTemplateUserTask.filter((row) => enumKey(row.taskType) === 2).map((row) => row.id));
  const ids = taskIds ?? [...approvals];
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some((id) => !approvals.has(id))) throw Error("撤回与作废监听只能选择唯一的实际审批节点");
  const added = [], existed = [];
  for (const id of ids) {
    const cell = chart.cells.find((entry) => entry.id === id);
    for (const type of [4, 6]) {
      (ensureRecallListener(payload, cell, type, rpcPath) ? added : existed).push({taskId: id, type});
    }
  }
  payload.flowTemplateChart[0].chartJson = JSON.stringify(chart);
  return {payload, added, existed};
}

function validateParam(row, tempId, owned) {
  return object(row) && identifier(row.code) && useful(row.name) && !owned.has(row.code) &&
    (row.tempId == null || row.tempId === tempId) && enumKey(row.type) !== null;
}

function normalizeParams(rows, tempId) {
  if (!Array.isArray(rows) || !identifier(tempId)) throw Error("参数行或模板 ID 无效");
  const codes = new Set();
  return rows.map((row, index) => {
    if (!validateParam(row, tempId, codes)) throw Error(`第 ${index + 1} 条参数缺少编码、名称、类型，存在重复或不属于当前模板`);
    codes.add(row.code);
    const {code, name, type, sortIndex = index + 1, logicType = null, logicValue = null, field} = row;
    if (!Number.isInteger(sortIndex) || sortIndex < 0) throw Error(`参数 ${code} 的排序无效`);
    if (field != null && !object(field)) throw Error(`参数 ${code} 的字段映射格式不正确`);
    return {code, name, sortIndex, tempId, type, logicType, logicValue, ...(field == null ? {} : {field: structuredClone(field)})};
  });
}

function platformId(seed, key) {
  const hash = stableId(seed, key).replaceAll("-", "");
  return ((BigInt("0x" + hash.slice(0, 16)) & 0x3fffffffffffffffn) | 0x4000000000000000n).toString();
}

function explicitBranches(routes, stepKeys, join) {
  if (!Array.isArray(routes) || routes.length < 2) throw Error("条件分支至少要有两条明确的入口");
  const targets = new Set(routes.map((route) => route?.to));
  const required = [...stepKeys].filter((key) => key !== join);
  if (targets.size !== routes.length || required.some((key) => !targets.has(key)) ||
      routes.some((route) => !validBranch(route, stepKeys))) {
    throw Error("条件分支必须明确每个分支节点的唯一入口、连线名称及条件");
  }
  if (routes.filter((route) => route.default === true).length !== 1) throw Error("条件分支要求一条默认连线");
  return routes.map((route) => ({...route, from: "$start"}));
}

function validBranch(route, stepKeys) {
  if (!object(route) || !stepKeys.has(route.to) || !useful(route.label)) return false;
  return route.default === true ? route.condition == null : object(route.condition) && identifier(route.condition.paramCode);
}

function normalizeRoutes(spec, steps) {
  const {pattern, join, routes} = spec;
  if (pattern !== "conditional") {
    if (routes !== undefined || join !== undefined) throw Error("只有条件分支可以指定 routes 和 join");
    const nodes = ["$start", ...steps.map((step) => step.key), "$end"];
    return nodes.slice(1).map((to, index) => ({from: nodes[index], to}));
  }
  const keys = new Set(steps.map((step) => step.key));
  if (join !== undefined && !keys.has(join)) throw Error("汇合节点 join 必须引用实际审批节点");
  const branches = explicitBranches(routes, keys, join);
  const trailing = steps.filter((step) => step.key !== join).map((step) => ({from: step.key, to: join ?? "$end"}));
  if (join !== undefined) trailing.push({from: join, to: "$end"});
  return [...branches, ...trailing];
}

function formPorts(seed, key) {
  const directions = ["top", "right", "bottom", "left"];
  return {
    groups: Object.fromEntries(directions.map((position) => [position, {position, attrs: {circle: {r: 4, magnet: true}}}])),
    items: directions.map((group) => ({group, id: stableId(seed, [key, group])})),
  };
}

function attachListener(payload, relation, input, task, index) {
  if (!object(input) || !LISTEN_TYPES[input.type] || ![1, 2].includes(input.invokeType)) throw Error("监听需要有效的类型和调用方式");
  const params = input.params ?? [];
  if (!Array.isArray(params) || params.some((row) => !object(row) || !identifier(row.code)) ||
      new Set(params.map((row) => row.code)).size !== params.length) throw Error("监听参数需要唯一编码");
  const {type, invokeType, rpcId} = input;
  const listen = relation(["listen", task.id, index], {taskId: task.id, type: enumeration(type, LISTEN_TYPES[type]), invokeType: enumeration(invokeType, invokeType === 1 ? "RPC" : "接口"), rpcId});
  const bound = params.map(({code, value}) => relation(["listen-param", listen.id, code], {listenId: listen.id, instanceId: null, code, value: value ?? null}));
  payload.flowTemplateUserTaskListen.push(listen);
  payload.flowParam.push(...bound);
  return {listen: {...listen, type, invokeType, name: input.label ?? LISTEN_TYPES[type]},
    params: bound.map(({listenId, code, value}) => ({listenId, code, value}))};
}

function threshold(kind, amount) {
  const value = amount ?? (kind === 2 ? 100 : 1);
  if (![1, 2].includes(kind) || !Number.isInteger(value) || value < 1 || kind === 2 && value > 100) throw Error("审批阈值不合法");
  return {kind, value, enumType: enumeration(kind, kind === 1 ? "数量" : "百分比")};
}

function approverUsers(mode, {users = [], groupCode}) {
  const values = mode === "users" ? users : mode === "group" ? [groupCode] : [];
  if (!Array.isArray(values) || values.some((user) => !identifier(user)) || new Set(values).size !== values.length) throw Error("固定审批人员或审批组编码无效");
  return values;
}

function formSelector(payload, relation, task, {mode, rpcId, params, positionId, label}) {
  if (!["rpc", "api", "position"].includes(mode)) return {listen: {rpcId: null, type: 5, invokeType: 2}, params: []};
  if (mode === "position" && !identifier(positionId)) throw Error("岗位审批需填写岗位或部门 ID");
  const source = mode === "position" ? "GET;/hrms/user/listByPositionDeptId" : rpcId;
  const args = mode === "position" ? [{code: "id", value: positionId}] : params;
  return attachListener(payload, relation, {type: 5, invokeType: mode === "rpc" ? 1 : 2, rpcId: source, params: args, label}, task, "selector");
}

function checkAutoApprovalFlags(passWhenIsStarter, passWhenHandled) {
  if (typeof passWhenIsStarter !== "boolean" || typeof passWhenHandled !== "boolean") throw Error("审批人自动通过配置必须是布尔值");
}

function approvalGroupLabel(mode, groupName) {
  return mode === "group" && useful(groupName) ? {groupName} : {};
}

function formApprover(relation, task, approval = {}, payload) {
  if (!object(approval)) throw Error("审批人配置须为对象");
  const {mode = "users", groupName, passType = 1, failType = passType, passWhenIsStarter = false, passWhenHandled = false} = approval;
  if (!Object.hasOwn(APPROVERS, mode)) throw Error(`不支持的审批人来源：${mode}`);
  checkAutoApprovalFlags(passWhenIsStarter, passWhenHandled);
  const type = Object.keys(APPROVERS).indexOf(mode) + 1;
  const userNos = approverUsers(mode, approval);
  const pass = threshold(passType, approval.passNum), fail = threshold(failType, approval.failNum);
  const person = relation(["person", task.id], {taskId: task.id, approvers: userNos.join(","), positionId: null,
    approverType: enumeration(type, APPROVERS[mode]), passType: pass.enumType, failType: fail.enumType,
    passNum: pass.value, failNum: fail.value, noApproverHandleType: enumeration(2, "发给流程管理员"), passWhenIsStarter, passWhenHandled});
  const chart = {...person, approverType: type, passType, failType, noApproverHandleType: 2, designApproverUserNos: userNos,
    rpcApprovers: formSelector(payload, relation, task, {...approval, mode})};
  Object.assign(chart, approvalGroupLabel(mode, groupName));
  payload.flowTemplateUserTaskPersons.push(person);
  return chart;
}

function makeTask({payload, relation, seed, startId, position}, node) {
  const type = node.taskType, shape = ["", "startNode", "rectNode", "endNode"][type];
  const task = relation(["task", node.key], {strName: node.name, rejectTaskId: startId,
    taskType: enumeration(type, TASK_TYPES[type]), autoApproveTimeout: null, ccRecipients: null, addSignEnabled: null,
    approvalMode: node.approvalMode ?? "NORMAL"});
  const persons = formApprover(relation, task, node.approver, payload);
  const listeners = node.listeners ?? [];
  if (!Array.isArray(listeners) || listeners.some((listen) => listen?.type === 5)) throw Error("业务监听使用 1、2、3、4、6 类型，挑选监听由审批人配置生成");
  const listens = listeners.map((input, order) => attachListener(payload, relation, input, task, order));
  const config = {shape, userTask: {...task, taskType: type}, persons, listens, auths: [], designAuths: [],
    roleFieldPermissionEnabled: false, roleFieldPermissions: [], fieldPermissionMode: "none", capabilities: {roleFieldPermission: false}};
  const cell = {id: task.id, shape, position, size: {width: 108, height: 45}, view: "vue-shape-view",
    ports: formPorts(seed, node.key), attrs: {type: shape, text: {textWrap: {text: node.name}},
      body: {stroke: "#d9d9d9", ...(type === 2 ? {fill: "#ECF5FF"} : {rx: 24, ry: 24})}},
    zIndex: 1, newConfig: config, data: {newConfig: config}};
  payload.flowTemplateUserTask.push(task);
  return cell;
}

function makeEdge(payload, relation, route, index, nodes, fallbackParamCode) {
  const source = nodes.get(route.from), target = nodes.get(route.to);
  const seq = relation(["edge", route.from, route.to], {strName: route.label ?? "", defaultSeq: route.default === true,
    sourceId: source.id, targetId: target.id, ...(route.condition || route.default ? {conditionInnerType: 1, priority: route.default ? 1 : index + 2} : {})});
  const conditions = [];
  if (route.condition) {
    const {paramCode, operatorCode, targetValue} = route.condition;
    const row = relation(["condition", seq.id], {seqId: seq.id, paramCode, operatorCode, targetValue: targetValue ?? null, groupNo: 1, orderNo: 0});
    payload.flowTemplateSeqCondition.push(row);
    conditions.push(row);
  } else if (route.default) {
    conditions.push({conditionType: 3, paramCode: fallbackParamCode, seqId: seq.id, targetValue: ""});
  }
  payload.flowTemplateSeq.push(seq);
  const config = {conditions, seq, shape: "edge"};
  return {id: seq.id, shape: "edge", zIndex: 0, router: {name: "manhattan"},
    source: {cell: source.id, port: source.ports.items.find((port) => port.group === "bottom").id},
    target: {cell: target.id, port: target.ports.items.find((port) => port.group === "top").id},
    attrs: {line: {stroke: "#d9d9d9", strokeWidth: 1, targetMarker: {name: "classic", size: 8}}},
    ...(seq.strName ? {labels: [renderLabel(seq.strName)]} : {}), newConfig: config, data: {newConfig: config}};
}

function checkTemplateSteps(steps, pattern) {
  const validNode = (step) => object(step) && identifier(step.key) && useful(step.name);
  const countMatches = Array.isArray(steps) && (pattern === "single" ? steps.length === 1 : steps.length >= 2);
  if (!["single", "sequential", "conditional"].includes(pattern) || !countMatches ||
      !steps.every(validNode) || new Set(steps.map((step) => step.key)).size !== steps.length) {
    throw Error("流程类型和审批节点不匹配，节点需要唯一 key 和名称");
  }
}

function readTemplateSpec(spec) {
  if (!object(spec) || !identifier(spec.code) || !useful(spec.name)) throw Error("模板需要有效编码和名称");
  const {steps, pattern = "single", version = 1} = spec;
  checkTemplateSteps(steps, pattern);
  if (!Number.isInteger(version) || version < 1) throw Error("模板版本无效");
  if (spec.seed !== undefined && !useful(spec.seed)) throw Error("模板生成种子无效");
  return {steps, pattern, version};
}

function checkParamBindings(params, routes, callbackParams) {
  const configured = new Set(params.map((param) => param.code));
  if (routes.some((route) => route.condition && !configured.has(route.condition.paramCode))) throw Error("条件分支引用了尚未定义的模板参数");
  for (const param of callbackParams) {
    if (typeof param.value !== "string") continue;
    const variable = /^\$\{([^}]+)\}$/.exec(param.value);
    if (variable && !configured.has(variable[1])) throw Error(`回调参数引用了未定义的模板参数 ${variable[1]}`);
  }
}

function formHead(spec, id, version) {
  const {code, name, forTest = true, defaultRefuseInterfaceId = null, dropRpcId = null, recallRpcId = null} = spec;
  if (typeof forTest !== "boolean") throw Error("模板测试标记须为布尔值");
  return {id, strSn: code, strName: name, version, intIsActive: 0, forTest, defaultRefuseInterfaceId, dropRpcId, recallRpcId};
}

function layoutNode(node, index, pattern, join) {
  if (pattern !== "conditional") return {x: 70, y: 70 + index * 130};
  if (node.key === join) return {x: 70, y: 340};
  if (node.taskType === 1) return {x: 70, y: 70};
  if (node.taskType === 3) return {x: 70, y: join === undefined ? 340 : 470};
  return {x: 70 + index * 190, y: 200};
}

function generateTemplate(spec) {
  const {steps, pattern, version} = readTemplateSpec(spec);
  const seed = [spec.code, version, spec.seed ?? ""];
  const id = platformId(seed, "template");
  const relation = (key, row) => ({id: stableId(seed, key), tempId: id, ...row});
  const payload = {flowTemplate: formHead(spec, id, version), flowTempJson: null, flowParamTemplate: null,
    ...Object.fromEntries(ARRAY_SECTIONS.map((section) => [section, []]))};
  const routes = normalizeRoutes({...spec, pattern}, steps);
  const startId = stableId(seed, ["task", "$start"]);
  const nodes = [{key: "$start", name: "开始", taskType: 1}, ...steps.map((step) => ({...step, taskType: 2})), {key: "$end", name: "结束", taskType: 3}];
  const cells = new Map(nodes.map((node, index) => [node.key,
    makeTask({payload, relation, seed, startId, position: layoutNode(node, index, pattern, spec.join)}, node)]));
  const fallbackParamCode = routes.find((route) => route.condition)?.condition.paramCode;
  const chart = {cells: [...routes.map((route, index) => makeEdge(payload, relation, route, index, cells, fallbackParamCode)), ...cells.values()]};
  payload.flowTemplateChart.push(relation("chart", {chartJson: JSON.stringify(chart)}));
  const params = normalizeParams(spec.params ?? [], id);
  checkParamBindings(params, routes, payload.flowParam);
  const checked = validateImportPayload(payload);
  if (!checked.ok) throw Error(checked.errors.join("；"));
  return {payload, params};
}

module.exports = {validateImportPayload, generateTemplate, buildBo, patchEdgeLabels, patchDropRecallListens, normalizeParams, parseChart, enumKey};
