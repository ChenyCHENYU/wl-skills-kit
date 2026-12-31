"use strict";

// A user-selected, standalone folder is itself the adoption boundary. Never
// install in cwd implicitly, traverse user data or resolve a parent package.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { hostList, resolveIntegration, supportedHosts } = require("./project-integration.cjs");
const { inspectMcpConfiguration, mcpDefinition } = require("./mcp-config.cjs");
const { resolveHostProfile } = require("./host-profiles.cjs");
const { resolveScope } = require("./project-scope.cjs");
const COMMANDS = { kit: "wl-skills", ui: "wl-ui", design: "wl-skills-design", bd: "wl-skills-bd", test: "wl-skills-test" };
const SAMPLE = {
  design: "为采购审批编写需求设计说明书，先列出需要确认的业务问题",
  test: "为订单接口生成只读回归用例，先别执行",
  bd: "审查后端 Mapper 更新行数，检查重复提交风险",
  ui: "检查表单和日期选择器样式",
  kit: "检查前端页面规范"
};
const MARKER = ".wl-workspace.json";
const launch = (root, key) => path.join(root, "node_modules", "@agile-team", "wl-skills-" + key, "bin", COMMANDS[key] + ".js");

function invoke(root, bin, args) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: root, encoding: "utf8", timeout: 120000, maxBuffer: 16777216,
    env: { ...process.env, WL_PROJECT_ROOT: root, WL_TASK_RUN_ID: "" }
  });
  if (result.error || result.signal) throw result.error || new Error("子进程被中止 " + result.signal);
  return result;
}

function parseResult(result) {
  if (!result.status) {
    try { return JSON.parse(result.stdout); } catch { /* surface the native diagnostic below */ }
  }
  throw new Error((result.stderr || result.stdout || "没有收到工具回执").trim().slice(-1500));
}

function install(root, key, action, options) {
  const args = [action, ...options];
  if (key === "ui") args.push("--skills-only");
  const bin = launch(root, key);
  if (key === "bd") {
    args.push("--json", "--target", root);
    const { planHash, actions } = parseResult(invoke(root, bin, args));
    if (!planHash || actions?.some(item => /conflict/.test(item.action))) throw new Error("BD 更新存在冲突，请单独预览并处理。");
    args.push("--confirm", "--plan-hash", planHash);
  }
  const result = invoke(root, bin, args);
  if (result.status) parseResult(result);
}

function directory(dir) {
  try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  if (!fs.lstatSync(dir).isDirectory()) throw new Error("独立目录不能是链接或普通文件 " + dir);
}

function workspaceRoot(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 });
  directory(dir);
  const root = fs.realpathSync(dir);
  const marker = path.join(root, MARKER);
  if (!fs.readdirSync(root).length) fs.writeFileSync(marker, '{"wlWorkspace":1}\n', { flag: "wx", mode: 0o600 });
  if (!fs.existsSync(marker) || !fs.lstatSync(marker).isFile() || JSON.parse(fs.readFileSync(marker, "utf8")).wlWorkspace !== 1) {
    throw new Error("这是已有目录。请用 --dir 选择专用空目录，已有项目仍使用 init/update。");
  }
  return root;
}

function linkPackage(root, runtime, pkg, refresh) {
  const modules = path.join(root, "node_modules");
  directory(modules);
  directory(path.join(modules, "@agile-team"));
  const link = path.join(modules, pkg.name);
  const current = fs.lstatSync(link, { throwIfNoEntry: false });
  if (current && !current.isSymbolicLink()) throw new Error("此处已有实体依赖，请使用其原安装方式更新。");
  if (current && path.resolve(path.dirname(link), fs.readlinkSync(link)) === runtime) return false;
  if (current && !refresh) throw new Error("工具安装路径已变化。请用 workspace --refresh 显式更新此工作目录。");
  if (!current) fs.symlinkSync(runtime, link, process.platform === "win32" ? "junction" : "dir");
  else replaceLink(runtime, link);
  return true;
}

function replaceLink(runtime, link) {
  const next = link + "." + randomUUID();
  fs.symlinkSync(runtime, next, process.platform === "win32" ? "junction" : "dir");
  try { fs.renameSync(next, link); }
  catch (error) { fs.unlinkSync(next); throw error; }
}

