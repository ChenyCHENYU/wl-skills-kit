"use strict";

const fs = require("fs");
const path = require("path");
const {
  queryMenuTree,
  queryPermissionMenuTree,
  saveMenu,
  querySysDomainList,
  deleteMenu,
} = require("../api/menuApi");
const { writeBlockReason } = require("../write-guard");
const { backendPlanHash } = require("../../lib/plan-hash");
const {
  blockedResult,
  completedResult,
  previewResult,
  toolResult,
  validatePlanHash,
} = require("../tool-result");
const {
  buildMenuBody,
  checkedMenus,
  cleanCell,
  findExisting,
  findLatestReport,
  flattenMenus,
  getProjectRoot,
  getReportDirs,
  isDividerRow,
  locateAppDomain,
  normalizeTree,
  parseBoolean,
  parseReport,
  resolveDomainId,
  resolveReportPath,
  splitMarkdownRow,
} = require("../menu/menu-support");

const ORDER_ONLY_FIELDS = ["id", "sysAppNo", "menuName", "menuNameCode", "parentId", "type", "path", "icon", "orderNum", "useCache", "common", "hidden", "editMode", "component", "permission"];
const ORDER_NUMBER_FIELDS = new Set(["orderNum", "useCache", "common"]);
const ORDER_BOOLEAN_FIELDS = new Set(["hidden", "editMode"]);

async function resolveMenuDomain(config) {
  const configured = config.menu?.domainId;
  if (configured && !String(configured).includes("domainId")) return { ok: true, domainId: configured };
  const resolved = await resolveDomainId(config);
  return resolved.ok
    ? { ok: true, domainId: resolved.domainId }
    : { ok: false, error: resolved.error };
}

async function queryMenuState(config) {
  const domain = await resolveMenuDomain(config);
  if (!domain.ok) throw new Error(`未能自动获取 domainId：${domain.error}`);
  const query = await queryMenuTree(domain.domainId, config);
  if (!query.ok) throw new Error(`查询菜单树失败: ${query.error} (code: ${query.code})`);
  return { domainId: domain.domainId, tree: query.data, flatMenus: checkedMenus(query.data) };
}

