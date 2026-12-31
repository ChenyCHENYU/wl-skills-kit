import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const client = require("../mcp/api/client");
let root, tree, roles, allowed, attempts, reject, persist, config;
const fetch = vi.spyOn(client, "wlsFetch").mockImplementation(async (url, options) => {
  const data = url.startsWith("/system/menu/getMenuTree") ? tree
    : url.startsWith("/system/role/list") ? roles
    : url.startsWith("/system/menu/get/subMenu") ? allowed : undefined;
  if (data !== undefined) return { ok: true, code: 2000, data };
  if (options.method !== "DELETE") throw new Error("Offline fixture forbids other requests");
  const id = new URL(url, "https://offline.invalid").searchParams.get("id");
  attempts.push(id);
  if (reject.has(id)) return { ok: false, error: "offline rejection" };
  if (persist) tree = tree.filter(node => node.id !== id);
  return { ok: true };
});
const { dispatchTool } = require("../mcp/server");
const { runTaskAction } = require("../lib/task-integration");
function configure(extra = {}) {
  fs.writeFileSync(path.join(root, ".wl-skills/config/kit-sync.local.json"), JSON.stringify({ ...config, ...extra }));
}
function task(task, runId = "backend") { return runTaskAction("task", { task, projectRoot: root, runId }); }
function status(runId = "backend") { return runTaskAction("status", { projectRoot: root, runId }); }
async function call(name, args = {}) {
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    await dispatchTool(1, name, args);
    const response = JSON.parse(stdout.mock.calls.map(([chunk]) => chunk).join(""));
    return response.result || response.error;
  } finally { stdout.mockRestore(); }
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-operation-"));
  fs.mkdirSync(path.join(root, ".wl-skills/config"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { vue: "3", "@agile-team/wl-skills-kit": require("../package.json").version }, wlSkills: { kit: { profile: "wl-jh" } } }));
  fs.mkdirSync(path.join(root, "node_modules/@agile-team"), { recursive: true });
  fs.symlinkSync(path.resolve(import.meta.dirname, ".."), path.join(root, "node_modules/@agile-team/wl-skills-kit"), "dir");
  vi.stubEnv("WL_PROJECT_ROOT", root);
  vi.stubEnv("WL_SKILLS_TOKEN", "");
  vi.stubEnv("WL_TASK_RUN_ID", "");
  tree = [{ id: "parent", menuName: "Parent", childrenList: [{ id: "child", menuName: "Child" }] }];
  roles = { records: [{ id: "role", code: "example", roleName: "Example" }] };
  allowed = { records: [{ id: "parent" }] };
  reject = new Set();
  attempts = [];
  persist = true;
  fetch.mockClear();
  config = { environment: "DEV", gatewayPath: "https://offline.invalid", token: "test-private-credential", sysAppNo: "demo", menu: { domainId: "test" } };
  configure();
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });

describe("isolated backend operations", () => {
  it.each([
    ["查询角色和菜单", ["permission-sync", "menu-sync"]],
    ["创建菜单和字典", ["menu-sync", "dict-sync"]],
    ["生成订单列表后请创建菜单", ["page-codegen", "menu-sync"]],
    ["先建菜单，然后创建页面", ["menu-sync", "page-codegen"]],
  ])("proposes ordered steps for %s before recording an executable task", (prompt, ids) => {
    const proposed = task(prompt);
    expect(proposed.status).toBe("ambiguous");
    expect(proposed.suggestedSteps.map(item => item.skill)).toEqual(ids);
    expect(proposed.notice.summary.match(/本次尚未启动/g)).toHaveLength(1);
    expect(proposed.requiredChecks).toEqual([]);
    expect(status().records).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("starts and finishes both confirmed queries without leaving a phantom step", async () => {
    task("查询角色和菜单");
    task("查询角色");
    await call("wls_role_query", { runId: "backend" });
    task("查询菜单");
    await call("wls_menu_query", { runId: "backend" });
    const result = status();
    expect(result.taskSteps).toHaveLength(2);
    expect(result.pendingChecks).toEqual([]);
    expect(result.unresolvedDecision).toBe(false);
  });
  it("ignores unrelated editor tabs on explicit business queries", async () => {
    const target = "src/views/orders/index.vue";
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), "<template />");
    const plan = runTaskAction("task", { task: "查询角色列表，不要检查前端", runId: "backend", projectRoot: root, targets: [target] });
    expect(plan.requiredChecks).toEqual(["backend-query"]);
    expect(plan.decision.contextTargets).toEqual([target]);
    await call("wls_role_query", { runId: "backend" });
    fs.writeFileSync(path.join(root, target), "<template>new</template>");
    expect(status()).toMatchObject({ pendingChecks: [], stale: false, scopeGaps: [], notice: { backendProgress: { state: "queried" } } });
  });
  it.each([true, false])("ties a standalone MCP write to its preview (explicit runId %s)", async explicit => {
    const args = { menuIds: ["parent"] };
    const preview = await call("wls_menu_delete", args);
    const submit = { ...args, confirmApply: true, planHash: preview.structuredContent.planHash };
    if (explicit) submit.runId = preview._meta.wlExecution.runId;
    const result = await call("wls_menu_delete", submit);
    expect(result._meta.wlExecution.runId).toBe(preview._meta.wlExecution.runId);
    expect(result._meta.wlExecution.backend).toMatchObject({ apply: "passed", postverify: "passed" });
    expect(attempts).toEqual(["child", "parent"]);
  });
  it("blocks writes on preview-only plans even with the real preview hash", async () => {
    task("只预览删除菜单，不写入");
    const args = { runId: "backend", menuIds: ["parent"] };
    const preview = await call("wls_menu_delete", args);
    expect(preview.structuredContent.planHash).toBeTruthy();
    expect(preview.content[0].text).not.toContain("confirmApply");
    const submit = { ...args, confirmApply: true, planHash: preview.structuredContent.planHash };
    expect((await call("wls_menu_delete", submit)).isError).toBe(true);
    expect((await call("wls_menu_delete", { ...submit, runId: "other" })).isError).toBe(true);
    await call("wls_menu_delete", args);
    delete submit.runId;
    expect((await call("wls_menu_delete", submit)).isError).toBe(true);
    expect(attempts).toEqual([]);
  });
  it.each(["查询角色，别调用 MCP", "看下角色，不使用MCP", "查询角色，不要调用工具", "查询角色，不访问后台", "查询角色，别调接口",
    "查询角色，先不要联网", "查询角色，只用本地缓存", "查询角色，do not call the API"])("respects an explicit tool prohibition for %s", async prompt => {
    const result = task(prompt);
    expect(result.action.checksAllowed).toBe(false);
    expect(result.notice.nextActions.some(item => item.code === "backend-operation")).toBe(false);
    expect((await call("wls_role_query", { runId: "backend" })).isError).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not contact a backend even for a preview when the task is local only", async () => {
    const plan = task("只预览删除菜单，不调用远端服务");
    expect(plan.action.checksAllowed).toBe(false);
    expect((await call("wls_menu_delete", { runId: "backend", menuIds: ["parent"] })).isError).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("never searches earlier previews for an omitted runId", async () => {
    const args = { menuIds: ["parent"] };
    const preview = await call("wls_menu_delete", args);
    await call("wls_role_query");
    const result = await call("wls_menu_delete", { ...args, confirmApply: true, planHash: preview.structuredContent.planHash });
    expect(result.isError).toBe(true);
    expect(attempts).toEqual([]);
  });
  it("keeps a different explicit task from reusing a previous delete preview", async () => {
    task("删除菜单");
    const args = { runId: "backend", menuIds: ["parent"] };
    const preview = await call("wls_menu_delete", args);
    task("查询角色");
    const result = await call("wls_menu_delete", { ...args, confirmApply: true, planHash: preview.structuredContent.planHash });
    expect(result.isError).toBe(true);
    expect(attempts).toEqual([]);
  });
  it("keeps implicit queries independent and mismatched tools out of the planned checks", async () => {
    task("查询角色", "one");
    task("查询菜单", "two");
    const implicit = await call("wls_role_query");
    expect(["one", "two"]).not.toContain(implicit._meta.wlExecution.runId);
    await call("wls_menu_query", { runId: "one" });
    await call("wls_action_query", { runId: "one", menuId: "parent" });
    expect(status("one").pendingChecks).toContain("backend-query");
    expect(status("two").pendingChecks).toContain("backend-query");
    await call("wls_role_query", { runId: "one" });
    expect(status("one").pendingChecks).toEqual([]);
  });
  it("preserves the planned action for different operations on one object", async () => {
    task("删除菜单");
    await call("wls_menu_upsert", { runId: "backend", items: [{ menuName: "Test" }] });
    expect(status().pendingChecks).toContain("backend-preview");
  });
  it("records blocked configuration without a request or false validation", async () => {
    task("查询角色");
    configure({ token: "" });
    const result = await call("wls_role_query", { runId: "backend" });
    expect(result.isError).toBe(true);
    expect(result._meta.wlExecution.backend).toMatchObject({ stage: "blocked", reason: "configuration", requestSent: false });
    expect(status().pendingChecks).toContain("backend-query");
    expect(status().tools[0].summary.backend.reason).toBe("configuration");
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["children", "childrenList", "childList"])("uses one post-order plan for %s, verifies then blocks stale repeats", async field => {
    task("删除菜单");
    tree = [{ id: "parent", [field]: [{ id: "child" }] }];
    const args = { runId: "backend", menuIds: ["parent", "child"] };
    const preview = (await call("wls_menu_delete", args)).structuredContent;
    expect(preview.actions.map(item => item.id)).toEqual(["child", "parent"]);
    const apply = { ...args, confirmApply: true, planHash: preview.planHash };
    const result = await call("wls_menu_delete", apply);
    expect(attempts).toEqual(["child", "parent"]);
    expect(result.structuredContent).toMatchObject({ ok: true, mode: "apply", state: "completed", count: 2, verification: { checked: true, passed: true } });
    expect(result._meta.wlExecution.backend.postverify).toBe("passed");
    expect((await call("wls_menu_delete", apply)).isError).toBe(true);
    expect(attempts).toHaveLength(2);
  });
  it.each([true, false])("blocks parents of failed children while preserving independent branches (%s)", async partial => {
    task("删除菜单");
    if (partial) tree.push({ id: "other" });
    reject.add("child");
    const args = { runId: "backend", menuIds: tree.map(node => node.id) };
    const preview = (await call("wls_menu_delete", args)).structuredContent;
    const result = await call("wls_menu_delete", { ...args, confirmApply: true, planHash: preview.planHash });
    expect(attempts).toEqual(partial ? ["child", "other"] : ["child"]);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, count: partial ? 1 : 0, state: partial ? "partial" : "apply-failed" });
    expect(result._meta.wlExecution.backend.apply).toBe("failed");
  });
  it("requires successful readback even when every delete reported success", async () => {
    task("删除菜单");
    persist = false;
    const args = { runId: "backend", menuIds: ["parent"] };
    const preview = (await call("wls_menu_delete", args)).structuredContent;
    const result = await call("wls_menu_delete", { ...args, confirmApply: true, planHash: preview.planHash });
    expect(result.structuredContent).toMatchObject({ ok: false, state: "partial", verification: { checked: true, passed: false } });
    expect(result._meta.wlExecution.backend).toMatchObject({ apply: "passed", postverify: "failed" });
  });
  it.each([null, { items: [] }, { records: [null] }, { page: { records: "bad" } }])("rejects malformed role data %j", async data => {
    roles = data;
    expect((await call("wls_role_query")).isError).toBe(true);
    expect((await call("wls_role_upsert", { items: [{ roleName: "X", code: "new" }] })).isError).toBe(true);
  });
  it("preserves valid empty lists and reports pending creates separately", async () => {
    roles = { records: [] };
    expect((await call("wls_role_query")).structuredContent.count).toBe(0);
    const preview = await call("wls_role_upsert", { items: [{ roleName: "X", code: "new" }] });
    expect(preview.content[0].text).toContain("待创建 1");
    expect(preview.content[0].text).not.toContain("失败 1");
  });
  it.each([
    ["wls_menu_delete", { menuIds: ["unknown"] }],
    ["wls_menu_upsert", { items: [{ id: "unknown", menuName: "X" }] }],
    ["wls_role_assign_menus", { roleId: "role", menuIds: ["unknown"] }],
    ["wls_role_assign_menus", { roleId: "missing", menuIds: ["parent"] }],
  ])("rejects unresolved objects for %s", async (name, args) => {
    expect((await call(name, args)).isError).toBe(true);
  });
  it.each([
    ["创建角色", "wls_role_upsert", { items: [{ roleName: "X", code: "new" }] }],
    ["创建菜单", "wls_menu_upsert", { items: [{ menuName: "X" }] }],
    ["删除菜单", "wls_menu_delete", { menuIds: ["parent"] }],
    ["给角色分配菜单", "wls_role_assign_menus", { roleId: "role", menuIds: ["parent"] }],
  ])("binds %s to the resolved backend and actor without storing credentials", async (goal, name, body) => {
    task(goal);
    const args = { ...body, runId: "backend" };
    const first = (await call(name, args)).structuredContent;
    expect(first.planHash).toMatch(/^[a-f0-9]{64}$/);
    expect(status().stale).toBe(false);
    const variants = [{ environment: "SIT" }, { gatewayPath: "https://other.invalid" }, { token: "another-user" }, { tenantId: "other" }, { sysAppNo: "second" }];
    await variants.reduce(async (previous, change) => {
      await previous;
      configure(change);
      expect(status().stale).toBe(true);
      expect((await call(name, args)).structuredContent.planHash).not.toBe(first.planHash);
    }, Promise.resolve());
    const stale = await call(name, { ...args, planHash: first.planHash, [name === "wls_role_assign_menus" ? "confirmFullReplace" : "confirmApply"]: true });
    expect(stale.structuredContent.state).toBe("stale-plan");
    expect(attempts).toEqual([]);
    expect(JSON.stringify(status())).not.toContain(config.token);
  });
  it("returns lightweight status by default and complete receipts on request", async () => {
    task("查询角色");
    await call("wls_role_query", { runId: "backend" });
    const result = await call("wls_status", { runId: "backend" });
    expect(result.structuredContent.records).toBeUndefined();
    expect(result.structuredContent.tools[0].summary.backend.query).toBe("passed");
    expect(JSON.stringify(result).length).toBeLessThan(16384);
    expect((await call("wls_status", { runId: "backend", detail: "full" })).structuredContent.records.length).toBeGreaterThan(0);
  });
  it("returns nonzero for incomplete host discovery", () => {
    const result = spawnSync(process.execPath, [path.resolve(import.meta.dirname, "../bin/wl-skills.js"), "doctor-host", "--host", "claude", "--json"], { cwd: root, encoding: "utf8" });
    expect(JSON.parse(result.stdout).entryReadiness).toBe("incomplete");
    expect(result.status).toBe(1);
  });
});