function installFlags(key, options) {
  const flags = options.hosts ? ["--hosts", hostList(options.hosts).join(",")] : [];
  if (options.profile) {
    const profiles = { kit: ["wl-jh", "robot-admin"], ui: ["native-element", "legacy-jh-element"] };
    if (!profiles[key]?.includes(options.profile)) throw new Error("此包不支持该预设，请核对 --profile。");
    flags.push(key === "kit" ? "--kit-profile" : "--profile", options.profile);
  }
  return flags;
}

function inspect(root, pkg, host) {
  const profile = resolveHostProfile(host, pkg.name);
  const gateway = profile.gatewayPaths.find(file => fs.existsSync(path.join(root, file)));
  const recorded = require("./task-observability.cjs").installedMcpManifest(root, pkg.name);
  const mcp = inspectMcpConfiguration({ projectRoot: root, packageName: pkg.name, host,
    previous: recorded.managedMcp?.layoutVersion === 1 ? recorded.managedMcp.records ?? {} : {} });
  const server = mcpDefinition(pkg.name);
  const manual = mcp.status === "unsupported-manual" && server
    ? { command: process.execPath, args: [path.join(root, "node_modules", pkg.name, server.entry)], env: { WL_PROJECT_ROOT: root } } : undefined;
  return { host, gateway, mcp: mcp.status, manual, connection: "unverified" };
}

function needsUpdate(fresh, flags, options, installed, manifest, version) {
  return fresh || flags.length > 0 || options.refresh || !installed || JSON.parse(fs.readFileSync(manifest, "utf8")).version !== version;
}

function prepare(runtime, pkg, key, options) {
  const flags = installFlags(key, options);
  const root = resolveWorkspace(runtime, key, options);
  const fresh = linkPackage(root, runtime, pkg, options.refresh);
  const manifest = path.join(root, ".wl-skills/state", key, "manifest.json");
  const installed = fs.existsSync(manifest);
  if (needsUpdate(fresh, flags, options, installed, manifest, pkg.version)) install(root, key, installed ? "update" : "init", flags);
  const { scope } = resolveScope({ projectRoot: root, packageName: pkg.name });
  if (scope.status !== "applicable") throw new Error("独立目录未就绪 " + scope.reason);
  const policy = resolveIntegration({ projectRoot: root, packageKey: key });
  return { root, package: pkg.name, version: pkg.version, hosts: policy.hosts.map(host => inspect(root, pkg, host)),
    example: "$wl-skills-" + key + " " + SAMPLE[key] };
}

function request(root, key, input) {
  const file = ".request-" + randomUUID() + ".json";
  const target = path.join(root, file);
  fs.writeFileSync(target, JSON.stringify({ ...input, projectRoot: root }), { flag: "wx", mode: 0o600 });
  try {
    const envelope = parseResult(invoke(root, launch(root, key), ["protocol", "request", "--input-file", file]));
    if (!envelope.ok) throw new Error(envelope.error?.message || "请求未完成");
    return envelope.result;
  } finally { fs.unlinkSync(target); }
}

function resultText(item) {
  if (item.text) return item.text;
  const lines = ["请用 AI 编辑器打开 " + item.root, "放入需求、接口资料或测试文件，然后发送", item.example];
  for (const host of item.hosts) {
    const meaning = { configured: "MCP 已配置", "not-provided": "使用技能和命令行", "unsupported-manual": "MCP 需手动添加", "managed-project-relocated": "项目已移动，请用 workspace --refresh 更新路径" };
    lines.push(host.host + " · " + (host.gateway || "待核对规则入口") + " · " + (meaning[host.mcp] || host.mcp));
    if (host.manual) lines.push("手动配置 " + JSON.stringify(host.manual));
  }
  return lines.join("\n") + "\n仅核对本地文件。请在编辑器里确认加载和实际调用。";
}

function validInvocation(action, args) {
  if (action === "open") return args.length <= 1;
  return ["task", "status"].includes(action) && args.length === 2 && Boolean(args[1].trim());
}

