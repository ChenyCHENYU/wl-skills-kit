"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { wlsFetch } = require("../api/client");
const { _internal: { validateToken } } = require("../config");
const { productionHint } = require("../write-guard");
const { createPlanHash, stableStringify } = require("../../lib/plan-hash");
const { resolveProjectPath } = require("../../lib/project-path");
const { atomicWriteFile } = require("../../lib/atomic-write.cjs");
const { withFileLock, _internal: { processIsAlive } } = require("../../lib/process-lock");
const { blockedResult, completedResult, previewResult, toolResult } = require("../tool-result");
const { QUERY_OPERATIONS, CHANGE_OPERATIONS, PLAN_OPERATION, PAGE_LIMITS, QUERY_MODES, PROBE_MODES } = require("../../lib/flow-template/operations");

const PROFILE = "jh4j-cloud-flow/3.1.0-huaxin";
const TEMPLATE = "/flow/flowTemplate";
const RPC = "/flow/flowRpc";
const MAP = "/flow/flowApi/getAllMap";
const HASH = /^[a-f0-9]{64}$/;
const TTL = 10 * 60 * 1000;
const PAGE_SIZE = PAGE_LIMITS.maxSize;
const PAGE_LIMIT = 25;
const PREVIEW_COUNT = 12;
const SENSITIVE_KEY = /(?:token|password|secret|authorization|cookie)/i;
const WHO = /^[A-Za-z0-9_-]{1,100}$/;
const AUDIT_FIELDS = new Set(["createDateTime", "updateDateTime", "createUserNo", "updateUserNo"]);
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const digest = value => crypto.createHash("sha256").update(value).digest("hex");

function stringField(value, title, pattern = WHO) {
  if (typeof value !== "string" || !pattern.test(value)) throw new Error(`${title} 格式无效`);
  return value;
}

function boundedInteger(value, fallback, maximum) {
  const integer = value === undefined ? fallback : value;
  if (!Number.isInteger(integer) || integer < 1 || integer > maximum) throw new Error(`分页值须为 1 至 ${maximum} 的整数`);
  return integer;
}

function gateway(value, allowInsecureHttp) {
  let url;
  try { url = new URL(value); } catch { throw new Error("审批流网关地址无效"); }
  if (url.username || url.password || url.search || url.hash || !["https:", "http:"].includes(url.protocol)) throw new Error("审批流网关必须是无凭据、查询参数或片段的 HTTP(S) URL");
  if (url.protocol === "http:" && !allowInsecureHttp && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("审批流网关须使用 HTTPS；明确配置 allowInsecureHttp 才允许已知内网 HTTP");
  return url.href.replace(/\/+$/, "");
}

function flowScope(value) {
  if (!isObject(value) || value.profile !== PROFILE) throw new Error(`请明确配置审批流平台 profile=${PROFILE}`);
  return {
    ...value,
    environment: stringField(value.environment, "目标环境", /^[A-Za-z][A-Za-z0-9_-]{0,30}$/).toLowerCase(),
    baseUrl: gateway(value.baseUrl || value.gatewayPath, value.allowInsecureHttp === true),
    appNo: stringField(value.appNo || value.sysAppNo, "应用标识", /^[\x21-\x7e]{1,250}$/),
    recordAppNo: stringField(value.recordAppNo || value.appNo || value.sysAppNo, "模板归属应用", /^[\x21-\x7e]{1,250}$/),
    activationMethod: stringField(value.activationMethod === undefined ? "POST" : value.activationMethod, "启停接口方法", /^(?:POST|GET)$/),
  };
}

function loadFlowConfig(root) {
  const configPath = resolveProjectPath(root, ".wl-skills/config/kit-sync.local.json");
  let raw;
  try {
    const stat = fs.statSync(configPath);
    if (!stat.isFile() || stat.size > 128 * 1024) throw new Error();
    raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch { throw new Error("请在项目 .wl-skills/config/kit-sync.local.json 中配置审批流连接"); }
  if (!isObject(raw) || !isObject(raw.flowTemplate)) throw new Error("审批流尚未配置，需声明 flowTemplate 集成和目标环境");
  const options = raw.flowTemplate;
  return flowScope({
    profile: options.profile,
    environment: raw.environment,
    baseUrl: raw.gatewayPath,
    appNo: raw.sysAppNo,
    recordAppNo: options.recordAppNo,
    token: validateToken(process.env.WL_SKILLS_TOKEN || raw.token),
    activationMethod: options.activationMethod,
    allowInsecureHttp: options.allowInsecureHttp,
    allowWrites: options.allowWrites,
    allowDelete: options.allowDelete,
    allowRpcRegister: options.allowRpcRegister,
    rpcIdentity: options.rpcIdentity,
    network: raw.network,
  });
}

function publicScope(scope) {
  return { environment: scope.environment, gateway: scope.baseUrl, appNo: scope.recordAppNo, profile: scope.profile };
}

function makeTransport(scope) {
  return ({ method, route, body, write }) => wlsFetch(route, { method, body }, {
    gatewayPath: scope.baseUrl, token: scope.token, sysAppNo: scope.appNo, sysOnlyCurrentApp: true,
    network: { ...scope.network, ...(write ? { getRetries: 0 } : {}) },
  });
}

function withQuery(route, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, item]) => item !== undefined));
  return query.size ? `${route}?${query}` : route;
}