function stableMenuSnapshot(tree) {
  return checkedMenus(tree)
    .map((menu) => ({
      id: stringValue(menu.id),
      parentId: stringValue(menu.parentId),
      sysAppNo: stringValue(menu.sysAppNo),
      menuName: stringValue(menu.menuName),
      menuNameCode: stringValue(menu.menuNameCode),
      permission: stringValue(menu.permission),
      path: stringValue(menu.path),
      component: stringValue(menu.component),
      type: stringValue(menu.type),
      orderNum: numberValue(menu.orderNum),
      useCache: numberValue(menu.useCache),
      common: numberValue(menu.common),
      hidden: orderBooleanFieldValue(menu.hidden),
      editMode: orderBooleanFieldValue(menu.editMode),
      icon: stringValue(menu.icon),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function stringValue(value) {
  return value == null ? "" : String(value);
}

function numberValue(value) {
  return value == null ? null : Number(value);
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (value != null && value !== "") return value;
  }
  return "";
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

async function handleDomainQuery(config) {
  try {
    const result = await querySysDomainList(config);
    if (!result.ok) {
      return blockedResult(
        `查询应用域列表失败: ${result.error} (code: ${result.code})`,
        "query-failed",
        { mode: "query" },
      );
    }
    const records = result.data || [];
    const items = records.map((d) => ({
      id: d.id,
      name: d.name,
      code: d.code,
      description: d.description || "",
    }));
    const text =
      items.length === 0
        ? "✅ 应用域查询成功，当前无应用域数据"
        : `✅ 应用域查询成功（共 ${items.length} 个）\n\n${items
            .map((d) => `${d.name} (code=${d.code}, domainId=${d.id})`)
            .join("\n")}`;
    return toolResult(text, {
      ok: true,
      state: "completed",
      mode: "query",
      count: items.length,
      items,
    });
  } catch (error) {
    return blockedResult(error.message, "query-failed", { mode: "query" });
  }
}

/**
 * 删除菜单（敏感操作：默认预览，确认后执行）。
 *
 * 参数：
 *   menuIds: string[]           要删除的菜单 ID 列表
 *   confirmApply?: boolean      默认 false（只预览），传 true 才执行
 *   cascadeChildren?: boolean   默认 true（递归删除子菜单），传 false 则只删指定 ID（有子节点时后端会报错）
 *   planHash?: string           confirmApply=true 时必须传预览返回的 planHash
 *
 * 安全机制：
 *   ① 默认只预览，列出会删除的完整范围（含子节点）
 *   ② 确认需传 confirmApply:true + 正确 planHash
 *   ③ 生产环境（allowProductionWrites:false）阻断删除
 *   ④ 自底向上逐个删除（后端不级联）
 */
async function handleMenuDelete(args, config) {
  const { menuIds } = args;
  if (!Array.isArray(menuIds) || menuIds.length === 0) {
    return blockedResult("参数错误：menuIds 必须是非空数组（要删除的菜单 ID）", "blocked", { mode: "delete" });
  }
  const cascade = args.cascadeChildren !== false;

  let plan;
  try {
    const state = await queryMenuState(config);
    const items = deletionOrder(menuIds, state.flatMenus, cascade);
    const value = { schemaVersion: 1, domainId: String(state.domainId), mode: "delete", cascade, items };
    plan = { ...value, planHash: backendPlanHash("menu-delete", value, config) };
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: args.confirmApply === true ? "apply" : "preview" });
  }
  const toDelete = plan.items;
  // ④ 未确认 → 只预览
  if (args.confirmApply !== true) {
    const lines = [
      `⚠️ 菜单删除预览：共 ${toDelete.length} 个菜单将被删除（cascadeChildren=${cascade}）。`,
      `planHash: ${plan.planHash}`,
      "确认无误后，携带相同 planHash 并传 confirmApply: true 才会真正执行删除。",
      "",
      "| 菜单名 | ID | 类型 | path |",
      "|---|---|---|---|",
    ];
    for (const d of toDelete) lines.push(`| ${d.menuName} | ${d.id} | ${d.type} | ${d.path} |`);
    return previewResult(lines.join("\n"), plan, { actions: plan.items, count: toDelete.length });
  }

  // ⑤ 确认 → 校验 planHash + 写保护
  const stale = validatePlanHash(args, plan);
  if (stale) return stale;
  const blocked = writeBlockReason(config);
  if (blocked) return blockedResult(blocked, "blocked", { mode: "delete" });

  return executeDeletion(plan, config);
}

function deletionOrder(ids, menus, cascade) {
  const byId = new Map(menus.map(menu => [String(menu.id), menu]));
  const children = new Map();
  for (const menu of menus) {
    const parent = stringValue(menu.parentId);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(String(menu.id));
  }
  const ordered = [];
  const done = new Set();
  const requested = new Set(ids.map(String));
  const active = new Set();
  function visit(id) {
    if (done.has(id)) return;
    const menu = byId.get(id);
    if (!menu) throw new Error(`未找到菜单 ${id}，请重新查询菜单树并核对编号。`);
    if (active.has(id)) throw new Error("菜单存在循环引用，无法确认删除顺序。");
    active.add(id);
    for (const child of children.get(id) || []) {
      if (!cascade && !requested.has(child)) throw new Error("选定菜单仍有未选子菜单，请先核对删除范围。");
      visit(child);
    }
    active.delete(id);
    done.add(id);
    ordered.push({ id: menu.id, parentId: menu.parentId, menuName: menu.menuName, type: menu.type, path: menu.path || "" });
  }
  for (const id of requested) visit(id);
  return ordered;
}

async function verifyDeletion(plan, config) {
  try {
    const fresh = await queryMenuState(config);
    if (String(fresh.domainId) !== plan.domainId) throw new Error("回查应用域已变化");
    const remaining = new Set(fresh.flatMenus.map(item => String(item.id)));
    const found = plan.items.map(item => item.id).filter(id => remaining.has(String(id)));
    return { checked: true, passed: !found.length, remaining: found };
  } catch {
    return { checked: false, passed: false };
  }
}

async function attemptDeletion(id, config) {
  try { return (await deleteMenu(id, config)).ok === true; }
  catch { return false; }
}

async function executeDeletion(plan, config) {
  const blocked = new Set();
  const rows = [];
  for (const item of plan.items) {
    const skipped = blocked.has(String(item.id));
    const ok = !skipped && await attemptDeletion(item.id, config);
    if (!ok) blocked.add(stringValue(item.parentId));
    rows.push({ action: "删除", menuName: item.menuName, id: item.id, ok, skipped,
      status: skipped ? "跳过，子菜单删除失败" : ok ? "删除请求成功" : "删除失败，请核对当前菜单树" });
  }
  return deletionResult(plan, rows, config);
}

async function deletionResult(plan, rows, config) {
  const count = rows.filter(row => row.ok).length;
  const verification = count ? await verifyDeletion(plan, config) : { checked: false, passed: false };
  const ok = count === rows.length && verification.passed;
  const state = ok ? "completed" : count ? "partial" : "apply-failed";
  const reason = ok ? "已回查确认删除。" : "删除未全部确认，请重新查询菜单树并核对剩余项。";
  return toolResult(`${formatMenuRows(rows)}\n${reason}`, {
    ok, state, mode: "apply", planHash: plan.planHash, count, verification, results: rows,
  }, !ok);
}

async function handleMenuQuery(config) {
  try {
    const state = await queryMenuState(config);
    const tree = normalizeTree(state.tree);
    const text = tree.length === 0
      ? `✅ 菜单树查询成功，当前应用域（domainId=${state.domainId}）暂无菜单数据`
      : `✅ 菜单树查询成功（domainId=${state.domainId}）\n\n${JSON.stringify(state.tree, null, 2)}`;
    return toolResult(text, {
      ok: true, state: "completed", mode: "query", domainId: String(state.domainId), count: tree.length, items: tree,
    });
  } catch (error) {
    return blockedResult(error.message, "query-failed", { mode: "query" });
  }
}

function directMenuPlan(args, config, menuState) {
  const existing = new Set(menuState.flatMenus.map(menu => String(menu.id)));
  const ids = args.items.filter(item => item.id != null).map(item => String(item.id));
  if (new Set(ids).size !== ids.length) throw new Error("不能重复提交同一菜单编号。");
  if (args.items.some(item => item.type === "A")) throw new Error("动作按钮请使用 wls_action_upsert，按父菜单和权限码单独核对。");
  if (args.orderOnly !== true && args.items.some(item => item.id != null && !existing.has(String(item.id)))) {
    throw new Error("存在未查到的菜单编号，请重新查询当前应用域的菜单。");
  }
  const value = {
    schemaVersion: 1,
    sysAppNo: config.sysAppNo || "",
    domainId: String(menuState.domainId),
    items: args.items,
    remoteTree: stableMenuSnapshot(menuState.tree),
    ...(args.orderOnly === true ? orderOnlyPlan(args.items, menuState.flatMenus) : {}),
  };
  return {
    ...value,
    planHash: backendPlanHash("menu-upsert", value, config),
    actions: (value.effectiveItems || args.items).map((item) => ({
      action: item.id ? "update" : "create",
      menuName: item.menuName || "(未命名)",
      id: item.id || "",
      ...(args.orderOnly === true ? { orderNum: item.orderNum } : {}),
    })),
  };
}

function orderOnlyInputError(items) {
  const ids = new Set();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return "仅排序 items 必须为对象";
    if (Object.keys(item).some(key => !["id", "orderNum"].includes(key))) return "仅排序只允许 id、orderNum；禁止借排序修改路径/父级/名称/权限等字段";
    if (!["string", "number"].includes(typeof item.id) || !String(item.id).trim() || !Number.isInteger(item.orderNum)) return "仅排序需要已有 id 和整数 orderNum";
    if (ids.has(String(item.id))) return "仅排序不能重复提交同一菜单 id";
    ids.add(String(item.id));
  }
  return null;
}

function orderOnlyPlan(items, menus) {
  const byId = new Map(menus.map(menu => [String(menu.id), menu]));
  const expectedItems = [];
  const effectiveItems = [];
  for (const item of items) {
    const existing = byId.get(String(item.id));
    if (!existing) throw new Error(`仅排序拒绝新增/未知菜单：${item.id}`);
    const desired = { ...orderProtectedFields(existing), orderNum: item.orderNum };
    expectedItems.push(desired);
    if (numberValue(existing.orderNum) !== item.orderNum) effectiveItems.push(desired);
  }
  return { orderOnly: true, expectedItems, effectiveItems };
}

function orderProtectedFields(menu) {
  return Object.fromEntries(ORDER_ONLY_FIELDS.filter(key => Object.hasOwn(menu, key)).map(key => [key, menu[key]]));
}

function orderSiblingBaseline(plan, menus) {
  const parentIds = new Set(plan.effectiveItems.map(menu => stringValue(menu.parentId)));
  const submitted = new Set(plan.expectedItems.map(menu => stringValue(menu.id)));
  const scope = { parentIds, submitted };
  return { ...scope, rows: orderSiblings(menus, scope).map(orderProtectedFields) };
}

function orderSiblings(menus, scope) {
  return menus.filter(menu => menu.id != null && scope.parentIds.has(stringValue(menu.parentId)) && !scope.submitted.has(stringValue(menu.id)));
}

async function buildDirectMenuPlan(args, config) {
  if (!Array.isArray(args.items) || args.items.length === 0) throw new Error("参数错误：items 必须是非空数组");
  const menuState = await queryMenuState(config);
  const plan = directMenuPlan(args, config, menuState);
  // 只为确认后的真实写入保留同组读取证据，预览及 planHash 结构保持兼容。
  if (args.confirmApply === true && plan.effectiveItems?.length) plan.siblingBaseline = orderSiblingBaseline(plan, menuState.flatMenus);
  return plan;
}

function formatDirectMenuPreview(plan) {
  return [
    `菜单写入预览：共 ${plan.actions.length} 条，本次零写入。`,
    `planHash: ${plan.planHash}`,
    plan.actions.length ? "确认后携带相同 planHash 并传 confirmApply: true。" : "菜单顺序已符合要求，无需提交。",
    "",
    JSON.stringify(plan.actions, null, 2),
  ].join("\n");
}

async function saveMenuRow(item, config) {
  const action = item.id ? "更新" : "新增";
  const result = await saveMenu(item, config);
  const savedData = Object(result.data);
  const savedId = firstNonEmpty(savedData.id, item.id, "(新增)");
  return {
    action,
    menuName: firstNonEmpty(item.menuName, "(未命名)"),
    id: savedId,
    parentId: firstNonEmpty(item.parentId, savedData.parentId),
    path: firstNonEmpty(item.path, savedData.path),
    type: firstNonEmpty(item.type, savedData.type),
    permission: firstDefined(savedData.permission, item.permission, ""),
    ok: result.ok,
    status: result.ok ? "✅ 成功" : `❌ 失败: ${result.error}`,
  };
}

async function verifyOrderOnly(plan, config) {
  if (!plan.orderOnly) return null;
  if (plan.effectiveItems.length === 0) return { checked: true, mismatches: [], passed: true };
  try {
    const current = await queryMenuState(config);
    const byId = new Map(current.flatMenus.map(menu => [String(menu.id), menu]));
    const differences = plan.expectedItems.map(item => ({ id: item.id, fields: orderRowDifferences(item, byId.get(String(item.id))) })).filter(item => item.fields.length);
    const mismatches = differences.map(item => item.id);
    const untargetedDrift = orderSiblingDrift(plan.siblingBaseline, current.flatMenus, byId);
    return { checked: true, mismatches, passed: !mismatches.length && !untargetedDrift.length,
      ...(differences.length ? { differences } : {}), checkedParentIds: [...plan.siblingBaseline.parentIds], ...(untargetedDrift.length ? { untargetedDrift } : {}) };
  } catch {
    return { checked: false, passed: false, mismatches: [], reason: "菜单排序写入后的实际数据回查失败，不宣称排序已生效" };
  }
}

function orderSiblingDrift(baseline, menus, byId) {
  const beforeIds = new Set(baseline.rows.map(menu => stringValue(menu.id)));
  const drift = [];
  for (const before of baseline.rows) {
    const after = byId.get(stringValue(before.id));
    const fields = orderRowDifferences(before, after);
    if (!fields.length) continue;
    const evidence = { id: before.id, parentId: stringValue(before.parentId) };
    drift.push(after ? { ...evidence, kind: "changed", fields } : { ...evidence, kind: "missing" });
  }
  for (const menu of orderSiblings(menus, baseline)) {
    if (!beforeIds.has(stringValue(menu.id))) drift.push({ id: menu.id, parentId: stringValue(menu.parentId), kind: "appeared" });
  }
  return drift;
}

function orderRowDifferences(expected, actual) {
  if (!actual) return ["id"];
  return ORDER_ONLY_FIELDS.filter(key => orderFieldValue(key, expected[key]) !== orderFieldValue(key, actual[key]));
}

function orderFieldValue(key, value) {
  if (ORDER_BOOLEAN_FIELDS.has(key)) return orderBooleanFieldValue(value);
  if (!ORDER_NUMBER_FIELDS.has(key)) return stringValue(value);
  if (value == null || value === "") return null;
  const number = numberValue(value);
  return Number.isFinite(number) ? number : value;
}

function orderBooleanFieldValue(value) {
  if (value == null || value === "") return null;
  if ([true, 1, "1", "true"].includes(value)) return true;
  if ([false, 0, "0", "false"].includes(value)) return false;
  return value;
}

function orderVerificationAppendix(verification) {
  if (!verification || verification.passed) return "";
  if (!verification.checked) return `\n\n⚠️ ${verification.reason}`;
  const differences = (verification.differences || []).map(item => `${item.id}（${item.fields.join("、")}）`).join("、");
  const messages = [];
  if (differences) messages.push(`菜单排序回查发现字段异常：${differences}。请核对实际记录。`);
  if (verification.untargetedDrift?.length) messages.push(untargetedDriftText(verification.untargetedDrift));
  return messages.map(message => `\n\n⚠️ ${message}`).join("");
}

function untargetedDriftText(drift) {
  const labels = { appeared: "出现", missing: "未查到", changed: "字段变化" };
  const details = drift.map(item => `${item.id}（${labels[item.kind]}${item.fields ? `：${item.fields.join("、")}` : ""}；父级 ${item.parentId || "根"}）`).join("、");
  return `排序前后发现同组未提交菜单变化：${details}。变化原因尚未确认。`;
}

// Permission-tree membership proves visibility only. Confirm the submitted
// fields in the exact domain, including when the save endpoint returns no ID.
async function verifyMenuFields(plan, rows, config) {
  if (!rows.every(row => row.ok)) return { checked: false, passed: false, reason: "有请求失败或跳过，未确认整批结果" };
  try {
    const result = await queryMenuTree(plan.domainId, config);
    if (!result.ok) throw new Error("菜单回查未成功");
    const current = checkedMenus(result.data);
    const existing = new Set(plan.remoteTree.map(row => row.id));
    const byId = new Map(current.map(menu => [String(menu.id), menu]));
    const created = current.filter(menu => !existing.has(String(menu.id)));
    const seen = new Set();
    const differences = [];
    for (const row of rows) {
      const fields = savedMenuDifferences(row, { byId, existing, created, seen });
      if (fields.length) differences.push({ id: row.id, fields });
    }
    return { checked: true, passed: differences.length === 0, differences };
  } catch {
    return { checked: false, passed: false, reason: "未取得完整的应用域菜单树" };
  }
}

function savedMenuDifferences(row, { byId, existing, created, seen }) {
  const expected = row.item;
  const match = row.id === "(新增)" ? created.filter(menu => menuIdentity(menu) === menuIdentity(expected))
    : [byId.get(String(row.id))];
  if (match.length !== 1 || !match[0]) return ["id"];
  const [actual] = match;
  const id = String(actual.id);
  if (seen.has(id) || (expected.id == null && existing.has(id))) return ["id"];
  seen.add(id);
  row.id = actual.id;
  return ORDER_ONLY_FIELDS.filter(key => expected[key] !== undefined && orderFieldValue(key, expected[key]) !== orderFieldValue(key, actual[key]));
}

function fieldsAppendix(verification) {
  if (verification.passed) return "\n\n✅ 已回查应用域菜单，提交字段与实际记录一致。";
  const issue = verification.checked
    ? verification.differences.map(row => row.id + "（" + row.fields.join("、") + "）").join("、")
    : verification.reason;
  return "\n\n⚠️ 菜单结果未确认，" + issue + "。请核对实际记录，勿重复提交。";
}

function visibilityCandidate(row) {
  return row.ok && row.type !== "A";
}

function menuIdentity(menu) {
  return `${menu.parentId || ""}\u0000${menu.path || ""}\u0000${menu.menuName || ""}`;
}

async function verifyPermissionTreeVisibility(rows, config) {
  const candidates = rows.filter(visibilityCandidate);
  if (candidates.length === 0) {
    return { checked: true, visibleCount: 0, missingCount: 0, missing: [] };
  }
  const result = await queryPermissionMenuTree(config);
  if (!result.ok) {
    return {
      checked: false,
      visibleCount: 0,
      missingCount: 0,
      missing: [],
      error: `${result.error} (code: ${result.code})`,
    };
  }
  let visibleMenus;
  try { visibleMenus = checkedMenus(result.data); }
  catch (error) { return { checked: false, error: error.message }; }
  const visibleIds = new Set(visibleMenus.map((menu) => String(menu.id || "")).filter(Boolean));
  const visibleIdentities = new Set(visibleMenus.map(menuIdentity));
  const missing = candidates
    .filter((row) => {
      const concreteId = row.id && row.id !== "(新增)" ? String(row.id) : "";
      return concreteId
        ? !visibleIds.has(concreteId)
        : !visibleIdentities.has(menuIdentity(row));
    })
    .map((row) => ({
      id: row.id,
      menuName: row.menuName,
      path: row.path,
      permission: row.permission || "",
    }));
  return {
    checked: true,
    visibleCount: candidates.length - missing.length,
    missingCount: missing.length,
    missing,
  };
}

function visibilityAppendix(visibility) {
  if (!visibility.checked) {
    return `\n\n⚠️ 当前用户权限树可见性回查失败：${visibility.error}。请勿据此认定页面可见。`;
  }
  if (visibility.missingCount === 0) {
    return `\n\n✅ 当前用户权限树可见性回查通过（${visibility.visibleCount} 条）。`;
  }
  const details = visibility.missing
    .map((item) => `${item.menuName}(id=${item.id}, path=${item.path}, permission=${item.permission || "<空>"})`)
    .join("、");
  return `\n\n⚠️ 有 ${visibility.missingCount} 条未出现在当前用户权限树：${details}。` +
    "permission 是可见性过滤条件；请先核对当前账号和预期授权范围。";
}

function visibilityWarnings(visibility) {
  if (!visibility.checked) {
    return [{ code: "MENU_VISIBILITY_UNVERIFIED", message: visibility.error }];
  }
  return visibility.missingCount > 0
    ? [{ code: "MENU_NOT_VISIBLE", message: "当前用户权限树不可见", items: visibility.missing }]
    : [];
}

function formatMenuRows(rows) {
  const successCount = rows.filter((row) => row.ok).length;
  const skipped = rows.filter(row => row.skipped).length;
  const lines = [
    `菜单操作结果：请求成功 ${successCount} 条，失败 ${rows.length - successCount - skipped} 条，跳过 ${skipped} 条`, "",
    "| 操作 | 菜单名 | ID | 状态 |", "|---|---|---|---|",
  ];
  for (const row of rows) lines.push(`| ${row.action} | ${row.menuName} | ${row.id} | ${row.status} |`);
  return lines.join("\n");
}

function directMenuPreflight(args, config) {
  if (!Array.isArray(args.items) || args.items.length === 0) {
    return blockedResult("参数错误：items 必须是非空数组", "blocked", { mode: "preview" });
  }
  const invalidOrder = args.orderOnly === true ? orderOnlyInputError(args.items) : null;
  if (invalidOrder) return blockedResult(invalidOrder, "blocked", { mode: args.confirmApply === true ? "apply" : "preview" });
  if (args.confirmApply !== true) return null;
  const blocked = writeBlockReason(config);
  return blocked
    ? blockedResult(blocked, "blocked", { mode: "apply" })
    : null;
}

async function handleMenuUpsert(args = {}, config) {
  const preflight = directMenuPreflight(args, config);
  if (preflight) return preflight;
  let plan;
  try {
    plan = await buildDirectMenuPlan(args, config);
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: args.confirmApply === true ? "apply" : "preview" });
  }
  if (args.confirmApply !== true) {
    return previewResult(formatDirectMenuPreview(plan), plan, { actions: plan.actions });
  }
  const stale = validatePlanHash(args, plan);
  if (stale) return stale;
  const rows = [];
  for (const item of plan.effectiveItems || args.items) rows.push(await saveMenuRow(item, config));
  if (!plan.orderOnly) {
    const entries = rows.map((row, i) => ({ ...row, item: plan.items[i] }));
    return completeMenuWrite(plan, entries, config, formatMenuRows(rows));
  }
  return completeDirectMenu(plan, rows, config);
}

