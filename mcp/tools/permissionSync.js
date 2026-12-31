"use strict";

const {
  queryRoleList,
  saveRole,
  queryAssignableMenus,
  saveRoleMenus,
  queryMenuChildren,
} = require("../api/roleApi");
const { saveMenu } = require("../api/menuApi");
const { resolveDomainId } = require("../menu/menu-support");
const { writeBlockReason } = require("../write-guard");
const { backendPlanHash } = require("../../lib/plan-hash");
const {
  blockedResult,
  completedResult,
  previewResult,
  toolResult,
  validatePlanHash,
} = require("../tool-result");

function pageRecords({ data }, complete = false) {
  const page = data?.page ?? data;
  const rows = Array.isArray(data) ? data : page?.records;
  if (!Array.isArray(rows) || rows.some(item => !item || typeof item !== "object" || Array.isArray(item))) {
    throw new Error("接口未返回有效 records 数组，无法确认现有数据。请检查接口响应后重试。");
  }
  if (complete && partialPage(page, rows.length)) {
    throw new Error("接口只返回了部分数据，无法确认完整范围，请核对分页后重试。");
  }
  return rows;
}

function partialPage(page, count) {
  return Number(page.pages) > 1 || Number(page.total) > count || Number(page.current) > 1;
}

async function existingRoles(config) {
  const query = await queryRoleList({ size: 999 }, config);
  if (!query.ok) throw new Error(`查询现有角色失败: ${query.error}`);
  const records = pageRecords(query, true);
  if (records.some(role => !role.code)) throw new Error("角色记录缺少 code，无法核对已有角色。");
  requireUnique(records, "code");
  return records.map(slimRole).sort((a, b) => String(a.code).localeCompare(String(b.code)));
}

async function resolvePermissionDomain(config) {
  const configured = config.menu?.domainId;
  if (configured && !String(configured).includes("domainId")) return String(configured);
  const resolved = await resolveDomainId(config);
  if (!resolved.ok) throw new Error(`未能自动获取 domainId：${resolved.error}`);
  return String(resolved.domainId);
}