function rejectUnhashable(value, depth = 0) {
  if (depth > 40) throw new Error("JSON 嵌套超过 40 层");
  if (!value || typeof value !== "object") return;
  if (Object.keys(value).some(key => ["__proto__", "constructor", "prototype"].includes(key))) throw new Error("JSON 含保留属性名");
  for (const child of Object.values(value)) rejectUnhashable(child, depth + 1);
}

function nonSecretText(value, fallback = "") {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200) : fallback;
}

function successful(result) {
  return result?.ok === true || Boolean(result && !Object.hasOwn(result, "ok") && result.code === 2000);
}

async function send(request, method, route, { params, body, write = false } = {}) {
  const result = await request({ method, route: withQuery(route, params), body, write });
  if (!successful(result)) {
    const code = Number.isInteger(result?.code) ? result.code : "未知";
    throw new Error(`审批平台 ${method} ${route} 返回未确认成功（业务码 ${code}）`);
  }
  const output = result.data;
  const decoded = typeof output === "string" && /^[\[{]/.test(output.trim()) ? JSON.parse(output) : output;
  rejectUnhashable(decoded);
  return decoded;
}

function collection(data) {
  const rows = Array.isArray(data) ? data : data?.records;
  if (!Array.isArray(rows) || rows.some(row => !isObject(row))) throw new Error("平台列表结构不符合已配置审批流版本");
  if (Array.isArray(data)) return { rows, total: null };
  const total = /^\d+$/.test(String(data.total ?? "")) ? Number(data.total) : null;
  return { rows, total: Number.isSafeInteger(total) ? total : null };
}

async function page(request, endpoint, params = {}) {
  return collection(await send(request, "GET", endpoint, { params }));
}

async function scanPages(request, route, params) {
  const rows = [];
  const seen = new Set();
  for (let current = 1; current <= PAGE_LIMIT; current += 1) {
    const next = await page(request, route, { ...params, current, size: PAGE_SIZE });
    for (const row of next.rows) {
      const id = stableStringify(row.id ?? row);
      if (seen.has(id)) throw new Error("平台分页重复，无法证明完整查重结果");
      seen.add(id);
      rows.push(row);
    }
    if (next.total !== null && rows.length >= next.total) return rows;
    if (next.rows.length < PAGE_SIZE && next.total === null) return rows;
    if (next.rows.length === 0) throw new Error("平台分页提前结束，无法核对完整结果");
  }
  throw new Error("平台查询超过可验证分页范围，请按更精确的编码或 ID 查询");
}

function owner(head, scope, required) {
  if (head?.sysAppNo == null && !required) return;
  if (String(head?.sysAppNo) !== scope.recordAppNo) throw new Error("平台记录归属应用不一致，或缺少可验证的应用身份");
}

function identity(payload) {
  const head = payload?.flowTemplate;
  if (!isObject(head) || head.id == null || typeof head.strSn !== "string" || !head.strSn) throw new Error("平台返回的审批模板标识不完整");
  return head;
}

function versionValue(value) {
  if (!/^\d+$/.test(String(value ?? "")) || !Number.isSafeInteger(Number(value))) throw new Error("模板版本缺少可核对的整数版本号");
  return Number(value);
}

async function templateMatches(request, sn) {
  const rows = await scanPages(request, `${TEMPLATE}/list`, { strSn: sn });
  return rows.filter(row => row.strSn === sn);
}

async function resolveTemplate(request, input, scope) {
  if (input.tempId !== undefined) return stringField(input.tempId, "模板 ID");
  const sn = stringField(input.sn || input.code, "模板编码");
  const owned = (await templateMatches(request, sn)).filter(row => row.sysAppNo == null || String(row.sysAppNo) === scope.recordAppNo);
  const matches = input.version === undefined ? owned : owned.filter(row => Number(row.version) === versionValue(input.version));
  if (matches.length !== 1) throw new Error(matches.length ? "同编码命中多条记录，请明确选择对应版本或模板 ID" : "当前应用下未找到该模板编码");
  const { id } = matches[0];
  if (typeof id !== "string" && !Number.isSafeInteger(id)) throw new Error("平台没有以无损格式返回模板 ID");
  return stringField(String(id), "模板 ID");
}

async function templateRecord(request, id, scope, input, { mode = "detail", required = false, queryType = 1 } = {}) {
  const data = mode === "export"
    ? await send(request, "GET", `${TEMPLATE}/exportJson`, { params: { tempId: id } })
    : await send(request, "GET", `${TEMPLATE}/getById`, { params: { id, queryType } });
  const head = identity(data);
  owner(head, scope, required);
  if (!matchesTemplate(head, id, input)) {
    throw new Error("平台回读模板 ID、编码或版本与请求不一致");
  }
  if (required) versionValue(head.version);
  return data;
}

function matchesTemplate(head, id, input) {
  return String(head.id) === id && (!input.sn || head.strSn === input.sn) &&
    (input.version === undefined || versionValue(head.version) === versionValue(input.version));
}

function visibleData(value, maximum = 48 * 1024) {
  const serialized = JSON.stringify(value);
  if (!serialized || Buffer.byteLength(serialized) > maximum) return { truncated: true, sha256: digest(serialized || "null") };
  return JSON.parse(serialized, (key, item) => SENSITIVE_KEY.test(key) ? "[redacted]" : item);
}

const belongToApp = (row, scope) => row.sysAppNo == null || String(row.sysAppNo) === scope.recordAppNo;
const pagination = input => ({ current: boundedInteger(input.page ?? input.current, 1, PAGE_LIMITS.maxPage), size: boundedInteger(input.size, PAGE_SIZE, PAGE_LIMITS.maxSize) });
const rowsOf = value => Array.isArray(value) ? value : [];
const displayId = value => ["string", "number"].includes(typeof value) ? nonSecretText(String(value)) : null;

function sampleRows(rows, project) {
  return { count: rows.length, omitted: Math.max(0, rows.length - PREVIEW_COUNT), rows: rows.slice(0, PREVIEW_COUNT).map(project) };
}

function templateOverview(head) {
  return { id: displayId(head?.id), sn: nonSecretText(head?.strSn), name: nonSecretText(head?.strName),
    version: displayId(head?.version), active: [0, 1, "0", "1"].includes(head?.intIsActive) ? Number(head.intIsActive) : null };
}

function normalizedChartCellCount(readChart) {
  try {
    const { cells } = readChart();
    return Array.isArray(cells) ? cells.length : null;
  }
  catch { return null; }
}

function exportOverview(data) {
  const { enumKey, parseChart } = require("../../lib/flow-template/model");
  const parameters = rowsOf(data.templateParams ?? data.flowParamTemplate ?? data.flowParam);
  const summarizeNode = row => ({ id: displayId(row?.id), name: nonSecretText(row?.strName), type: enumKey(row?.taskType) });
  const summarizeListener = row => ({ id: displayId(row?.id), taskId: displayId(row?.taskId), type: enumKey(row?.type), invokeType: enumKey(row?.invokeType) });
  return {
    template: templateOverview(data.flowTemplate),
    nodes: sampleRows(rowsOf(data.flowTemplateUserTask), summarizeNode),
    listeners: sampleRows(rowsOf(data.flowTemplateUserTaskListen), summarizeListener),
    parameters: sampleRows(parameters, row => ({ code: nonSecretText(row?.code), name: nonSecretText(row?.name) })),
    callbackParameterCount: rowsOf(data.flowParam).length,
    edgeCount: rowsOf(data.flowTemplateSeq).length,
    conditionCount: rowsOf(data.flowTemplateSeqCondition).length,
    chartCellCount: normalizedChartCellCount(() => parseChart(data)),
  };
}

function pageOverview(rows, total, input, project) {
  const data = visibleData(rows);
  const reduced = !Array.isArray(data);
  return { records: reduced ? rows.map(project) : data, total, ...pagination(input), reduced,
    ...(reduced ? { sha256: data.sha256 } : {}) };
}

async function listRpc(request, scope, input) {
  const { rows, total } = await page(request, `${RPC}/list`, pagination(input));
  const keyword = nonSecretText(input.keyword).toLowerCase();
  const hits = rows.filter(row => belongToApp(row, scope) && [row.code, row.name, row.path].some(value => nonSecretText(value).toLowerCase().includes(keyword)));
  return pageOverview(hits, total, input, row => ({ id: displayId(row.id), code: nonSecretText(row.code), name: nonSecretText(row.name), path: nonSecretText(row.path) }));
}

async function listTemplates(request, scope, input) {
  const sn = input.sn || input.code;
  if (sn) stringField(sn, "模板编码");
  const { rows, total } = await page(request, `${TEMPLATE}/list`, { ...pagination(input), strSn: sn });
  const records = rows.filter(row => belongToApp(row, scope) && (!sn || row.strSn === sn));
  return pageOverview(records, total, input, templateOverview);
}

async function readMap(request, scope, input, id) {
  const detail = await templateRecord(request, id, scope, input, { required: true });
  if (activeState(detail.flowTemplate) !== 1) throw new Error("模板处于停用状态；请通过 export 核对存储的画布");
  const data = await send(request, "GET", MAP, { params: { tempId: id } });
  return { ...visibleData(data), summary: { template: templateOverview(detail.flowTemplate),
    parameterCount: rowsOf(detail.templateParams).length,
    chartCellCount: normalizedChartCellCount(() => chartValue(data.chartInfo.chartJson)) } };
}

async function readOperation(request, scope, input) {
  if (input.operation === "rpc-query") return listRpc(request, scope, input);
  const mode = { getById: "detail", exportJson: "export", getAllMap: "map" }[input.mode] || input.mode || "list";
  if (mode === "list") return listTemplates(request, scope, input);
  if (!QUERY_MODES.includes(mode)) throw new Error("查询类型须为 list、detail、export 或 map");
  const id = await resolveTemplate(request, input, scope);
  if (mode === "map") return readMap(request, scope, input, id);
  const data = await templateRecord(request, id, scope, input, { mode, queryType: boundedInteger(input.queryType, 1, 2) });
  const summary = mode === "export" ? exportOverview(data) : { template: templateOverview(data.flowTemplate), parameterCount: rowsOf(data.templateParams).length };
  return { ...visibleData(data), summary };
}

function activeState(head) {
  if (![0, 1, "0", "1"].includes(head?.intIsActive)) throw new Error("模板启停状态不明确");
  return Number(head.intIsActive);
}

function findAgainst(expected, actual) {
  if (expected === null || typeof expected !== "object") return expected === actual;
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length && expected.every((value, index) => findAgainst(value, actual[index]));
  return isObject(actual) && Object.entries(expected).every(([key, item]) => AUDIT_FIELDS.has(key) || findAgainst(item, actual[key]));
}

function chartValue(value) {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function orderedById(rows) {
  return rows.slice().sort((left, right) => String(left?.id || left?.code || "").localeCompare(String(right?.id || right?.code || "")));
}

function compareSection(key, expected, actual) {
  if (!Array.isArray(expected) || !Array.isArray(actual)) return findAgainst(expected, actual);
  if (key === "flowTemplateChart") {
    const decode = rows => rows.map(row => ({ chartJson: chartValue(row.chartJson) }));
    return findAgainst(decode(expected), decode(actual));
  }
  return findAgainst(orderedById(expected), orderedById(actual));
}

function compareExport(expected, actual, { importing = false } = {}) {
  const keys = Object.keys(expected).filter(key => !importing || !["flowParamTemplate", "templateParams"].includes(key));
  return keys.filter(key => !compareSection(key, expected[key], actual[key]));
}

function check(verified, fields, detail = {}) {
  return { verified, fields, ...detail };
}

function planEvidence(remote) {
  rejectUnhashable(remote);
  return createPlanHash("flow-template-remote-evidence", remote);
}

function versionOfHead(head) {
  return { id: String(head.id), sn: head.strSn, version: versionValue(head.version) };
}

function remoteInput(input, name, root) {
  return require("../../lib/flow-template/tools").readFlowInput(input, name, { root });
}

async function prepareImport(request, scope, input, root, model) {
  const payloadInput = remoteInput(input, "payload", root);
  rejectUnhashable(payloadInput);
  const result = model.validateImportPayload(payloadInput, { autoFillHuaxin: input.autoFillHuaxin === true });
  if (!result.ok) throw new Error(`导入模板校验失败：${result.errors.slice(0, 8).join("；")}`);
  const body = result.payload;
  const head = identity(body);
  if (head.sysAppNo == null) body.flowTemplate = { ...head, sysAppNo: scope.recordAppNo };
  owner(body.flowTemplate, scope, true);
  const target = versionOfHead(head);
  const rows = await templateMatches(request, target.sn);
  if (rows.length) throw new Error("该编码已有模板；首建导入已阻断，请改用针对现有版本的操作");
  return {
    target, method: "POST", route: `${TEMPLATE}/importJson`, body,
    baseline: planEvidence(rows),
    diff: { sections: Object.keys(body), autoFilled: result.autoFilled, warnings: result.warnings },
    async verify() {
      const current = await templateMatches(request, target.sn);
      if (current.length !== 1 || String(current[0].id) !== target.id) return check(false, ["templateIdentity"]);
      const back = await templateRecord(request, target.id, scope, target, { mode: "export", required: true });
      const missing = compareExport(body, back, { importing: true });
      if (activeState(back.flowTemplate) !== 0) missing.push("intIsActive");
      return check(missing.length === 0, missing, { skipped: ["update-params", "activate", "approve-run"] });
    },
  };
}

function selectedParams(raw, model, id) {
  const values = model.normalizeParams(raw, id);
  if (!Array.isArray(values)) throw new Error("参数归一化未返回可比较的数组");
  return values;
}

function showParam(param) {
  const { code, name, sortIndex, type, logicType, logicValue, field } = param;
  return { code, name: nonSecretText(name), sortIndex, type: visibleData(type, 160), logicType: visibleData(logicType, 160),
    logicValue: SENSITIVE_KEY.test(code) ? "[redacted]" : visibleData(logicValue, 200),
    ...(field ? { field: visibleData(field, 300) } : {}) };
}

function paramPreview(before, after, lists) {
  const touched = new Set(Object.values(lists).flat());
  const codes = Object.fromEntries(Object.entries(lists).map(([key, values]) => [key, values.slice(0, PREVIEW_COUNT)]));
  return {
    ...codes,
    changeCounts: Object.fromEntries(Object.entries(lists).map(([key, values]) => [key, values.length])),
    before: sampleRows(before.filter(row => touched.has(row.code)), showParam),
    after: sampleRows(after.filter(row => touched.has(row.code)), showParam),
    beforeTotal: before.length, afterTotal: after.length,
    fullReplace: true, requiresFullReplaceConfirmation: lists.removed.length > 0,
  };
}

async function prepareParams(request, scope, input, root, model, id) {
  const data = await templateRecord(request, id, scope, input, { queryType: 2, required: true });
  const target = versionOfHead(data.flowTemplate);
  if (!Array.isArray(data.templateParams)) throw new Error("平台未返回当前的完整参数列表");
  const before = selectedParams(data.templateParams, model, id);
  const after = selectedParams(remoteInput(input, "params", root), model, id);
  const previous = new Map(before.map(param => [param.code, param]));
  const next = new Map(after.map(param => [param.code, param]));
  const added = [...next.keys()].filter(code => !previous.has(code));
  const removed = [...previous.keys()].filter(code => !next.has(code));
  const changed = [...next.keys()].filter(code => previous.has(code) && stableStringify(previous.get(code)) !== stableStringify(next.get(code)));
  if (input.confirmApply === true && removed.length && input.confirmFullReplace !== true) throw new Error("全量参数覆盖会删除参数，确认时需显式提供 confirmFullReplace=true");
  const { flowTemplate, templateParams, carbonCopyPersons, paramType, defaultParam } = data;
  const body = { template: flowTemplate, paramTemplates: after, templateParams, carbonCopyPersons, paramType, flowTemplate, defaultParam };
  return {
    target, method: "PUT", route: `${TEMPLATE}/update`, body, baseline: planEvidence(data),
    diff: paramPreview(before, after, { added, removed, changed }),
    noChange: added.length + removed.length + changed.length === 0,
    async verify() {
      const readback = await templateRecord(request, id, scope, target, { required: true });
      const actual = selectedParams(readback.templateParams, model, id);
      const same = stableStringify(orderedById(actual)) === stableStringify(orderedById(after));
      const state = activeState(readback.flowTemplate) === activeState(data.flowTemplate);
      return check(same && state, [...(same ? [] : ["templateParams"]), ...(state ? [] : ["intIsActive"])]);
    },
  };
}

async function prepareActivate(request, scope, input, id) {
  const action = stringField(input.action, "启停动作", /^(?:enable|disable)$/);
  const previous = await templateRecord(request, id, scope, input, { required: true });
  const target = versionOfHead(previous.flowTemplate);
  const before = activeState(previous.flowTemplate);
  const after = action === "enable" ? 1 : 0;
  return {
    target, method: scope.activationMethod, route: `${TEMPLATE}/${after ? "active" : "inactive"}`, params: { id },
    baseline: planEvidence(previous), diff: { before, after }, noChange: before === after,
    async verify() {
      const actual = activeState((await templateRecord(request, id, scope, target, { required: true })).flowTemplate);
      return check(actual === after, actual === after ? [] : ["intIsActive"], { expected: after, actual });
    },
  };
}

async function prepareDelete(request, scope, input, id) {
  if (scope.allowDelete !== true) throw new Error("当前应用没有开启审批模板删除");
  const data = await templateRecord(request, id, scope, input, { required: true });
  const target = versionOfHead(data.flowTemplate);
  const rows = await templateMatches(request, target.sn);
  const row = rows.find(value => String(value.id) === id);
  if (!row || ![0, "0"].includes(row.instanceNum) || activeState(data.flowTemplate) !== 0) throw new Error("仅可删除已停用且确认没有历史或在途实例的模板");
  owner(row, scope, true);
  return {
    target, method: "DELETE", route: `${TEMPLATE}/delete`, params: { id }, baseline: planEvidence([data, row]),
    diff: { instanceCount: 0, active: false, relationCleanup: "platform-not-verified" },
    async verify() {
      const remaining = (await templateMatches(request, target.sn)).some(value => String(value.id) === id);
      return check(!remaining, remaining ? ["templateExistence"] : [], { remaining });
    },
  };
}

function describeCanvasChanges(payload, changed, model, labels) {
  if (labels) {
    const edges = new Map(rowsOf(payload.flowTemplateSeq).map(row => [row.id, row.strName]));
    return sampleRows(changed, edgeId => ({ edgeId, label: nonSecretText(edges.get(edgeId), null) }));
  }
  const listeners = new Map(rowsOf(payload.flowTemplateUserTaskListen).map(row => [`${row.taskId}:${model.enumKey(row.type)}`, row]));
  return sampleRows(changed, ({ taskId, type }) => {
    const actual = listeners.get(`${taskId}:${type}`);
    return { taskId, type, callback: nonSecretText(actual?.rpcId, null) };
  });
}

async function prepareCanvas(request, scope, input, model, id) {
  const before = await templateRecord(request, id, scope, input, { mode: "export", required: true });
  const target = versionOfHead(before.flowTemplate);
  const patch = input.patch || input.action || input.canvasOperation;
  if (!["edge_labels", "drop_recall_listens"].includes(patch)) throw new Error("画布操作须为 edge_labels 或 drop_recall_listens");
  const lines = patch === "edge_labels";
  const result = lines
    ? model.patchEdgeLabels(before, input.labels)
    : model.patchDropRecallListens(before, input.rpcPath, input.taskIds);
  const changes = lines ? result.fixed : result.added;
  const skipped = (lines ? result.skipped : result.existed).length;
  const after = result.payload;
  const { bo, stats } = model.buildBo(after);
  return {
    target, method: "POST", route: `${TEMPLATE}/saveBo`, body: bo, baseline: planEvidence(before),
    diff: { patch, changed: changes.length, skipped, stats, details: describeCanvasChanges(after, changes, model, lines) },
    noChange: changes.length === 0,
    async verify() {
      const actual = await templateRecord(request, id, scope, target, { mode: "export", required: true });
      const fields = compareExport(after, actual);
      if (activeState(actual.flowTemplate) !== activeState(before.flowTemplate) && !fields.includes("intIsActive")) fields.push("intIsActive");
      return check(fields.length === 0, fields, { activationRequired: activeState(actual.flowTemplate) !== activeState(before.flowTemplate),
        readback: describeCanvasChanges(actual, changes, model, lines) });
    },
  };
}

function rpcPath(value) {
  const route = stringField(value, "RPC 路径", /^lb:\/\/[a-zA-Z0-9][a-zA-Z0-9-]*(?:\/[a-zA-Z0-9_.-]+)+$/);
  if (route.split("/").some(segment => segment === "." || segment === "..")) throw new Error("RPC 路径不能含相对路径段");
  return route;
}

function rpcTimestamp(timeZone) {
  const formatter = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  return formatter.format(new Date());
}

function rpcId() {
  return ((BigInt(Date.now()) << 22n) + BigInt(crypto.randomInt(2 ** 22))).toString();
}

async function prepareRpc(request, scope, input, model) {
  if (scope.allowRpcRegister !== true) throw new Error("当前应用没有开启 RPC 注册表写入");
  const { companyId, userNo, timeZone } = scope.rpcIdentity || {};
  stringField(companyId, "RPC 租户编号");
  stringField(userNo, "RPC 审计工号");
  stringField(timeZone, "RPC 时区", /^[A-Za-z/_+-]{2,64}$/);
  rpcTimestamp(timeZone);
  const code = stringField(input.code, "RPC 编码");
  const name = stringField(input.name, "RPC 名称", /^[^\u0000-\u001f\u007f]{1,120}$/);
  const route = rpcPath(input.path);
  const rows = await scanPages(request, `${RPC}/list`);
  if (rows.some(row => row.code === code || row.path === route)) throw new Error("已有相同 RPC 编码或路径，请查询并复用现有记录");
  const item = { companyId, createUserNo: userNo, updateUserNo: userNo, sysAppNo: scope.recordAppNo, code, name, path: route, type: { logicType: "enums", value: "挑选审批人", key: 5 }, description: input.description === undefined ? null : nonSecretText(input.description) };
  return {
    target: { code, path: route }, method: "POST", route: `${RPC}/save`, body: { flowRpc: item, params: [] },
    baseline: planEvidence(rows), diff: { code, name, type: 5, endpointRuntime: "unverified" },
    buildBody() {
      const timestamp = rpcTimestamp(timeZone);
      return { flowRpc: { ...item, id: rpcId(), createDateTime: timestamp, updateDateTime: timestamp }, params: [] };
    },
    async verify() {
      const matching = (await scanPages(request, `${RPC}/list`)).filter(row => row.code === code && row.path === route);
      const saved = matching[0];
      const fields = ["name", "companyId", "sysAppNo", ...(item.description === null ? [] : ["description"])];
      const verified = matching.length === 1 && Boolean(saved.id) && model.enumKey(saved.type) === 5 && fields.every(key => saved[key] === item[key]);
      return check(verified, verified ? [] : ["rpcRegistration"], { id: verified ? String(saved.id) : null, endpointRuntime: "unverified" });
    },
  };
}

async function prepareWrite(request, scope, input, root) {
  const model = require("../../lib/flow-template/model");
  if (input.operation === "import") return prepareImport(request, scope, input, root, model);
  if (input.operation === "rpc-register") return prepareRpc(request, scope, input, model);
  const id = await resolveTemplate(request, input, scope);
  if (input.operation === "update-params") return prepareParams(request, scope, input, root, model, id);
  if (input.operation === "activate") return prepareActivate(request, scope, input, id);
  if (input.operation === "delete") return prepareDelete(request, scope, input, id);
  return prepareCanvas(request, scope, input, model, id);
}

function createPlanStore(root) {
  const directory = () => resolveProjectPath(root, ".wl-skills/state/kit/flow");
  const file = hash => {
    stringField(hash, "计划哈希", HASH);
    return resolveProjectPath(root, `.wl-skills/state/kit/flow/${hash}.json`);
  };
  function read(hash) {
    const target = file(hash);
    try {
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) throw new Error("审批流计划记录类型异常");
      return JSON.parse(fs.readFileSync(target, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }
  return {
    read,
    create(record) {
      fs.mkdirSync(directory(), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file(record.planHash), JSON.stringify(record), { mode: 0o600, flag: "wx" });
    },
    save(record) { atomicWriteFile(file(record.planHash), JSON.stringify(record)); },
    list() {
      if (!fs.existsSync(directory())) return [];
      return fs.readdirSync(directory(), { withFileTypes: true })
        .filter(entry => entry.isFile() && HASH.test(entry.name.slice(0, -5)) && entry.name.endsWith(".json"))
        .map(entry => read(entry.name.slice(0, -5))).filter(Boolean);
    },
  };
}

function planStatus(record) {
  if (record.status === "running" && !processIsAlive(record.startedPid)) return "write-unknown";
  return record.status === "pending" && Date.now() > record.expiresAt ? "expired" : record.status;
}

function showPlan(record) {
  return {
    planHash: record.planHash,
    operation: record.operation,
    target: record.target,
    status: planStatus(record),
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    ...(record.verification ? { verification: record.verification } : {}),
  };
}

async function statusOperation(store, scopeHash, input, lock) {
  const action = input.action || "list";
  if (action === "list") {
    const entries = store.list().filter(record => record.scopeHash === scopeHash)
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(showPlan);
    return toolResult("已读取当前连接的审批流计划和结果。", { ok: true, state: "completed", count: entries.length, items: entries });
  }
  if (!["status", "cancel"].includes(action)) throw new Error("计划操作须为 list、status 或 cancel");
  return lock(async () => {
    const record = store.read(input.planHash);
    if (!record || record.scopeHash !== scopeHash) return blockedResult("计划不属于当前审批流连接，或记录不存在", "stale-plan");
    if (action === "cancel") {
      if (planStatus(record) !== "pending") return blockedResult("只有待确认的审批流计划可以取消");
      record.status = "cancelled";
      store.save(record);
    }
    return toolResult(action === "cancel" ? "审批流计划已取消。" : "已读取审批流计划状态。", { ok: true, state: "completed", ...showPlan(record) });
  });
}

function writeFingerprint(scopeHash, operation, prepared) {
  const { target, method, route, params, body, baseline } = prepared;
  rejectUnhashable(body);
  return createPlanHash("flow-template-write", { scopeHash, operation, target, method, route, params, body, baseline });
}

function writeAllowed(scope, input) {
  if (input.confirmApply !== undefined && typeof input.confirmApply !== "boolean") throw new Error("confirmApply 必须为布尔值");
  if (input.confirmApply !== true) return;
  if (scope.allowWrites !== true) throw new Error("当前审批流连接仅允许读取和预览；请由项目负责人显式开启写入");
  if (productionHint({ environment: scope.environment, gatewayPath: scope.baseUrl })) throw new Error("生产审批模板写入须走平台发布流程");
  stringField(input.planHash, "计划哈希", HASH);
}

async function probeOperation(request, scope, input) {
  const probes = input.probes || ["list"];
  if (!validProbes(probes)) {
    throw new Error("探测仅支持固定只读查询 list、detail、export、map、rpc-query");
  }
  const items = [];
  for (const mode of new Set(probes)) {
    try {
      await readOperation(request, scope, { ...input, operation: mode === "rpc-query" ? mode : "query", mode });
      items.push({ mode, state: "reachable" });
    } catch (error) { items.push({ mode, state: "unverified", message: nonSecretText(error.message) }); }
  }
  const passed = items.every(item => item.state === "reachable");
  return toolResult(passed ? "已探测审批流只读接口，运行态回调未执行。" : "部分审批流只读接口待核对。", {
    ok: passed, state: passed ? "completed" : "partial", count: items.length, items, callbackRuntime: "unverified",
  }, !passed);
}

function validProbes(probes) {
  return Array.isArray(probes) && probes.length > 0 && probes.length <= PROBE_MODES.length &&
    probes.every(mode => PROBE_MODES.includes(mode));
}

function finishPlan(store, record, result) {
  const facts = result.structuredContent;
  try {
    store.save(record);
    return { ...result, structuredContent: { ...facts, receiptSaved: true } };
  } catch {
    const unknown = facts.writeApplied === null;
    const state = unknown ? "write-unknown" : "receipt-unavailable";
    const message = unknown
      ? "平台写入结果未知，且本地审批流回执未能保存。请先查询平台状态。"
      : "平台接受了写入，本地审批流回执未能保存。请查看本次回读证据并查询平台现状，再决定下一步。";
    return blockedResult(message, state, { ...facts, ok: false, state, receiptSaved: false });
  }
}

async function applyPrepared(request, store, record, prepared) {
  const { planHash, target } = record;
  const resultBase = { planHash, target, operation: record.operation, mode: "apply" };
  const body = prepared.buildBody ? prepared.buildBody() : prepared.body;
  record.status = "running";
  record.startedPid = process.pid;
  try { store.save(record); } catch {
    return blockedResult("本地审批流运行记录无法保存，未向平台发送写入。", "blocked", { ...resultBase, writeApplied: false, receiptSaved: false });
  }
  try {
    await send(request, prepared.method, prepared.route, { params: prepared.params, body, write: true });
  } catch {
    record.status = "write-unknown";
    const unknown = blockedResult("平台写入结果未知。请先回查当前模板，避免重复写入。", "write-unknown", { ...resultBase, writeApplied: null, verification: { checked: false, passed: false } });
    return finishPlan(store, record, unknown);
  }
  let evidence;
  try { evidence = await prepared.verify(); } catch (error) { evidence = { verified: false, fields: [], error: nonSecretText(error.message) }; }
  const verification = { checked: !evidence.error, passed: evidence.verified, ...evidence };
  record.status = evidence.verified ? "verified" : "partial";
  record.verification = verification;
  const details = { ...resultBase, writeApplied: true, verification };
  const result = verification.passed
    ? completedResult("审批流配置已写入，目标字段回查一致。", { ...details, state: "verified" })
    : blockedResult("平台接受写入，但回查未证明预期结果。请按回执核对差异。", "partial", details);
  return finishPlan(store, record, result);
}

function validateScopeSelection(input, scope) {
  if (!isObject(input)) throw new Error("审批流工具输入须为 JSON 对象");
  if (input.environment && input.environment !== scope.environment) throw new Error("指定环境与已配置的审批流连接不一致");
  if (input.profile && input.profile !== scope.profile) throw new Error("指定平台版本与已配置的审批流连接不一致");
}

async function previewWrite(context, input) {
  const { request, scope, root, store, app, scopeHash } = context;
  const prepared = await prepareWrite(request, scope, input, root);
  if (prepared.noChange) return toolResult("目标已符合要求，本次无需写入。", { ok: true, state: "unchanged", mode: "preview", scope: app, target: prepared.target, diff: prepared.diff });
  const fingerprint = writeFingerprint(scopeHash, input.operation, prepared);
  const planHash = createPlanHash("flow-template-confirmation", { fingerprint, nonce: crypto.randomUUID() });
  const createdAt = Date.now();
  const record = { planHash, scopeHash, operation: input.operation, target: prepared.target, fingerprint, status: "pending", createdAt, expiresAt: createdAt + TTL };
  store.create(record);
  return previewResult("已生成审批流变更预览。请审核后用相同输入、planHash 和 confirmApply=true 提交。", record, {
    scope: app, target: prepared.target, operation: input.operation, diff: prepared.diff, expiresAt: record.expiresAt,
    writeEnabled: scope.allowWrites === true && !productionHint({ environment: scope.environment, gatewayPath: scope.baseUrl }),
  });
}

async function applyWrite(context, input) {
  const { request, scope, root, store, lock, scopeHash } = context;
  return lock(async () => {
    const record = store.read(input.planHash);
    if (!record || record.scopeHash !== scopeHash || record.operation !== input.operation || planStatus(record) !== "pending") {
      return blockedResult("计划已过期、已使用或不匹配当前环境与操作，请重新预览", "stale-plan");
    }
    let fresh;
    try { fresh = await prepareWrite(request, scope, input, root); }
    catch (error) { return blockedResult(nonSecretText(error.message), "stale-plan"); }
    if (fresh.noChange || planStatus(record) !== "pending" || writeFingerprint(scopeHash, input.operation, fresh) !== record.fingerprint) {
      return blockedResult("输入或平台状态已变化，本次零写入，请重新预览", "stale-plan");
    }
    return await applyPrepared(request, store, record, fresh);
  });
}

function createFlowService({ request, scope: rawScope, root = process.cwd(), planStore } = {}) {
  const scope = flowScope(rawScope);
  const requestFlow = request || makeTransport(scope);
  const app = publicScope(scope);
  const scopeHash = createPlanHash("flow-template-scope", {
    ...app, appHeader: scope.appNo, actor: scope.token ? digest(scope.token) : null,
    activationMethod: scope.activationMethod, rpcIdentity: scope.rpcIdentity,
  });
  const store = planStore || createPlanStore(root);
  // Covers concurrent Kit writers on this host. A platform CAS contract is needed for
  // competing UI or remote-host writers during the interval between recheck and write.
  const lock = callback => withFileLock(`flow-template:${scope.baseUrl}:${scope.recordAppNo}`, callback);
  const context = { request: requestFlow, scope, root, store, app, scopeHash, lock };
  return {
    async run(input = {}) {
      try {
        validateScopeSelection(input, scope);
        if (input.operation === PLAN_OPERATION) return await statusOperation(store, scopeHash, input, lock);
        if (input.operation === "probe") return await probeOperation(requestFlow, scope, input);
        if (QUERY_OPERATIONS.includes(input.operation)) {
          const data = await readOperation(requestFlow, scope, input);
          const items = Array.isArray(data?.records) ? data.records : [data];
          return toolResult("已读取指定应用的审批流信息。", { ok: true, state: "completed", scope: app, count: items.length, items, data });
        }
        if (!CHANGE_OPERATIONS.includes(input.operation)) throw new Error("未知的审批流操作");
        writeAllowed(scope, input);
        return input.confirmApply === true ? await applyWrite(context, input) : await previewWrite(context, input);
      } catch (error) { return blockedResult(nonSecretText(error.message, "审批流操作失败")); }
    },
  };
}

async function handleFlowTemplate(input, context = {}) {
  const root = path.resolve(context.root || process.env.WL_PROJECT_ROOT || process.cwd());
  try {
    const scope = context.scope || loadFlowConfig(root);
    return await createFlowService({ ...context, root, scope }).run(input);
  } catch (error) { return blockedResult(nonSecretText(error.message, "无法初始化审批流工具")); }
}

module.exports = { PROFILE, createFlowService, handleFlowTemplate };
