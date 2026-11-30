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
const { createPlanHash } = require("../../lib/plan-hash");
const {
  blockedResult,
  completedResult,
  previewResult,
  toolResult,
  validatePlanHash,
} = require("../tool-result");
const {
  buildMenuBody,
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
  return { domainId: domain.domainId, tree: query.data, flatMenus: flattenMenus(query.data, null, []) };
}

function stableMenuSnapshot(tree) {
  return flattenMenus(normalizeTree(tree), null, [])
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
      hidden: booleanValue(menu.hidden),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function stringValue(value) {
  return value == null ? "" : String(value);
}

function numberValue(value) {
  return value == null ? null : Number(value);
}

function booleanValue(value) {
  return value == null ? null : Boolean(value);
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

  // ① 查询当前菜单树，定位要删的节点及其子树
  const state = await queryMenuState(config);
  const flatAll = flattenMenus(normalizeTree(state.tree), null, []);

  // ② 收集要删除的完整 ID 列表（含子节点）
  const toDelete = [];
  const visited = new Set();
  function collect(id) {
    if (visited.has(String(id))) return;
    visited.add(String(id));
    const node = flatAll.find((n) => String(n.id) === String(id));
    if (node) {
      if (cascade) {
        const kids = node.children || node.childList || [];
        for (const kid of kids) collect(kid.id);
      }
      toDelete.push({ id: node.id, menuName: node.menuName, type: node.type, path: node.path || "" });
    } else {
      // ID 不在当前树里，仍允许删（可能是无权限的节点）
      toDelete.push({ id, menuName: "(未知节点)", type: "?", path: "" });
    }
  }
  for (const id of menuIds) collect(id);

  // ③ 计算 planHash
  const planValue = {
    schemaVersion: 1,
    domainId: String(state.domainId),
    mode: "delete",
    cascade,
    items: toDelete.map((d) => ({ id: d.id, menuName: d.menuName })),
  };
  const plan = { ...planValue, planHash: createPlanHash("menu-delete", planValue) };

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

  // ⑥ 执行删除（自底向上）
  const rows = [];
  // 反转：先删子节点再删父节点
  const ordered = [...toDelete].reverse();
  for (const item of ordered) {
    const result = await deleteMenu(item.id, config);
    rows.push({
      action: "删除",
      menuName: item.menuName,
      id: item.id,
      ok: result.ok,
      status: result.ok ? "✅ 成功" : `❌ 失败: ${result.error}`,
    });
  }
  const text = formatMenuRows(rows);
  return toolResult(text, {
    ok: true,
    state: "completed",
    mode: "delete",
    count: rows.filter((r) => r.ok).length,
    results: rows,
  });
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
    planHash: createPlanHash("menu-upsert", value),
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
  const visibleMenus = flattenMenus(normalizeTree(result.data), null, []);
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
    return `\n\n⚠️ 菜单已写入，但当前用户权限树可见性回查失败：${visibility.error}。请勿据此认定页面可见。`;
  }
  if (visibility.missingCount === 0) {
    return `\n\n✅ 当前用户权限树可见性回查通过（${visibility.visibleCount} 条）。`;
  }
  const details = visibility.missing
    .map((item) => `${item.menuName}(id=${item.id}, path=${item.path}, permission=${item.permission || "<空>"})`)
    .join("、");
  return `\n\n⚠️ 写入成功，但有 ${visibility.missingCount} 条未出现在当前用户权限树：${details}。` +
    "permission 是可见性过滤条件；请清空该字段，或先把对应权限码授予当前角色后再回查。";
}

function visibilityWarnings(visibility) {
  if (!visibility.checked) {
    return [{ code: "MENU_VISIBILITY_UNVERIFIED", message: visibility.error }];
  }
  return visibility.missingCount > 0
    ? [{ code: "MENU_NOT_VISIBLE", message: "菜单已持久化，但当前用户权限树不可见", items: visibility.missing }]
    : [];
}

