import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { core, runTaskAction, taskOptions } = require("../lib/task-integration");
const kit = fileURLToPath(new URL("../bin/wl-skills.js", import.meta.url));
const roots = [];
const scripts = Object.fromEntries(["lint", "typecheck", "test", "test:components", "check:styles", "test:e2e", "verify"]
  .map(script => [script, "touch runner-executed"]));

function write(root, file, content) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

function project(profile = "robot-admin", options = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kit-robot-guidance-")));
  roots.push(root);
  write(root, "package.json", JSON.stringify({ dependencies: { vue: "^3.5.0", "@agile-team/wl-skills-kit": "*" },
    wlSkills: { kit: { profile } }, scripts: options.scripts || scripts }));
  if (options.instructions !== false) write(root, "AGENTS.md", "# 本项目规范\n");
  return root;
}

function runCli(root, ...args) {
  const result = spawnSync(process.execPath, [kit, ...args, "--json"], { cwd: root, encoding: "utf8" });
  expect(result.stdout.trim(), result.stderr).not.toBe("");
  return { exitCode: result.status, output: JSON.parse(result.stdout) };
}

function seedScenario(root) {
  const scenario = JSON.parse(fs.readFileSync(new URL("../profiles/robot-admin/templates/list.scenario.example.json", import.meta.url), "utf8"));
  write(root, "list.json", JSON.stringify(scenario));
  write(root, "src/api/items.ts", `import { getData } from '@robot-admin/request-core/axios'
export const getItemListApi = (
  params: { page: number; pageSize: number; keyword?: string },
  signal?: AbortSignal,
): Promise<{ data: { list: { id: string; name: string }[]; total: number } }> => getData('/items', { params, signal })
`);
  write(root, "src/composables/useLatestRequest.ts", `export const useLatestRequest = () => {
  const run = (request: (signal: AbortSignal) => Promise<unknown>) => request(new AbortController().signal)
  return { loading: { value: false }, run }
}`);
  const imports = [
    ["vue", ["onMounted", "reactive", "ref", "shallowRef"]],
    ["../composables/useLatestRequest", ["useLatestRequest"]],
    ["naive-ui", ["NAlert", "NButton", "NCard", "NSpace", "NInput"]],
  ].flatMap(([source, names]) => names.map(name => `  const ${name}: typeof import('${source}')['${name}']`));
  write(root, "src/types/auto-imports.d.ts", ["export {}", "declare global {", ...imports, "}"].join("\n"));
  write(root, "src/types/components.d.ts", "export {}\ndeclare module 'vue' {\nexport interface GlobalComponents {\nC_Icon: unknown\nC_Table: unknown\n}\n}");
  return scenario.dir;
}

afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

