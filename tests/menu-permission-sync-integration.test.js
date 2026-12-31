import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { once } from "node:events";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const menuSync = require("../mcp/tools/menuSync");
const permissionSync = require("../mcp/tools/permissionSync");
const servers = [];

async function startBackend() {
  const state = {
    menus: [],
    roles: [],
    assignable: [{ id: "menu-1", menuName: "客户管理" }],
    actions: [],
    domainData: null,
    writes: [],
    reads: [],
    assignableFails: false,
    permissionTree: null,
  };
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
    request.on("end", () => {
      const url = new URL(request.url, "http://localhost");
      const body = raw ? JSON.parse(raw) : null;
      const key = `${request.method} ${url.pathname}`;
      if (request.method === "GET") state.reads.push(key);
      else state.writes.push({ key, body });
      const routed = routeRequest(state, key, body);
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(routed?.__envelope || { code: 2000, data: routed }));
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  servers.push(server);
  return {
    state,
    config: {
      gatewayPath: `http://127.0.0.1:${server.address().port}`,
      token: "test-token",
      sysAppNo: "test-app",
      menu: { domainId: "domain-1", parentMenuId: "root-1" },
    },
  };
}

function routeRequest(state, key, body) {
  if (state.failDirectory && body?.type === "M") return { __envelope: { code: 5000, message: "failed" } };
  return key.startsWith("GET ")
    ? routeReadRequest(state, key)
    : state.ignorePermissionWrite ? null : routeWriteRequest(state, key, body);
}

function routeReadRequest(state, key) {
  if (key === "GET /system/sysDomain/list") return state.domainData;
  if (key === "GET /system/menu/getMenuTreeByDomainId") return state.menus;
  if (key === "GET /system/menu/getPermissionMenuTree") return state.permissionTree || state.menus;
  if (key === "GET /system/role/list") {
    return { page: { records: state.roles, total: state.roles.length, current: 1, pages: 1 } };
  }
  if (key === "GET /system/menu/get/subMenu") {
    if (state.assignableFails) return { __envelope: { code: 5000, message: "接口异常", data: null } };
    return { page: { records: state.assignable } };
  }
  if (key === "GET /system/menu/children") return { page: { records: state.actions } };
  return null;
}

function routeWriteRequest(state, key, body) {
  if (key === "POST /system/role/save") {
    state.roles.push({ id: `role-${state.roles.length + 1}`, ...body, ...state.roleChanges });
    return null;
  }
  if (key === "POST /system/role/saveRoleMenus") return null;
  if (key === "POST /system/menu/save") {
    const saved = { id: `menu-${state.menus.length + state.actions.length + 1}`, ...body };
    if (body.type === "A") state.actions.push({ ...saved, ...state.actionChanges });
    else state.menus.push(saved);
    return saved;
  }
  if (key === "PUT /system/menu/update") {
    const target = state.menus.find((menu) => menu.id === body.id);
    if (target && !state.ignoreOrderWrite) {
      Object.assign(target, body, state.menuUpdateResponseChanges);
      state.afterMenuUpdate?.(state.menus);
    }
    return target || null;
  }
  return null;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise((resolve) => server.close(resolve)),
  ));
});