function stableAssignableMenus(records) {
  return records
    .map((item) => ({
      id: item.id == null ? "" : String(item.id),
      parentId: item.parentId == null ? "" : String(item.parentId),
      menuName: item.menuName || "",
      permission: item.permission || "",
      path: item.path || "",
      type: item.type || "",
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function formatTable(rows, keys, headers, preview = false) {
  const successCount = rows.filter((row) => row.status.startsWith("✅")).length;
  const skipCount = rows.filter((row) => row.status.startsWith("⏭")).length;
  const lines = [
    preview ? `预览：待创建 ${rows.length - skipCount} 条，跳过 ${skipCount} 条，尚未写入`
      : `操作完成：成功 ${successCount} 条，跳过 ${skipCount} 条，失败 ${rows.length - successCount - skipCount} 条`, "",
    `| ${headers.join(" | ")} |`, `|${headers.map(() => "---").join("|")}|`,
  ];
  for (const row of rows) lines.push(`| ${keys.map((key) => row[key]).join(" | ")} |`);
  return lines.join("\n");
}

function slimRole(role) {
  return { id: role.id, roleName: role.roleName, code: role.code, sysAppNo: role.sysAppNo, roleDesc: role.roleDesc };
}

async function handleRoleQuery(args = {}, config) {
  const result = await queryRoleList(args, config);
  if (!result.ok) return blockedResult(`查询角色失败: ${result.error} (code: ${result.code})`, "query-failed", { mode: "query" });
  const page = result.data?.page ?? result.data;
  let roles;
  try {
    roles = pageRecords(result).map(slimRole);
    if (roles.some(role => !role.code || !role.roleName)) throw new Error("角色记录缺少 code 或 roleName，无法确认查询结果。");
  }
  catch (error) { return blockedResult(error.message, "query-failed", { mode: "query" }); }
  const text = formatRoleQuery(roles, page);
  return toolResult(text, { ok: true, state: "completed", mode: "query", count: roles.length, items: roles });
}

function formatRoleQuery(roles, page) {
  return roles.length === 0
    ? Number(page.total) > 0 ? "当前页没有角色，请核对分页范围。" : "✅ 角色查询成功，当前应用暂无角色数据"
    : `✅ 角色查询成功，当前页 ${roles.length} 条 / 共 ${page.total ?? roles.length} 条（current=${page.current ?? 1}, pages=${page.pages ?? 1}）\n\n${JSON.stringify(roles, null, 2)}`;
}

function validateRoleItems(items) {
  if (!Array.isArray(items) || items.length === 0) throw new Error("参数错误：items 必须是非空数组");
  const invalid = items.find((item) => !item.roleName || !item.code);
  if (invalid) throw new Error("roleName 与 code 必填");
  requireUnique(items, "code");
}

function requireUnique(items, key) {
  const values = items.map(item => String(item[key] ?? "").trim());
  if (values.includes("") || new Set(values).size !== items.length) throw new Error(`${key} 不能为空或重复，请核对所选对象。`);
}

function roleActions(items, existingCodes) {
  return items.map((item) => ({
    action: existingCodes.has(item.code) ? "skip" : "create",
    roleName: item.roleName,
    code: item.code,
    body: { roleName: item.roleName, code: item.code, configDesc: item.configDesc || "" },
  }));
}

async function buildRolePlan(args, config) {
  validateRoleItems(args.items);
  const remoteRoles = await existingRoles(config);
  const actions = roleActions(args.items, new Set(remoteRoles.map((role) => role.code)));
  const value = { schemaVersion: 1, sysAppNo: config.sysAppNo || "", items: args.items, remoteRoles };
  return creationPlan(value, actions, remoteRoles, "code", backendPlanHash("role-upsert", value, config));
}

function creationPlan(value, actions, existing, key, planHash) {
  const index = new Map(existing.map(item => [item[key], item]));
  const conflict = actions.find((item, i) => item.action === "skip" && !matchesCreation(value, key, item, index.get(item[key]), i));
  if (conflict) throw new Error(`已有记录 ${conflict[key]} 的名称、归属或字段与要求不一致，请核对后重新预览。`);
  return { ...value, actions, planHash, unchanged: actions.every(item => item.action === "skip") };
}

function creationPreview(plan, text) {
  const guidance = plan.unchanged ? "现有记录已符合要求，无需写入。" : "确认后携带相同 planHash 并传 confirmApply: true。";
  return previewResult(`${text}\n\nplanHash: ${plan.planHash}\n${guidance}`, plan, { actions: plan.actions, unchanged: plan.unchanged });
}

function formatRolePreview(plan) {
  const rows = plan.actions.map((action) => ({
    roleName: action.roleName, code: action.code,
    status: action.action === "skip" ? "⏭ 已存在（跳过）" : "待创建",
  }));
  return formatTable(rows, ["roleName", "code", "status"], ["角色名", "code", "状态"], true);
}

async function executeRolePlan(plan, config) {
  const results = [];
  for (const action of plan.actions) {
    if (action.action === "skip") {
      results.push({ roleName: action.roleName, code: action.code, status: "⏭ 已存在（跳过）", ok: true });
      continue;
    }
    const saved = await saveRole(action.body, config);
    results.push({ roleName: action.roleName, code: action.code,
      status: saved.ok ? "✅ 创建成功" : `❌ 失败: ${saved.error}`, ok: saved.ok });
  }
  return results;
}

async function handleRoleUpsert(args = {}, config) {
  try {
    validateRoleItems(args.items);
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: "preview" });
  }
  const earlyBlock = args.confirmApply === true ? writeBlockReason(config) : "";
  if (earlyBlock) return blockedResult(earlyBlock, "blocked", { mode: "apply" });
  let plan;
  try {
    plan = await buildRolePlan(args, config);
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: args.confirmApply === true ? "apply" : "preview" });
  }
  if (args.confirmApply !== true) return creationPreview(plan, formatRolePreview(plan));
  const stale = validatePlanHash(args, plan);
  if (stale) return stale;
  const results = await executeRolePlan(plan, config);
  const text = formatTable(results, ["roleName", "code", "status"], ["角色名", "code", "状态"]);
  return verifiedCreation(plan, results, text, () => existingRoles(config), "code");
}