async function completeDirectMenu(plan, rows, config) {
  const orderVerification = await verifyOrderOnly(plan, config);
  const ok = rows.every((row) => row.ok) && (!orderVerification || orderVerification.passed);
  const visibility = await verifyPermissionTreeVisibility(rows, config);
  const result = completedResult(`${formatMenuRows(rows)}${orderVerificationAppendix(orderVerification)}${visibilityAppendix(visibility)}`, {
    planHash: plan.planHash,
    results: rows,
    visibility,
    warnings: visibilityWarnings(visibility),
    ...(orderVerification ? { orderVerification } : {}),
  });
  return ok ? result : { ...result, isError: true, structuredContent: { ...result.structuredContent, ok: false, state: "partial" } };
}

async function completeMenuWrite(plan, rows, config, text, extra = {}) {
  const verification = await verifyMenuFields(plan, rows, config);
  const visibility = await verifyPermissionTreeVisibility(rows.map(row => ({
    ...row.item, id: row.id, permission: row.permission, ok: row.ok,
  })), config);
  const ok = verification.passed;
  const visibleText = rows.some(row => row.ok) ? visibilityAppendix(visibility) : "";
  return toolResult(text + fieldsAppendix(verification) + visibleText, {
    ok, state: ok ? "completed" : "partial", mode: "apply", planHash: plan.planHash, ...extra,
    results: rows, verification, visibility, warnings: visibilityWarnings(visibility),
  }, !ok);
}

