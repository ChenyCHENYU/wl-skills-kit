import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER = path.resolve(__dirname, "..", "mcp", "server.js");
const require = createRequire(import.meta.url);
const { dispatchTool, HANDLERS } = require("../mcp/server");
const children = [];
const projects = [];

function wlProject() {
  const root = mkdtempSync(path.join(tmpdir(), "wl-kit-legacy-mcp-"));
  projects.push(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({
    devDependencies: { "@agile-team/wl-skills-kit": "*" }, wlSkills: { kit: { profile: "wl-jh" } },
  }));
  return root;
}

function startServer() {
  const root = wlProject();
  const child = spawn(process.execPath, [SERVER], {
    stdio: ["pipe", "pipe", "pipe"],
    cwd: root,
    env: { ...process.env, WL_PROJECT_ROOT: root },
  });
  children.push(child);
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    const resolve = pending.get(message.id);
    if (resolve) {
      pending.delete(message.id);
      resolve(message);
    }
  });
  return {
    call(id, method, params = {}) {
      const response = new Promise((resolve) => pending.set(id, resolve));
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      return response;
    },
  };
}

afterEach(() => {
  for (const child of children.splice(0)) child.kill();
  for (const root of projects.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("MCP stdio server", () => {
  it("returns one readable plan, with full evidence available without re-planning", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "wl-kit-visible-mcp-"));
    const before = process.env.WL_PROJECT_ROOT;
    const output = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      process.env.WL_PROJECT_ROOT = root;
      writeFileSync(path.join(root, "package.json"), JSON.stringify({ devDependencies: { "@agile-team/wl-skills-kit": "*" } }));
      mkdirSync(path.join(root, "src/views/Demo"), { recursive: true });
      writeFileSync(path.join(root, "src/views/Demo/index.vue"), "<template><div /></template>");
      await dispatchTool(201, "wls_task", { task: "修改页面文字", targets: ["src/views/Demo"], runId: "visible-kit" });
      const planned = JSON.parse(output.mock.calls.at(-1)[0]).result;
      expect(planned.content[0].text).toMatch(/^\[WL MCP\] 本次工具=wls_task/);
      expect(planned.content[0].text).toMatch(/kit@/);
      expect(planned.content[0].text).toMatch(/runId=visible-kit/);
      expect(planned.content[0].text).toMatch(/执行=not-executed/);
      expect(planned.content).toHaveLength(1);
      expect(planned.content[0].text).toMatch(/wls_status.*full/);
      expect(Buffer.byteLength(JSON.stringify(planned))).toBeLessThan(8192);
      const plan = planned.structuredContent;
      expect(plan).toMatchObject({ detail: "summary", requiredChecks: ["validate"], validationStatus: "unverified",
        fullEvidence: { tool: "wls_status", eventId: plan.eventId, arguments: { runId: "visible-kit", detail: "full" } } });
      expect(plan.ruleSnapshot).toBeUndefined();
      expect(plan.requiredFiles.length).toBeGreaterThan(0);
      expect(plan.requiredFiles.every(existsSync)).toBe(true);
      await dispatchTool(203, plan.fullEvidence.tool, plan.fullEvidence.arguments);
      const lookup = JSON.parse(output.mock.calls.at(-1)[0]).result;
      expect(lookup.content).toHaveLength(1);
      expect(lookup.content[0].text).toMatch(/历史记录.*\n.*未重新验证/);
      expect(lookup.structuredContent).toMatchObject({ historyOnly: true, ready: false, eventId: plan.eventId });
      const history = lookup.structuredContent.records;
      expect(history).toHaveLength(1);
      expect(history[0].eventId).toBe(plan.eventId);
      expect(history[0].ruleSnapshot).toBeDefined();
      expect(history[0].decision.requiredFiles).toEqual(plan.requiredFiles);
      await dispatchTool(202, "wls_validate_page", { path: "src/views/Demo", runId: "visible-kit" });
      const checked = JSON.parse(output.mock.calls.at(-1)[0]).result;
      expect(checked.content[0].text).toMatch(/本次工具=wls_validate_page/);
      expect(checked.content[0].text).toMatch(/实际工具：MCP wls_validate_page/);
      expect(checked.content[0].text).toMatch(/runId=visible-kit/);
      expect(checked._meta.wlExecution.runId).toBe("visible-kit");
      expect(checked.content[0].text).not.toMatch(/状态不可用/);
      await dispatchTool(204, "wls_status", { runId: plan.runId });
      const live = JSON.parse(output.mock.calls.at(-1)[0]).result.structuredContent;
      expect(live.recordsCount).toBeGreaterThan(1);
      const { eventId } = live.tools.at(-1);
      expect(eventId).toBeTruthy();
      await dispatchTool(205, "wls_status", { runId: plan.runId, eventId });
      const event = JSON.parse(output.mock.calls.at(-1)[0]).result.structuredContent;
      expect(event.records).toHaveLength(1);
      expect(event.records[0]).toMatchObject({ kind: "tool-finished", eventId });
    } finally {
      if (before === undefined) delete process.env.WL_PROJECT_ROOT; else process.env.WL_PROJECT_ROOT = before;
      output.mockRestore(); rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(["wls_route", "wls_explain"])("keeps %s read-only and includes a full-query hint", async name => {
    const server = startServer();
    const args = { task: "如何批量创建菜单？", runId: "no-plan" };
    const { result } = await server.call(1, "tools/call", { name, arguments: args });
    expect(result.content).toHaveLength(1);
    expect(result.content[0].text).toMatch(/SKILL\.md/);
    expect(result.structuredContent).toMatchObject({ action: { checksAllowed: false, businessWritesAuthorized: false },
      fullEvidence: { tool: name, detail: "full", reuseInput: true }, selectedSkills: ["menu-sync"] });
    const { result: full } = await server.call(2, "tools/call", { name, arguments: { ...args, detail: "full" } });
    expect(JSON.parse(full.content[1].text)).toEqual(full.structuredContent);
    expect(full.structuredContent.requiredFiles).toEqual(result.structuredContent.requiredFiles);
    expect(existsSync(path.join(projects.at(-1), ".wl-skills/state/kit/runs"))).toBe(false);
  });

  it("keeps the old JSON text contract on an explicit full plan and avoids false evidence on a split suggestion", async () => {
    const server = startServer();
    const name = "wls_task";
    const { result: split } = await server.call(1, "tools/call", { name, arguments: { task: "创建一个菜单并生成对应页面", runId: "split" } });
    expect(split.structuredContent).toMatchObject({ status: "ambiguous", fullEvidence: { tool: "wls_route" } });
    expect(split.structuredContent.recordPath).toBeUndefined();
    expect(split.content[0].text).not.toContain("wls_status");
    const { result } = await server.call(2, "tools/call", { name, arguments: { task: "修改页面文字", detail: "full" } });
    expect(JSON.parse(result.content[1].text)).toEqual(result.structuredContent);
    expect(result.structuredContent.ruleSnapshot).toBeDefined();
  });

  it("MCP dispatch rejects non-string names and prototype members without tool records", () => {
    const project = mkdtempSync(path.join(tmpdir(), "wl-kit-rpc-dispatch-"));
    try {
      const names = [null, true, 1, [], ["toString"], {}, "", " ", "toString", "constructor", "__proto__"];
      const requests = names.map((name, id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: {} } }));
      requests.push({ jsonrpc: "2.0", id: "method", method: "toString" }, { jsonrpc: "2.0", id: "alive", method: "ping" });
      const called = spawnSync(process.execPath, [SERVER], { cwd: project, env: { ...process.env, WL_PROJECT_ROOT: project }, input: requests.map(value => JSON.stringify(value)).join("\n") + "\n", encoding: "utf8", timeout: 30000 });
      expect(called.status).toBe(0);
      const replies = called.stdout.trim().split("\n").map(line => JSON.parse(line));
      expect(replies).toHaveLength(requests.length);
      for (let index = 0; index < names.length; index++) expect(replies[index]).toMatchObject({ id: index, error: { code: index < 8 ? -32602 : -32601 } });
      expect(replies.at(-2)).toMatchObject({ id: "method", error: { code: -32601 } });
      expect(replies.at(-1)).toEqual({ jsonrpc: "2.0", id: "alive", result: {} });
      expect(existsSync(path.join(project, ".wl-skills/state/kit/runs"))).toBe(false);
    } finally { rmSync(project, { recursive: true, force: true }); }
  });

  it("raw JSON-RPC rejects malformed envelopes before execution and replies to null IDs", () => {
    const project = mkdtempSync(path.join(tmpdir(), "wl-kit-rpc-envelope-"));
    try {
      const invalid = [null, true, 12, "raw", [], {},
        { jsonrpc: "1.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: 2 },
        { jsonrpc: "2.0", id: false, method: "ping" }, { jsonrpc: "2.0", id: {}, method: "ping" },
        { jsonrpc: "2.0", id: [], method: "ping" }, { jsonrpc: "2.0", id: 3, method: "ping", params: null },
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: false }];
      const lines = [" ", "{", ...invalid.map((value) => JSON.stringify(value)),
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
        JSON.stringify({ jsonrpc: "2.0", method: "tools/list" }),
        JSON.stringify({ jsonrpc: "2.0", id: null, method: "ping" }),
        JSON.stringify({ jsonrpc: "2.0", id: "alive", method: "ping" })];
      const called = spawnSync(process.execPath, [SERVER], { cwd: project, env: { ...process.env, WL_PROJECT_ROOT: project }, input: lines.join("\n") + "\n", encoding: "utf8", timeout: 30000 });
      expect(called.status).toBe(0);
      const replies = called.stdout.trim().split("\n").map((line) => JSON.parse(line));
      expect(replies).toHaveLength(invalid.length + 3);
      expect(replies[0]).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32700 } });
      for (let index = 0; index < invalid.length; index++) {
        const invalidParams = index >= invalid.length - 2;
        expect(replies[index + 1]).toMatchObject({ jsonrpc: "2.0", id: invalidParams ? invalid[index].id : null, error: { code: invalidParams ? -32602 : -32600 } });
      }
      expect(replies.at(-2)).toEqual({ jsonrpc: "2.0", id: null, result: {} });
      expect(replies.at(-1)).toEqual({ jsonrpc: "2.0", id: "alive", result: {} });
      expect(existsSync(path.join(project, ".wl-skills/state/kit/runs"))).toBe(false);
    } finally { rmSync(project, { recursive: true, force: true }); }
  });

  it("同一项目的两个写工具调用按顺序执行", async () => {
    const root = wlProject();
    const previousRoot = process.env.WL_PROJECT_ROOT;
    process.env.WL_PROJECT_ROOT = root;
    const descriptor = HANDLERS.wls_standard_env_apply;
    const original = descriptor.handle;
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const events = [];
    let release;
    let started;
    const firstStarted = new Promise((resolve) => { started = resolve; });
    const gate = new Promise((resolve) => { release = resolve; });
    descriptor.handle = async () => {
      events.push("start");
      if (events.filter((item) => item === "start").length === 1) {
        started();
        await gate;
      }
      events.push("end");
      return "ok";
    };
    try {
      const first = dispatchTool(101, "wls_standard_env_apply", {});
      await firstStarted;
      const second = dispatchTool(102, "wls_standard_env_apply", {});
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(events).toEqual(["start"]);
      release();
      await Promise.all([first, second]);
      expect(events).toEqual(["start", "end", "start", "end"]);
    } finally {
      descriptor.handle = original;
      write.mockRestore();
      if (previousRoot === undefined) delete process.env.WL_PROJECT_ROOT; else process.env.WL_PROJECT_ROOT = previousRoot;
    }
  });

  it("按客户端请求协商受支持协议版本", async () => {
    const server = startServer();
    const response = await server.call(1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(response.result.protocolVersion).toBe("2025-11-25");
    expect(response.result.instructions).toMatch(/dicts\.ts/);
  });

  it("tools/list 暴露风险 annotations 和写工具 outputSchema", async () => {
    const server = startServer();
    const response = await server.call(2, "tools/list");
    const dict = response.result.tools.find((tool) => tool.name === "wls_dict_upsert");
    expect(dict.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    expect(dict._meta.wl.businessIdempotent).toBe(true);
    expect(dict.outputSchema.required).toContain("state");
    const menu = response.result.tools.find((tool) => tool.name === "wls_menu_upsert");
    expect(menu.inputSchema.properties).toHaveProperty("planHash");
    expect(menu.outputSchema.required).toContain("state");
  });

  it("在加载后端配置前拒绝类型错误和未声明参数", async () => {
    const server = startServer();
    const response = await server.call(3, "tools/call", {
      name: "wls_role_query",
      arguments: { current: "1", extra: true },
    });
    expect(response.error).toMatchObject({ code: -32602 });
    expect(response.error.message).toMatch(/current.*number/);
    expect(response.error.message).toMatch(/extra.*未声明/);
    expect(response.result).toBeUndefined();
  });

  it("全量字典预览允许使用默认空参数", async () => {
    const server = startServer();
    const response = await server.call(4, "tools/call", {
      name: "wls_dict_upsert",
      arguments: {},
    });
    expect(response.error).toBeUndefined();
    expect(response.result.isError).toBe(true);
    expect(response.result.content[0].text).toMatch(/配置加载失败.*wl-skills update --mcp.*kit-sync\.local\.json/);
  });

  it("畸形 params 返回 -32602 且不会让 stdio 进程崩溃", async () => {
    const server = startServer();
    const invalid = await server.call(5, "tools/call", null);
    expect(invalid.error).toMatchObject({ code: -32602 });
    const ping = await server.call(6, "ping");
    expect(ping.result).toEqual({});
  });
  it.each([null, false, 0, []])("不把畸形 arguments %j 当默认空对象执行", async (arguments_) => {
    const server = startServer();
    const response = await server.call(7, "tools/call", { name: "wls_validate_page", arguments: arguments_ });
    expect(response.error).toMatchObject({ code: -32602 });
    expect(response.result).toBeUndefined();
  });
  it("分页不安全整数在启动原校验器前拒绝", async () => {
    const server = startServer();
    const response = await server.call(8, "tools/call", { name: "wls_validate_page", arguments: { offset: Number.MAX_SAFE_INTEGER + 1 } });
    expect(response.error).toMatchObject({ code: -32602 });
    expect(response.result).toBeUndefined();
  });
});