function sameApplication(item, config) {
  return !item.sysAppNo || !config.sysAppNo || String(item.sysAppNo) === String(config.sysAppNo);
}

function matchesCreation(plan, key, item, actual, index) {
  if (!actual || actual.id == null || !String(actual.id).trim()) return false;
  if (!sameApplication(actual, plan)) return false;
  if (key === "code") return actual.roleName === item.roleName;
  if (actual.parentId != null && String(actual.parentId) !== String(plan.parentId)) return false;
  const requested = plan.items[index];
  return actual.menuName === item.menuName && ["icon", "orderNum", "useCache"].every(field =>
    requested[field] == null || String(actual[field]) === String(requested[field]));
}

async function verifiedCreation(plan, results, text, read, key) {
  const facts = { planHash: plan.planHash, results };
  if (!results.every(item => item.ok)) return partialResult(completedResult(text, facts));
  let verification;
  try {
    const rows = await read();
    requireUnique(rows, key);
    const index = new Map(rows.map(item => [item[key], item]));
    const mismatches = plan.actions.filter((item, i) => !matchesCreation(plan, key, item, index.get(item[key]), i)).map(item => item[key]);
    verification = { checked: true, passed: !mismatches.length, mismatches };
  } catch {
    verification = { checked: false, passed: false };
  }
  const detail = verification.checked ? "已回查，以下标识的对象缺失、归属或字段不一致：" + verification.mismatches.join("、") : "未取得完整回查结果";
  const message = verification.passed ? "已回查，标识与名称一致。" : `${detail}。请核对平台记录，勿重复提交。`;
  const response = completedResult(text + "\n\n" + message, { ...facts, verification });
  return verification.passed ? response : partialResult(response);
}

function partialResult(result) {
  return { ...result, isError: true, structuredContent: { ...result.structuredContent, ok: false, state: "partial" } };
}

function validateRoleAssignment(args) {
  if (!args.roleId) throw new Error("参数错误：roleId 必填");
  if (!Array.isArray(args.menuIds) || args.menuIds.length === 0) {
    throw new Error("参数错误：menuIds 必须是非空字符串数组");
  }
}

async function buildRoleAssignmentPlan(args, config) {
  validateRoleAssignment(args);
  const domainId = await resolvePermissionDomain(config);
  const query = await queryAssignableMenus(config, domainId);
  if (!query.ok) throw new Error(`查询可授权菜单失败: ${query.error}`);
  const assignableMenus = stableAssignableMenus(pageRecords(query, true));
  requireUnique(assignableMenus, "id");
  const ids = new Set(assignableMenus.map(item => item.id));
  if (args.menuIds.some(id => !id || id.includes(",") || !ids.has(id)) || new Set(args.menuIds).size !== args.menuIds.length) {
    throw new Error("菜单编号未知或重复，请先查询可授权菜单并核对完整保留集合。");
  }
  const matched = (await existingRoles(config)).filter(role => role.id != null && String(role.id) === args.roleId);
  if (matched.length !== 1) throw new Error("无法唯一确定目标角色，请先查询角色并核对编号。");
  if (!sameApplication(matched[0], config)) throw new Error("目标角色不属于当前应用，请先核对角色编号。");
  const value = { schemaVersion: 1, sysAppNo: config.sysAppNo || "", roleId: args.roleId, role: matched[0],
    domainId, menuIds: [...args.menuIds].sort(), assignableMenus, source: query.source };
  return { ...value, assignableSource: query.source, fallbackUsed: query.fallbackUsed,
    planHash: backendPlanHash("role-menu-assignment", value, config) };
}