function reportParentId(config) {
  return config.menu?.parentMenuId || config.parentMenuId || "";
}

function validateReportInputs(config, reportPath, parsed) {
  const parentId = reportParentId(config);
  if (!parentId || String(parentId).includes("parentMenuId")) {
    throw new Error("请先在 .wl-skills/skills/sync/env.local.json 填写 menu.parentMenuId");
  }
  if (!config.sysAppNo) throw new Error("请先在 .wl-skills/skills/sync/env.local.json 填写 sysAppNo");
  if (!reportPath) throw new Error("未找到 SYS_MENU_INFO*.md，请传 reportPath 或先生成 .wl-skills/reports/SYS_MENU_INFO.md");
  if (parsed.dirs.length === 0 && parsed.pages.length === 0) {
    throw new Error(`未从报告解析到菜单数据：${path.relative(getProjectRoot(), reportPath)}`);
  }
  if (new Set(parsed.dirs.map(item => item.menuName)).size !== parsed.dirs.length) throw new Error("一级目录名称重复，请先明确每个子菜单的归属。");
  return parentId;
}

function reportPlanRows(parsed, config, parentId, flatMenus) {
  const parent = flatMenus.find((item) => String(item.id) === String(parentId)) || {};
  const parentCode = parent.menuNameCode || parent.nameCode || "";
  const dirIds = new Map();
  const rows = [];
  for (let index = 0; index < parsed.dirs.length; index += 1) {
    const item = parsed.dirs[index];
    const body = buildMenuBody(item, config, parentId, parentCode, item.orderNum || index + 1);
    const existing = findExisting(flatMenus, body);
    if (existing) body.id = existing.id;
    dirIds.set(item.menuName, { id: existing?.id || `[pending:${item.path}]`, code: body.menuNameCode });
    rows.push({ action: existing ? "update" : "create", item: body });
  }
  appendPagePlanRows({ rows, pages: parsed.pages, config, rootParentId: parentId, parentCode, dirIds, flatMenus });
  return rows;
}