async function previewAndApply(handler, args, backend) {
  const preview = await handler(args, backend.config);
  expect(preview.structuredContent).toMatchObject({ ok: true, state: "ready" });
  return handler({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
}

async function syncReport(backend, report) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wl-report-"));
  const old = process.env.WL_PROJECT_ROOT;
  try {
    process.env.WL_PROJECT_ROOT = root;
    fs.writeFileSync(path.join(root, "report.md"), report);
    return await previewAndApply(menuSync.handleMenuSyncFromReport, { reportPath: "report.md" }, backend);
  } finally {
    if (old === undefined) delete process.env.WL_PROJECT_ROOT;
    else process.env.WL_PROJECT_ROOT = old;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const report = [
  "## 一级目录", "|菜单名|path|", "|销售|sale|", "|采购|purchase|",
  "## 二级菜单", "### 1. 销售 子菜单", "|菜单名|path|component|", "|订单|saleOrder|sale/order|",
  "### 2. 采购 子菜单", "|菜单名|path|component|", "|订单|purchaseOrder|purchase/order|",
].join("\n");

describe("menu planHash workflow", () => {
  it("does not accept an unchanged visible ID when the requested component was discarded", async () => {
    const backend = await startBackend();
    backend.state.menus.push({ id: "one", menuName: "订单", component: "old" });
    backend.state.ignoreOrderWrite = true;
    const result = await previewAndApply(menuSync.handleMenuUpsert, { items: [{ id: "one", menuName: "订单", component: "new" }] }, backend);
    expect(result.structuredContent).toMatchObject({ ok: false, state: "partial", verification: {
      checked: true, passed: false, differences: [{ id: "one", fields: ["component"] }],
    } });
    expect(result.text).toContain("component");
  });

  it("does not submit report pages without the parent ID", async () => {
    const backend = await startBackend();
    backend.state.failDirectory = true;
    const result = await syncReport(backend, report);
    expect(backend.state.writes.map(row => row.body.type)).toEqual(["M", "M"]);
    expect(result.structuredContent.state).toBe("partial");
    expect(result.structuredContent.results.filter(row => row.skipped)).toHaveLength(2);
  });

  it("keeps same-name pages under distinct parent IDs", async () => {
    const backend = await startBackend();
    const result = await syncReport(backend, report);
    expect(backend.state.menus).toHaveLength(4);
    const [sales, purchases, first, second] = backend.state.menus;
    expect(first.parentId).toBe(sales.id);
    expect(second.parentId).toBe(purchases.id);
    expect(result.structuredContent.verification).toMatchObject({ checked: true, passed: true });
  });

  it("refuses truncated domain menu trees instead of certifying missing records", async () => {
    const backend = await startBackend();
    backend.state.menus = { records: [], total: 2, pages: 2, current: 1 };
    const result = await menuSync.handleMenuQuery(backend.config);
    expect(result.structuredContent.ok).toBe(false);
  });

  it.each([
    ["bare", (domain) => [domain]],
    ["records", (domain) => ({ records: [domain] })],
    ["page records", (domain) => ({ page: { records: [domain] } })],
  ])("queries application domains from %s responses", async (_name, envelope) => {
    const backend = await startBackend();
    const domain = { id: "domain-1", name: "验收应用", code: "fixture" };
    backend.state.domainData = envelope(domain);
    const result = await menuSync.handleDomainQuery(backend.config);
    expect(result.structuredContent).toMatchObject({ ok: true, state: "completed", count: 1, items: [domain] });
  });

  it("reports malformed domain responses without treating them as an empty list", async () => {
    const backend = await startBackend();
    backend.state.domainData = { page: { records: {} } };
    const malformed = await menuSync.handleDomainQuery(backend.config);
    expect(malformed.structuredContent).toMatchObject({ ok: false, state: "query-failed" });
    expect(malformed.text).toContain("有效的 records 数组");
  });

  it("orderOnly preserves every known field and verifies the persisted order", async () => {
    const backend = await startBackend();
    const original = { id: "menu-1", menuName: "配料站", path: "batching", parentId: "parent-1", type: "C", component: "steelmaking/performance/batching", permission: "station:read", orderNum: 10, icon: "list", sysAppNo: "test-app" };
    const unchanged = { id: "menu-2", menuName: "库存", orderNum: "10" };
    backend.state.menus.push({ ...original }, { ...unchanged });
    const args = { orderOnly: true, items: [{ id: unchanged.id, orderNum: 10 }, { id: original.id, orderNum: 2 }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    expect(preview.structuredContent).toMatchObject({ mode: "preview", actions: [{ action: "update", id: original.id, orderNum: 2 }] });
    expect(backend.state.writes).toEqual([]);
    const applied = await menuSync.handleMenuUpsert({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
    expect(applied.structuredContent).toMatchObject({ ok: true, orderVerification: { checked: true, passed: true, mismatches: [] } });
    expect(backend.state.writes[0].body).toEqual({ ...original, orderNum: 2 });
    expect(backend.state.writes).toHaveLength(1);
    expect(backend.state.menus[1]).toEqual(unchanged);
    const unknown = await menuSync.handleMenuUpsert({ orderOnly: true, items: [{ id: "not-found", orderNum: 1 }] }, backend.config);
    expect(unknown.structuredContent.state).toBe("blocked");
    expect(backend.state.writes).toHaveLength(1);
  });
  it("orderOnly reports an already satisfied order and never sends a save", async () => {
    const backend = await startBackend();
    backend.state.menus.push({ id: "menu-1", orderNum: 10 });
    const args = { orderOnly: true, items: [{ id: "menu-1", orderNum: 10 }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    expect(preview.structuredContent).toMatchObject({ ok: true, mode: "preview", actions: [] });
    expect(preview.text).toContain("无需提交");
    const applied = await menuSync.handleMenuUpsert({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
    expect(applied.structuredContent).toMatchObject({ ok: true, results: [], orderVerification: { checked: true, passed: true } });
    expect(backend.state.writes).toHaveLength(0);
  });
  it("orderOnly detects silent non-persistence even when the save response is successful", async () => {
    const backend = await startBackend();
    backend.state.menus.push({ id: "menu-1", menuName: "配料站", type: "C", path: "batching", orderNum: 5 });
    const args = { orderOnly: true, items: [{ id: "menu-1", orderNum: 1 }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    backend.state.ignoreOrderWrite = true;
    const result = await menuSync.handleMenuUpsert({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, state: "partial", orderVerification: { passed: false, mismatches: ["menu-1"] } });
  });
  it("orderOnly detects collateral name, icon and visibility changes even when order persisted", async () => {
    const backend = await startBackend();
    backend.state.menus.push({ id: "menu-1", menuName: "配料站", orderNum: 5, icon: "list", hidden: false, useCache: 1, common: 2, editMode: false });
    const args = { orderOnly: true, items: [{ id: "menu-1", orderNum: 1 }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    backend.state.menuUpdateResponseChanges = { menuName: "被重命名", icon: "", hidden: true, useCache: 2, common: 1, editMode: true };
    const result = await menuSync.handleMenuUpsert({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, state: "partial", orderVerification: {
      checked: true, passed: false, mismatches: ["menu-1"], differences: [{ id: "menu-1", fields: ["menuName", "icon", "useCache", "common", "hidden", "editMode"] }],
    } });
    expect(result.text).toContain("菜单排序回查发现字段异常");
    expect(backend.state.menus[0].orderNum).toBe(1);
    expect(backend.state.writes).toHaveLength(1);
  });
  it("orderOnly accepts equivalent API representations of known menu fields", async () => {
    const backend = await startBackend();
    backend.state.menus.push({ id: "menu-1", menuName: "配料站", orderNum: 5, icon: "", permission: null, hidden: 0, useCache: 1, common: 2, editMode: true });
    const args = { orderOnly: true, items: [{ id: "menu-1", orderNum: 1 }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    backend.state.menuUpdateResponseChanges = { orderNum: "1", icon: null, permission: "", hidden: "false", useCache: "1", common: "2", editMode: "1" };
    const result = await menuSync.handleMenuUpsert({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
    expect(result.structuredContent).toMatchObject({ ok: true, orderVerification: { checked: true, passed: true, mismatches: [] } });
    expect(result.structuredContent.orderVerification.differences).toBeUndefined();
    expect(backend.state.writes).toHaveLength(1);
  });
  it("orderOnly reports changed, missing and newly visible siblings as separate observations", async () => {
    const backend = await startBackend();
    backend.state.menus.push(
      { id: "target", parentId: "affected-parent", menuName: "配料站", orderNum: 5 },
      { id: "renamed", parentId: "affected-parent", menuName: "库存", orderNum: 6, hidden: false },
      { id: "removed", parentId: "affected-parent", menuName: "旧菜单", orderNum: 7 },
      { id: "moved", parentId: "affected-parent", menuName: "调组菜单", orderNum: 8 },
      { id: "outside", parentId: "another-parent", menuName: "不同组", orderNum: 9 },
    );
    const args = { orderOnly: true, items: [{ id: "target", orderNum: 1 }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    expect(preview.structuredContent).not.toHaveProperty("siblingBaseline");
    backend.state.afterMenuUpdate = (menus) => {
      Object.assign(menus.find(menu => menu.id === "renamed"), { menuName: "已重命名", hidden: "true" });
      menus.splice(menus.findIndex(menu => menu.id === "removed"), 1);
      menus.find(menu => menu.id === "moved").parentId = "another-parent";
      menus.find(menu => menu.id === "outside").menuName = "不在本次范围";
      menus.push({ id: "appeared", parentId: "affected-parent", menuName: "回查出现" });
    };
    const result = await menuSync.handleMenuUpsert({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, state: "partial", orderVerification: {
      checked: true, passed: false, mismatches: [], checkedParentIds: ["affected-parent"], untargetedDrift: [
        { id: "renamed", parentId: "affected-parent", kind: "changed", fields: ["menuName", "hidden"] },
        { id: "removed", parentId: "affected-parent", kind: "missing" },
        { id: "moved", parentId: "affected-parent", kind: "changed", fields: ["parentId"] },
        { id: "appeared", parentId: "affected-parent", kind: "appeared" },
      ],
    } });
    expect(result.text).toContain("变化原因尚未确认");
    expect(backend.state.menus[0].orderNum).toBe(1);
    expect(backend.state.writes).toHaveLength(1);
    expect(backend.state.reads.filter(key => key === "GET /system/menu/getMenuTreeByDomainId")).toHaveLength(3);
  });
  it("orderOnly leaves untouched parents out of the comparison and accepts equivalent sibling values", async () => {
    const backend = await startBackend();
    backend.state.menus.push(
      { id: "target", parentId: "affected-parent", menuName: "配料站", orderNum: 5 },
      { id: "same", parentId: "affected-parent", menuName: "同组", orderNum: 6, hidden: false, icon: "" },
      { id: "outside", parentId: "another-parent", menuName: "不同组", orderNum: 9 },
    );
    const args = { orderOnly: true, items: [{ id: "target", orderNum: 1 }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    backend.state.afterMenuUpdate = (menus) => {
      Object.assign(menus.find(menu => menu.id === "same"), { orderNum: "6", hidden: 0, icon: null });
      menus.find(menu => menu.id === "outside").menuName = "独立调整";
    };
    const result = await menuSync.handleMenuUpsert({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
    expect(result.structuredContent).toMatchObject({ ok: true, state: "completed", orderVerification: { checked: true, passed: true, mismatches: [], checkedParentIds: ["affected-parent"] } });
    expect(result.structuredContent.orderVerification.untargetedDrift).toBeUndefined();
    expect(backend.state.writes).toHaveLength(1);
    expect(backend.state.reads.filter(key => key === "GET /system/menu/getMenuTreeByDomainId")).toHaveLength(3);
  });
  it("预览零写入，线上漂移使旧 planHash 失效，重新预览后可写入", async () => {
    const backend = await startBackend();
    const args = { items: [{ menuName: "模型管理", path: "/model", type: "C" }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    expect(preview.structuredContent).toMatchObject({ ok: true, mode: "preview" });
    expect(backend.state.writes).toHaveLength(0);

    backend.state.menus.push({ id: "external-1", menuName: "线上新增" });
    const stale = await menuSync.handleMenuUpsert({
      ...args,
      confirmApply: true,
      planHash: preview.structuredContent.planHash,
    }, backend.config);
    expect(stale.structuredContent.state).toBe("stale-plan");
    expect(backend.state.writes).toHaveLength(0);

    const refreshed = await menuSync.handleMenuUpsert(args, backend.config);
    const applied = await menuSync.handleMenuUpsert({
      ...args,
      confirmApply: true,
      planHash: refreshed.structuredContent.planHash,
    }, backend.config);
    expect(applied.structuredContent).toMatchObject({ ok: true, state: "completed" });
    expect(backend.state.writes).toHaveLength(1);
  });

  it("有 id 的菜单使用更新接口而不是重复调用新增接口", async () => {
    const backend = await startBackend();
    backend.state.menus.push({
      id: "menu-1",
      menuName: "乱码菜单",
      menuNameCode: "menu:test",
      permission: "new-permission",
    });
    const args = {
      items: [{
        id: "menu-1",
        menuName: "坯料外委管理",
        menuNameCode: "menu:test",
        permission: "",
      }],
    };

    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    const applied = await menuSync.handleMenuUpsert({
      ...args,
      confirmApply: true,
      planHash: preview.structuredContent.planHash,
    }, backend.config);

    expect(applied.structuredContent).toMatchObject({ ok: true, state: "completed" });
    expect(backend.state.writes).toEqual([{ key: "PUT /system/menu/update", body: args.items[0] }]);
    expect(backend.state.menus[0]).toMatchObject({
      menuName: "坯料外委管理",
      permission: "",
    });
  });

  it("菜单顺序和用户态字段变化不应造成结构计划哈希漂移", async () => {
    const backend = await startBackend();
    backend.state.menus.push(
      { id: "menu-2", menuName: "页面二", path: "pageTwo", collect: false },
      { id: "menu-1", menuName: "页面一", path: "pageOne", collect: false },
    );
    const args = { items: [{ menuName: "页面三", path: "pageThree", type: "C" }] };
    const preview = await menuSync.handleMenuUpsert(args, backend.config);

    backend.state.menus.reverse();
    backend.state.menus.forEach((menu) => { menu.collect = true; });
    const applied = await menuSync.handleMenuUpsert({
      ...args,
      confirmApply: true,
      planHash: preview.structuredContent.planHash,
    }, backend.config);

    expect(applied.structuredContent).toMatchObject({ ok: true, state: "completed" });
    expect(backend.state.writes).toHaveLength(1);
  });

  it("菜单写入成功但不在当前用户权限树时返回可见性警告", async () => {
    const backend = await startBackend();
    backend.state.permissionTree = [];
    const args = {
      items: [{
        menuName: "受限页面",
        path: "restrictedPage",
        type: "C",
        permission: "restricted_page",
      }],
    };

    const preview = await menuSync.handleMenuUpsert(args, backend.config);
    const applied = await menuSync.handleMenuUpsert({
      ...args,
      confirmApply: true,
      planHash: preview.structuredContent.planHash,
    }, backend.config);

    expect(applied.structuredContent).toMatchObject({
      ok: true,
      state: "completed",
      visibility: { checked: true, visibleCount: 0, missingCount: 1 },
      warnings: [{ code: "MENU_NOT_VISIBLE" }],
    });
    expect(applied.text).toContain("permission 是可见性过滤条件");
  });
});

describe("permission planHash workflows", () => {
  it("rejects a role reported in another application", async () => {
    const backend = await startBackend();
    backend.state.roleChanges = { sysAppNo: "elsewhere" };
    const args = { items: [{ roleName: "测试员", code: "tester" }] };
    const result = await previewAndApply(permissionSync.handleRoleUpsert, args, backend);
    expect(result.structuredContent.state).toBe("partial");
    expect(result.structuredContent.verification.passed).toBe(false);
  });

  it.each([{ parentId: "wrong" }, { orderNum: 99 }, { icon: "other" }])("rejects incorrect saved actions %j", async actionChanges => {
    const backend = await startBackend();
    backend.state.actionChanges = actionChanges;
    const args = { parentId: "menu-1", items: [{ menuName: "新增", permission: "customer_add", orderNum: 1, icon: "list" }] };
    const result = await previewAndApply(permissionSync.handleActionUpsert, args, backend);
    expect(result.structuredContent.state).toBe("partial");
    expect(result.structuredContent.verification.passed).toBe(false);
  });

  it("角色新增必须使用未漂移的预览哈希", async () => {
    const backend = await startBackend();
    const args = { items: [{ roleName: "审计员", code: "auditor" }] };
    const preview = await permissionSync.handleRoleUpsert(args, backend.config);
    expect(backend.state.writes).toHaveLength(0);
    const applied = await permissionSync.handleRoleUpsert({
      ...args,
      confirmApply: true,
      planHash: preview.structuredContent.planHash,
    }, backend.config);
    expect(applied.structuredContent.state).toBe("completed");
    expect(applied.structuredContent.verification).toMatchObject({ checked: true, passed: true });
    expect(backend.state.roles.map((role) => role.code)).toEqual(["auditor"]);
  });

  it.each([
    ["handleRoleUpsert", { items: [{ roleName: "审计员", code: "auditor" }] }],
    ["handleActionUpsert", { parentId: "menu-1", items: [{ menuName: "新增", permission: "customer_add" }] }],
  ])("%s catches lost writes even after success responses", async (handler, args) => {
    const backend = await startBackend();
    backend.state.ignorePermissionWrite = true;
    const preview = await permissionSync[handler](args, backend.config);
    const result = await permissionSync[handler]({ ...args, confirmApply: true, planHash: preview.structuredContent.planHash }, backend.config);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ state: "partial", verification: { checked: true, passed: false } });
    expect(backend.state.writes).toHaveLength(1);
  });

  it("角色菜单全量覆盖必须使用预览哈希", async () => {
    const backend = await startBackend();
    backend.state.roles.push({ id: "role-1", code: "auditor", roleName: "审计员" });
    const args = { roleId: "role-1", menuIds: ["menu-1"] };
    const preview = await permissionSync.handleRoleAssignMenus(args, backend.config);
    expect(backend.state.writes).toHaveLength(0);
    const applied = await permissionSync.handleRoleAssignMenus({
      ...args,
      confirmFullReplace: true,
      planHash: preview.structuredContent.planHash,
    }, backend.config);
    expect(applied.structuredContent.state).toBe("completed");
    expect(backend.state.writes[0].body).toEqual({
      domainId: "domain-1",
      roleId: "role-1",
      menuIds: "menu-1",
    });
  });

  it("可授权菜单主接口失败时回退到完整域菜单树", async () => {
    const backend = await startBackend();
    backend.state.assignableFails = true;
    backend.state.menus.push({
      id: "menu-domain-1",
      parentId: "root-1",
      menuName: "域树页面",
      path: "domainPage",
      type: "C",
      children: [{ id: "action-1", parentId: "menu-domain-1", menuName: "新增", type: "A" }],
    });

    const queried = await permissionSync.handleAssignableMenusQuery({}, backend.config);

    expect(queried.structuredContent).toMatchObject({
      ok: true,
      source: "domain-menu-tree",
      fallbackUsed: true,
      count: 2,
    });
    expect(queried.structuredContent.items.map((item) => item.id)).toEqual(["menu-domain-1", "action-1"]);

    backend.state.roles.push({ id: "role-1", code: "auditor", roleName: "审计员" });
    const args = { roleId: "role-1", menuIds: ["menu-domain-1"] };
    const preview = await permissionSync.handleRoleAssignMenus(args, backend.config);
    expect(preview.structuredContent).toMatchObject({
      domainId: "domain-1",
      source: "domain-menu-tree",
      fallbackUsed: true,
    });
    const applied = await permissionSync.handleRoleAssignMenus({
      ...args,
      confirmFullReplace: true,
      planHash: preview.structuredContent.planHash,
    }, backend.config);
    expect(applied.structuredContent).toMatchObject({
      ok: true,
      domainId: "domain-1",
      source: "domain-menu-tree",
      fallbackUsed: true,
    });
    expect(backend.state.writes[0].body).toEqual({
      domainId: "domain-1",
      roleId: "role-1",
      menuIds: "menu-domain-1",
    });
  });

  it("页面动作新增必须使用预览哈希且重跑保持幂等", async () => {
    const backend = await startBackend();
    const args = {
      parentId: "menu-1",
      items: [{ menuName: "新增", permission: "customer_add", orderNum: 1 }],
    };
    const preview = await permissionSync.handleActionUpsert(args, backend.config);
    const applied = await permissionSync.handleActionUpsert({
      ...args,
      confirmApply: true,
      planHash: preview.structuredContent.planHash,
    }, backend.config);
    expect(applied.structuredContent.state).toBe("completed");
    expect(applied.structuredContent.verification).toMatchObject({ checked: true, passed: true });
    expect(backend.state.actions).toHaveLength(1);

    const repeated = await permissionSync.handleActionUpsert(args, backend.config);
    expect(repeated.structuredContent.actions[0].action).toBe("skip");
    expect(repeated.structuredContent.unchanged).toBe(true);
    expect(repeated.text).not.toContain("confirmApply");
    backend.state.actions[0].menuName = "另一个动作";
    const mismatch = await permissionSync.handleActionUpsert(args, backend.config);
    expect(mismatch.structuredContent.state).toBe("blocked");
    expect(backend.state.writes).toHaveLength(1);
  });
});