describe("RobotAdmin project task evidence", () => {
  it("adds local instructions and native guidance without running external checks", () => {
    const projectRoot = project();
    const script = write(projectRoot, "mcp/server.ts", "throw new Error('Kit must not execute the native server')\n");
    write(projectRoot, ".vscode/mcp.json", '{"servers":{"robot-admin":{"command":"bun"}}}');
    write(projectRoot, "tests/latest-request.test.ts", "// existing unit test\n");
    const result = runTaskAction("task", { projectRoot, task: "生成普通订单查询列表页面", runId: "robot-native" });
    const status = runTaskAction("status", { projectRoot, runId: "robot-native" });
    expect(result.requiredFiles).toContain(path.join(projectRoot, "AGENTS.md"));
    expect(result.resources.find(({ resourceId }) => resourceId === "AGENTS.md")).toMatchObject({ present: true, sha256: expect.any(String) });
    expect(result.ruleSnapshot.files).toContainEqual(expect.objectContaining({ path: "AGENTS.md" }));
    expect(result.projectVerification.checks.map(check => check.argv)).toEqual([
      ["bun", "run", "lint"], ["bun", "run", "typecheck"], ["bun", "run", "test", "tests/latest-request.test.ts"], ["bun", "run", "test:components"],
    ]);
    expect(status).toMatchObject({ planStale: false, validationStatus: "unverified", pendingChecks: ["validate"], tools: [] });
    expect(status.notice.projectVerification.mcp).toMatchObject({ server: { path: path.relative(projectRoot, script), availability: "available" }, status: "unverified" });
    expect(status.notice.projectVerification.mcp.tools.map(tool => tool.name)).toEqual(["list_components", "get_component_api", "list_api_endpoints"]);
    expect(status.notice.projectVerification.checks.every(check => check.status === "unverified")).toBe(true);
    expect(fs.existsSync(path.join(projectRoot, "runner-executed"))).toBe(false);
  });

  it("invalidates an already planned task when the local instructions change or are added", () => {
    for (const instructions of [true, false]) {
      const projectRoot = project("robot-admin", { instructions });
      const runId = "robot-guide-refresh";
      const input = { projectRoot, task: "检查 Vue 页面", runId };
      runTaskAction("task", input);
      write(projectRoot, "AGENTS.md", "# 更新本项目规范\n");
      expect(runTaskAction("status", input)).toMatchObject({ ready: false, planStale: true, validationStatus: "stale" });
    }
  });

  it("refuses a project instruction link that points into another project", () => {
    const neighbor = project();
    const projectRoot = project("robot-admin", { instructions: false });
    fs.symlinkSync(path.join(neighbor, "AGENTS.md"), path.join(projectRoot, "AGENTS.md"));
    const result = runTaskAction("task", { projectRoot, task: "检查 Vue 页面", runId: "robot-scoped" });
    expect(result).toMatchObject({ ready: true, projectVerification: { instructions: { path: "AGENTS.md", availability: "outside-project" } } });
    expect(result.ruleSnapshot.files.some(({ path }) => path.endsWith("AGENTS.md"))).toBe(false);
  });

  it("chooses scoped checks, identifies absent scripts and distinguishes local route data from live permissions", () => {
    const projectRoot = project("robot-admin", { scripts: { lint: scripts.lint, typecheck: scripts.typecheck } });
    const result = runTaskAction("route", { projectRoot, task: "校验 Vue 页面表单、主题样式和路由页签交互" });
    const guidance = result.notice.projectVerification;
    expect(guidance.checks).toContainEqual(expect.objectContaining({ id: "check:styles", availability: "missing-script" }));
    expect(guidance.checks.some(check => check.id === "test:e2e")).toBe(true);
    expect(guidance.mcp.tools).toContainEqual(expect.objectContaining({ name: "list_routes", boundary: expect.stringContaining("本地模拟路由") }));
    expect(guidance.mcp.tools).toContainEqual(expect.objectContaining({ name: "get_preset_rules", boundary: expect.stringContaining("类型声明") }));
    const release = runTaskAction("route", { projectRoot, task: "校验 Vue 页面，发布前验收" });
    expect(release.notice.projectVerification.checks.map(check => check.id)).toEqual(["verify"]);
  });

  it("keeps Robot-specific guidance isolated from other profiles and honors prohibited checks", () => {
    const projectRoot = project();
    const explain = runTaskAction("route", { projectRoot, task: "校验 Vue 页面，别运行检查" });
    expect(explain.notice.projectVerification).toMatchObject({ checks: [], mcp: null });
    for (const profile of ["common", "wl-jh"]) {
      const result = runTaskAction("route", { projectRoot: project(profile), task: "检查 Vue 页面" });
      expect(result.notice.projectVerification).toBeUndefined();
      expect(result.requiredFiles.some(file => file.endsWith("/AGENTS.md"))).toBe(false);
    }
  });

  it("advances through actual render, byte verification and strict validation, keeping native checks pending", () => {
    const projectRoot = project();
    const target = seedScenario(projectRoot);
    const runId = "robot-delivery-evidence";
    const status = () => runTaskAction("status", { projectRoot, runId });
    const plan = runTaskAction("task", { projectRoot, task: "生成用户查询列表", targets: [target], runId });
    expect(plan.deliveryProgress.nextAction.code).toBe("prepare-scenario");
    const preview = runCli(projectRoot, "scenario", "render", "--input", "list.json", "--run-id", runId);
    expect(preview).toMatchObject({ exitCode: 0, output: { state: "preview" } });
    expect(status().tools).toEqual([]);
    const render = runCli(projectRoot, "scenario", "render", "--input", "list.json", "--confirm", "--run-id", runId);
    expect(render).toMatchObject({ exitCode: 0, output: { state: "generated", runId, receiptPath: expect.any(String) } });
    expect(status().deliveryProgress.nextAction.code).toBe("verify-source");
    const verify = runCli(projectRoot, "scenario", "verify", "--input", "list.json", "--page", target, "--run-id", runId);
    expect(verify).toMatchObject({ exitCode: 0, output: { ok: true, runId } });
    const check = runCli(projectRoot, "validate-page", target, "--strict", "--run-id", runId);
    expect(check.exitCode).toBe(0);
    const result = status();
    expect(result.deliveryProgress).toMatchObject({ status: "pending", stages: [
      { id: "scenario-output", status: "passed", tool: "scenario-verify" },
      { id: "kit-static", status: "passed", checkedFiles: 5 },
      { id: "project-native", status: "unverified", pendingChecks: ["lint", "typecheck", "test", "test:components"] },
    ], nextAction: { code: "verify-project", argv: ["bun", "run", "wl-skills", "verify-project", "--run-id", runId, "--check", "lint"] } });
    expect(result.notice.nextActions.filter(({ code }) => code === "page-delivery-next")).toEqual([
      expect.objectContaining({ stageAction: "verify-project" }),
    ]);
    expect(fs.existsSync(path.join(projectRoot, "runner-executed"))).toBe(false);
  });

  it("keeps current failures from sibling pages and replaces a failure after rerunning its own scope", () => {
    const projectRoot = project();
    const targets = ["src/views/users/index.vue", "src/views/roles/index.vue"];
    for (const target of targets) write(projectRoot, target, "<template><div /></template>\n");
    const runId = "robot-delivery-siblings";
    const status = () => runTaskAction("status", { projectRoot, runId });
    runTaskAction("task", { projectRoot, task: "检查 Vue 页面", targets, runId });
    const check = (target, success) => {
      const handle = core.beginExecution(taskOptions(projectRoot, { runId, tool: "validate", targets: [target] }));
      core.finishExecution(handle, { exitCode: success ? 0 : 1, validationStatus: success ? "passed" : "failed",
        checks: [{ id: "validate", status: success ? "passed" : "failed" }], checkedFiles: [target] });
    };
    check(targets[0], false);
    check(targets[1], true);
    expect(status().deliveryProgress).toMatchObject({ status: "failed", nextAction: { code: "fix-static-check" } });
    check(targets[0], true);
    expect(status().deliveryProgress).toMatchObject({ status: "pending", nextAction: { code: "verify-project" } });
  });
});