function appendPagePlanRows(context) {
  const { rows, pages, config, rootParentId, parentCode, dirIds, flatMenus } = context;
  for (let index = 0; index < pages.length; index += 1) {
    const item = pages[index];
    const directory = dirIds.get(item.parentMenuName);
    if (item.parentMenuName && !directory) throw new Error("报告中的子菜单找不到对应的一级目录，请核对目录名称。");
    const body = buildMenuBody(item, config, directory?.id || rootParentId, directory?.code || parentCode, index + 1);
    const existing = findExisting(flatMenus, body);
    if (existing) body.id = existing.id;
    rows.push({ action: existing ? "update" : "create", item: body, parentMenuName: item.parentMenuName });
  }
}

async function buildReportPlan(args, config) {
  const reportPath = resolveReportPath(args.reportPath);
  const parsed = reportPath ? parseReport(fs.readFileSync(reportPath, "utf8")) : { dirs: [], pages: [] };
  const parentId = validateReportInputs(config, reportPath, parsed);
  const menuState = await queryMenuState(config);
  const rows = reportPlanRows(parsed, config, parentId, menuState.flatMenus);
  const rel = path.relative(getProjectRoot(), reportPath).replace(/\\/g, "/");
  const value = { schemaVersion: 1, sysAppNo: config.sysAppNo, domainId: String(menuState.domainId), parentId: String(parentId), reportPath: rel, parsed, remoteTree: stableMenuSnapshot(menuState.tree) };
  return { ...value, planHash: backendPlanHash("menu-report-sync", value, config), rows, parsed, menuState };
}