function formatMenuRows(rows) {
  const successCount = rows.filter((row) => row.ok).length;
  const lines = [
    `菜单操作完成：成功 ${successCount} 条，失败 ${rows.length - successCount} 条`, "",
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
  return parentId;
}

function reportPlanRows(parsed, config, parentId, flatMenus) {
  const parent = flatMenus.find((item) => String(item.id) === String(parentId)) || {};
  const parentCode = parent.menuNameCode || parent.nameCode || "";
  const dirIds = new Map();
  const rows = [];
  for (let index = 0; index < parsed.dirs.length; index += 1) {
    const item = parsed.dirs[index];
    const existing = findExisting(flatMenus, { ...item, parentId });
    const body = buildMenuBody(item, config, parentId, parentCode, item.orderNum || index + 1);
    if (existing) body.id = existing.id;
    dirIds.set(item.menuName, existing?.id || `[pending:${item.path}]`);
    rows.push({ action: existing ? "update" : "create", item: body });
  }
  appendPagePlanRows({ rows, pages: parsed.pages, config, rootParentId: parentId, parentCode, dirIds, flatMenus });
  return rows;
}

function appendPagePlanRows(context) {
  const { rows, pages, config, rootParentId, parentCode, dirIds, flatMenus } = context;
  for (let index = 0; index < pages.length; index += 1) {
    const item = pages[index];
    const parentId = dirIds.get(item.parentMenuName) || rootParentId;
    const parent = flatMenus.find((menu) => String(menu.id) === String(parentId)) || {};
    const existing = findExisting(flatMenus, { ...item, parentId });
    const body = buildMenuBody(item, config, parentId, parent.menuNameCode || parentCode, index + 1);
    if (existing) body.id = existing.id;
    rows.push({ action: existing ? "update" : "create", item: body });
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
  return { ...value, planHash: createPlanHash("menu-report-sync", value), rows, parsed, menuState };
}

async function saveDirectoryPlans(plan, config, rows) {
  const dirIds = new Map();
  for (const entry of plan.rows.filter((row) => row.item.type === "M")) {
    const saved = await saveMenu(entry.item, config);
    const savedData = Object(saved.data);
    const id = firstNonEmpty(savedData.id, entry.item.id);
    if (saved.ok && id) dirIds.set(entry.item.menuName, id);
    rows.push({ ...entry, id: firstNonEmpty(id, "(新增)"),
      permission: firstDefined(savedData.permission, entry.item.permission, ""),
      ok: saved.ok, status: saved.ok ? "✅ 成功" : `❌ ${saved.error}` });
  }
  return dirIds;
}

async function savePagePlans(plan, config, dirIds, rows) {
  for (const entry of plan.rows.filter((row) => row.item.type === "C")) {
    const item = { ...entry.item };
    const source = plan.parsed.pages.find((page) => page.menuName === item.menuName);
    if (source && dirIds.has(source.parentMenuName)) item.parentId = dirIds.get(source.parentMenuName);
    const saved = await saveMenu(item, config);
    const savedData = Object(saved.data);
    rows.push({ ...entry, item, id: firstNonEmpty(savedData.id, item.id, "(新增)"),
      permission: firstDefined(savedData.permission, item.permission, ""),
      ok: saved.ok, status: saved.ok ? "✅ 成功" : `❌ ${saved.error}` });
  }
}

function formatReportRows(plan, rows, mode) {
  const lines = [
    `${mode === "apply" ? "✅" : "🔍"} SYS_MENU_INFO ${mode === "apply" ? "同步完成" : "同步预览"}：${plan.reportPath}`,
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
  const ok = rows.every((row) => row.ok);
  const visibilityRows = rows.map((row) => ({
    ...row.item,
    id: row.id,
    permission: row.permission,
    ok: row.ok,
  }));
  const visibility = await verifyPermissionTreeVisibility(visibilityRows, config);
  const result = completedResult(`${formatReportRows(plan, rows, "apply")}${visibilityAppendix(visibility)}`, {
    planHash: plan.planHash,
    summary: { directories: plan.parsed.dirs.length, pages: plan.parsed.pages.length },
    results: rows,
    visibility,
    warnings: visibilityWarnings(visibility),
  });
  return ok ? result : { ...result, isError: true, structuredContent: { ...result.structuredContent, ok: false, state: "partial" } };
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