function assertNotSync(values) {
  if (values.mcp || values.project || values.confirm || values["plan-hash"]) throw new Error("只有 sync 接受工程路径、--mcp 或确认参数");
}

function runAction(key, runtime, pkg, args, values) {
  const [action = "open", value] = args;
  if (action === "sync") return require("./workspace-sync.cjs").sync(args.slice(1), values, { install, inspect, launch });
  assertNotSync(values);
  if (action === "check") return require("./workspace-check.cjs").check({ key, runtime, pkg, args: args.slice(1), values }, { invoke, request, linkPackage, launch });
  if (!validInvocation(action, args)) throw new Error("用法见 workspace --help");
  if (action === "status") return readStatus(runtime, key, value, values);
  validateTaskOptions(action, values);
  const setup = prepare(runtime, pkg, key, values);
  if (action === "open") return setup;
  return runRequest(setup, key, action, value, values);
}

function validateTaskOptions(action, options) {
  if (options["run-id"] && action !== "task") throw new Error("--run-id 仅适用于 task 和 check");
}

function readStatus(runtime, key, value, options) {
  if (Object.keys(options).some(key => !["json", "dir"].includes(key))) throw new Error("status 只接受任务号、--dir 和 --json");
  const dir = path.resolve(options.dir || path.join(os.homedir(), "WL", "wl-skills-" + key));
  if (!fs.existsSync(path.join(dir, MARKER)) || !fs.existsSync(launch(dir, key))) throw new Error("找不到此包的独立目录。请核对 --dir 或先创建工作目录。");
  const root = resolveWorkspace(runtime, key, options);
  const bin = launch(root, key);
  if (fs.realpathSync(bin) !== path.join(runtime, "bin", COMMANDS[key] + ".js")) throw new Error("执行器路径不一致，请核对独立目录和版本。");
  const result = request(root, key, { operation: "status", runId: value, detail: "summary" });
  return { root, result, text: result.summary || "未找到任务记录" };
}

function runRequest(setup, key, action, value, values) {
  const input = { task: value, runId: values["run-id"] || process.env.WL_TASK_RUN_ID };
  const result = request(setup.root, key, { operation: action, ...input });
  return { ...setup, result, text: [result.notice?.summary || result.summary, "仅建立任务。用 AI 编辑器打开 " + setup.root, "$wl-skills-" + key + " " + value + "，沿用任务号 " + result.runId].join("\n") };
}

function main(argv) {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: Object.fromEntries([
      ...["json", "help", "refresh", "confirm", "mcp"].map(name => [name, { type: "boolean" }]),
      ...["dir", "project", "hosts", "profile", "plan-hash", "run-id"].map(name => [name, { type: "string" }])
    ]) });
    if (values.help) {
      console.log("--hosts: " + supportedHosts.join(","));
      console.log("workspace [--dir <专用空目录>] [--hosts codex,gemini] [--refresh]\nworkspace task <需求> | status <任务号> | check <Java 或测试文件/目录>\nworkspace sync --project <已接入的项目> [--mcp] [--confirm --plan-hash <预览值>]\n可加 --json。默认使用个人 WL 目录，不在当前目录初始化。");
      return 0;
    }
    if (Object.values(values).some(value => typeof value === "string" && !value.trim())) throw new Error("选项不能为空");
    const runtime = path.resolve(__dirname, "..");
    const pkg = require("../package.json");
    const key = pkg.name.replace("@agile-team/wl-skills-", "");
    const output = runAction(key, runtime, pkg, positionals, values);
    console.log(values.json ? JSON.stringify(output) : resultText(output));
    return output.exitCode || 0;
  } catch (error) { console.error("[WL] " + error.message); return 1; }
}

module.exports = { main, invoke, install, launch, request, linkPackage, inspect };

function resolveWorkspace(runtime, key, options) {
  const dir = path.resolve(options.dir || path.join(os.homedir(), "WL", "wl-skills-" + key));
  if (dir.startsWith(runtime + path.sep)) throw new Error("独立目录不可创建在工具包内部");
  const root = workspaceRoot(dir);
  if (root === runtime || root.startsWith(runtime + path.sep) || runtime.startsWith(root + path.sep)) throw new Error("工具与独立目录不可互相包含");
  return root;
}