async function saveDirectoryPlans(plan, config, rows) {
  const dirIds = new Map();
  for (const entry of plan.rows.filter((row) => row.item.type === "M")) {
    const saved = await saveMenu(entry.item, config);
    const savedData = Object(saved.data);
    const id = firstNonEmpty(savedData.id, entry.item.id);
    if (saved.ok && id && (!entry.item.id || String(id) === String(entry.item.id))) dirIds.set(entry.item.menuName, id);
    rows.push({ ...entry, id: firstNonEmpty(id, "(新增)"),
      permission: firstDefined(savedData.permission, entry.item.permission, ""),
      ok: saved.ok, status: saved.ok ? "✅ 成功" : `❌ ${saved.error}` });
  }
  return dirIds;
}

async function savePagePlans(plan, config, dirIds, rows) {
  for (const entry of plan.rows.filter((row) => row.item.type === "C")) {
    const item = { ...entry.item };
    if (entry.parentMenuName && !dirIds.has(entry.parentMenuName)) {
      rows.push({ ...entry, ok: false, skipped: true, status: "跳过，未确认父目录编号" });
      continue;
    }
    if (entry.parentMenuName) item.parentId = dirIds.get(entry.parentMenuName);
    const saved = await saveMenu(item, config);
    const savedData = Object(saved.data);
    rows.push({ ...entry, item, id: firstNonEmpty(savedData.id, item.id, "(新增)"),
      permission: firstDefined(savedData.permission, item.permission, ""),
      ok: saved.ok, status: saved.ok ? "✅ 成功" : `❌ ${saved.error}` });
  }
}