async function handleRoleAssignMenus(args = {}, config) {
  try {
    validateRoleAssignment(args);
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: "preview" });
  }
  const earlyBlock = args.confirmFullReplace === true ? writeBlockReason(config) : "";
  if (earlyBlock) return blockedResult(earlyBlock, "blocked", { mode: "apply" });
  let plan;
  try {
    plan = await buildRoleAssignmentPlan(args, config);
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: args.confirmFullReplace === true ? "apply" : "preview" });
  }
  const preview = `角色授权全量覆盖预览：domainId=${plan.domainId}，roleId=${args.roleId}，菜单/动作 ${args.menuIds.length} 个\nplanHash: ${plan.planHash}\n确认 menuIds 为完整保留集合后，携带 planHash 并传 confirmFullReplace: true。`;
  if (args.confirmFullReplace !== true) return previewResult(preview, plan, {
    domainId: plan.domainId,
    source: plan.assignableSource,
    fallbackUsed: plan.fallbackUsed,
    menuIds: args.menuIds,
  });
  const stale = validatePlanHash(args, plan);
  if (stale) return stale;
  const saved = await saveRoleMenus({ domainId: plan.domainId, roleId: args.roleId, menuIds: plan.menuIds.join(",") }, config);
  if (!saved.ok) return blockedResult(`角色授权失败: ${saved.error} (code: ${saved.code})`, "apply-failed", { mode: "apply" });
  return completedResult(`已提交角色授权（domainId=${plan.domainId}，roleId=${args.roleId}，共 ${args.menuIds.length} 个菜单/动作）。当前接口不提供角色授权结果回读，请在平台核对实际授权集合。`, {
    verification: { checked: false, passed: false },
    planHash: plan.planHash,
    domainId: plan.domainId,
    source: plan.assignableSource,
    fallbackUsed: plan.fallbackUsed,
  });
}

async function handleAssignableMenusQuery(_args, config) {
  let domainId;
  try {
    domainId = await resolvePermissionDomain(config);
  } catch (error) {
    return blockedResult(error.message, "query-failed", { mode: "query" });
  }
  const result = await queryAssignableMenus(config, domainId);
  if (!result.ok) return blockedResult(`查询可授权菜单失败: ${result.error} (code: ${result.code})`, "query-failed", { mode: "query" });
  let records;
  try { records = pageRecords(result); }
  catch (error) { return blockedResult(error.message, "query-failed", { mode: "query" }); }
  const fallbackNote = result.fallbackUsed
    ? `\n\n⚠️ 主可授权菜单接口不可用，已回退到 domainId=${domainId} 的完整域菜单树。`
    : "";
  const text = records.length === 0
    ? `✅ 查询成功，当前无可授权菜单${fallbackNote}`
    : `✅ 可授权菜单查询成功，共 ${records.length} 条${fallbackNote}\n\n${JSON.stringify(records, null, 2)}`;
  return toolResult(text, { ok: true, state: "completed", mode: "query", domainId,
    source: result.source, fallbackUsed: result.fallbackUsed, count: records.length, items: records });
}

function slimAction(action) {
  return { id: action.id, menuName: action.menuName, permission: action.permission, orderNum: action.orderNum, icon: action.icon };
}

async function queryActions(menuId, config) {
  const result = await queryMenuChildren(menuId, config);
  if (!result.ok) throw new Error(`查询子菜单失败: ${result.error} (code: ${result.code})`);
  return pageRecords(result, true).filter((item) => item.type === "A");
}