function formatReportRows(plan, rows, mode) {
  const lines = [
    `${mode === "apply" ? "📋" : "🔍"} SYS_MENU_INFO ${mode === "apply" ? "同步结果" : "同步预览"}：${plan.reportPath}`,
    "", `- 一级目录：${plan.parsed.dirs.length}`, `- 二级菜单：${plan.parsed.pages.length}`,
    `- planHash：${plan.planHash}`, "", "| 操作 | 类型 | 菜单名 | path | parentId | 状态 |",
    "|---|---|---|---|---|---|",
  ];
  for (const row of rows) lines.push(`| ${row.action} | ${row.item.type} | ${row.item.menuName} | ${row.item.path} | ${row.item.parentId} | ${row.status || "预览"} |`);
  return lines.join("\n");
}

async function handleMenuSyncFromReport(args = {}, config) {
  const earlyBlock = args.confirmApply === true ? writeBlockReason(config) : "";
  if (earlyBlock) return blockedResult(earlyBlock, "blocked", { mode: "apply" });
  let plan;
  try {
    plan = await buildReportPlan(args, config);
  } catch (error) {
    return blockedResult(error.message, "blocked", { mode: args.confirmApply === true ? "apply" : "preview" });
  }
  if (args.confirmApply !== true || args.dryRun === true) {
    return previewResult(formatReportRows(plan, plan.rows, "preview"), plan, {
      summary: { directories: plan.parsed.dirs.length, pages: plan.parsed.pages.length }, actions: plan.rows,
    });
  }
  const stale = validatePlanHash(args, plan);
  if (stale) return stale;
  const rows = [];
  const dirIds = await saveDirectoryPlans(plan, config, rows);
  await savePagePlans(plan, config, dirIds, rows);
  return completeMenuWrite(plan, rows, config, formatReportRows(plan, rows, "apply"), {
    summary: { directories: plan.parsed.dirs.length, pages: plan.parsed.pages.length },
  });
}
module.exports = {
  handleDomainQuery,
  handleMenuQuery,
  handleMenuUpsert,
  handleMenuDelete,
  handleMenuSyncFromReport,
  // 导出纯工具函数供单测覆盖
  _internal: {
    cleanCell,
    splitMarkdownRow,
    isDividerRow,
    parseBoolean,
    normalizeTree,
    flattenMenus,
    findExisting,
    getReportDirs,
    findLatestReport,
    resolveReportPath,
    locateAppDomain,
    resolveDomainId,
    parseReport,
  },
};