async function handleActionQuery(args = {}, config) {
  if (!args.menuId) return blockedResult("参数错误：menuId 必填（页面菜单 id）", "blocked", { mode: "query" });
  try {
    const actions = (await queryActions(args.menuId, config)).map(slimAction);
    const text = actions.length === 0
      ? `✅ 查询成功，菜单 ${args.menuId} 下暂无动作（type=A）`
      : `✅ 动作查询成功，共 ${actions.length} 条\n\n${JSON.stringify(actions, null, 2)}`;
    return toolResult(text, { ok: true, state: "completed", mode: "query", count: actions.length, items: actions });
  } catch (error) {
    return blockedResult(error.message, "query-failed", { mode: "query" });
  }
}

function validateActionItems(args) {
  if (!args.parentId) throw new Error("参数错误：parentId 必填（页面菜单 id）");
  if (!Array.isArray(args.items) || args.items.length === 0) throw new Error("参数错误：items 必须是非空数组");
  if (args.items.some((item) => !item.menuName || !item.permission)) throw new Error("menuName 与 permission 必填");
  requireUnique(args.items, "permission");
}

function actionBody(item, parentId, config) {
  return { parentId, type: "A", menuName: item.menuName, permission: item.permission,
    icon: item.icon || "list", orderNum: item.orderNum == null ? 1 : item.orderNum,
    useCache: item.useCache == null ? 1 : item.useCache, sysAppNo: config.sysAppNo, intIsActive: 1 };
}

async function buildActionPlan(args, config) {
  validateActionItems(args);
  const remoteActions = await queryActions(args.parentId, config);
  requireUnique(remoteActions, "permission");
  const existing = new Set(remoteActions.map((item) => item.permission));
  const actions = args.items.map((item) => ({ action: existing.has(item.permission) ? "skip" : "create",
    menuName: item.menuName, permission: item.permission, body: actionBody(item, args.parentId, config) }));
  const value = { schemaVersion: 1, sysAppNo: config.sysAppNo || "", parentId: args.parentId, items: args.items, remoteActions };
  return creationPlan(value, actions, remoteActions, "permission", backendPlanHash("action-upsert", value, config));
}

function actionRows(actions, preview) {
  return actions.map((action) => ({ menuName: action.menuName, permission: action.permission,
    status: action.action === "skip" ? "⏭ 已存在（跳过）" : preview ? "待创建" : "" }));
}

async function executeActionPlan(plan, config) {
  const results = [];
  for (const action of plan.actions) {
    if (action.action === "skip") {
      results.push({ menuName: action.menuName, permission: action.permission, status: "⏭ 已存在（跳过）", ok: true });
      continue;
    }
    const saved = await saveMenu(action.body, config);
    const id = saved.data?.id || "?";
    results.push({ menuName: action.menuName, permission: action.permission,
      status: saved.ok ? `✅ 创建成功 (id=${id})` : `❌ 失败: ${saved.error}`, ok: saved.ok });
  }
  return results;
}

async function handleActionUpsert(args = {}, config) {
  try {
    validateActionItems(args);
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: "preview" });
  }
  const earlyBlock = args.confirmApply === true ? writeBlockReason(config) : "";
  if (earlyBlock) return blockedResult(earlyBlock, "blocked", { mode: "apply" });
  let plan;
  try {
    plan = await buildActionPlan(args, config);
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: args.confirmApply === true ? "apply" : "preview" });
  }
  if (args.confirmApply !== true) {
    const rows = actionRows(plan.actions, true);
    return creationPreview(plan, formatTable(rows, ["menuName", "permission", "status"], ["动作名", "权限码", "状态"], true));
  }
  const stale = validatePlanHash(args, plan);
  if (stale) return stale;
  const results = await executeActionPlan(plan, config);
  const text = formatTable(results, ["menuName", "permission", "status"], ["动作名", "权限码", "状态"]);
  return verifiedCreation(plan, results, text, () => queryActions(plan.parentId, config), "permission");
}

module.exports = {
  handleRoleQuery,
  handleRoleUpsert,
  handleRoleAssignMenus,
  handleAssignableMenusQuery,
  handleActionQuery,
  handleActionUpsert,
  _internal: { buildActionPlan, buildRoleAssignmentPlan, buildRolePlan },
};
