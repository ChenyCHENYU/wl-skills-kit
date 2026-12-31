"use strict";

/**
 * protocol-cli.js — kit 的公开协议接线（薄层）
 *
 * 协议实现来自快照 integration-protocol.cjs（单源 conformance/support，勿改）；
 * 本文件只提供 kit 的能力目录、操作映射，并复用 task-integration 的原执行器。
 */

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const pkg = require("../package.json");
const capabilitiesDocument = require("./capabilities.json");
const { createProtocol } = require("./integration-protocol.cjs");
const integration = require("./task-integration");
const { invokeExecutor } = require("./executor-cli");
const { ExecutionError } = require("./executor-invoke.cjs");
const { projectToolContext, effectiveProjectKitProfile, profileInfo, profileBindingGuidance, packageResource, projectMcpTools, scopeAllowsKitBinding } = require("./project/profile-catalog.cjs");
const { kitScenarioActions } = require("./project/kit-profile.cjs");
const { assertProjectOwnership } = require("./project/target-scope.cjs");
const { isWithin } = require("./project-path");

const { COMMAND_CATALOG } = require("./command-catalog");
const BIN = "wl-skills";
const OPERATIONS = [
  { id: "route", summary: "只读任务判定：技能、基础约束、歧义与能力缺口", readOnly: true, required: ["task"], optional: ["context", "targets", "skill", "projectRoot"], sideEffects: "无写入", mapping: `${BIN} route --text "<task>" [--target <path>]` },
  { id: "explain", summary: "解释本次任务判定与约束（只读，不记录）", readOnly: true, required: ["task"], optional: ["context", "targets", "skill", "projectRoot"], sideEffects: "无写入", mapping: `${BIN} explain --text "<task>"` },
  { id: "task", summary: "判定并持久化任务计划（尚未执行业务动作）", readOnly: false, required: ["task"], optional: ["context", "runId", "targets", "skill", "projectRoot"], sideEffects: "写入 .wl-skills/state/kit/runs/ 下本包任务记录", mapping: `${BIN} task --text "<task>" [--run-id <id>]` },
  { id: "status", summary: "读取本包真实执行/校验记录与新鲜度", readOnly: true, required: [], optional: ["runId", "projectRoot"], sideEffects: "无写入", mapping: `${BIN} status [--run-id <id>]` },
  { id: "doctor-host", summary: "宿主入口静态诊断（不证明宿主已加载）", readOnly: true, required: [], optional: ["host", "projectRoot"], sideEffects: "无写入", mapping: `${BIN} doctor-host [--host <host>]` },
];

const COMMON_COMMANDS = new Set(["init", "update", "clean", "check", "profile", "config", "diff", "validate", "validate-page", "fix",
  "task", "route", "explain", "status", "doctor-host", "protocol"]);
const DIAGNOSTIC_COMMANDS = new Set(["check", "profile", "config", "diff", "route", "explain", "status", "doctor-host", "protocol"]);
const SETUP_COMMANDS = new Set(["init", "update"]);

function projectCommands(context, profile) {
  if (!context) return COMMAND_CATALOG;
  if (profile?.id === "wl-jh") return COMMAND_CATALOG.filter(({ name }) => name !== "verify-project");
  if (!profile) {
    const setup = scopeAllowsKitBinding(context.scope);
    return COMMAND_CATALOG.filter(({ name }) => DIAGNOSTIC_COMMANDS.has(name) || setup && SETUP_COMMANDS.has(name));
  }
  const actions = kitScenarioActions(profile);
  return COMMAND_CATALOG.flatMap(command => {
    if (profile.id === "robot-admin" && command.name === "validate") {
      return [{ ...command, args: `${command.args} [--changed-from <commit>]` }];
    }
    if (profile.id === "robot-admin" && command.name === "verify-project") return [command];
    if (COMMON_COMMANDS.has(command.name)) return [command];
    if (command.name !== "scenario" || !actions.length) return [];
    return [{ ...command, args: `<${actions.join("|")}>`, summary: "普通只读列表的场景校验、渲染与逐字节复验",
      sideEffects: "validate 与 verify 只读；render 默认预览，确认后写页面产物" }];
  });
}

function buildInventory(context) {
  const loadErrors = [];
  const profile = effectiveProjectKitProfile(context);
  const commands = projectCommands(context, profile);
  let skills = [];
  let mcpTools = [];
  try {
    skills = context && !profile ? [] : integration.taskCatalog(profile).map((skill) => ({
      id: skill.id, name: skill.name, description: skill.description, triggers: skill.triggers, triggerCondition: skill.triggerCondition,
      domain: skill.domain, baselinePolicy: skill.baselinePolicy, checks: skill.checks, rules: skill.rules, status: skill.status,
      entry: skill.path, resourceId: skill.path,
      resourcePath: packageResource(skill.path, skill.path.startsWith(".wl-skills/") ? `files/${skill.path}` : skill.path).physicalPath,
      execution: "instructional"
    }));
  } catch (error) {
    loadErrors.push(`skills 加载失败：${error.message}`);
  }
  try {
    const registry = require("../mcp/registry");
    mcpTools = projectMcpTools(registry.TOOLS || [], context)
      .map((tool) => ({ name: tool.name, summary: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations || {}, sideEffects: tool._meta?.wl?.sideEffects, businessReadOnly: tool._meta?.wl?.businessReadOnly, recordsOwnReceipt: tool._meta?.wl?.recordsOwnReceipt, write: (tool.annotations && tool.annotations.readOnlyHint === true) ? "readonly" : "guarded" }));
  } catch (error) {
    loadErrors.push(`mcpTools 加载失败：${error.message}`);
  }
  return { skills, commands, mcpTools, loadErrors };
}

function capabilities(context) {
  const listed = capabilitiesDocument.capabilities || [];
  if (!context) return listed;
  const diagnostics = listed.filter(({ id }) => id === "frontend.task-observability");
  const profile = effectiveProjectKitProfile(context);
  if (!profile) return diagnostics;
  if (profile.id === "wl-jh") return listed;
  const generation = profile.manifest.generators.length > 0;
  return [...diagnostics, { id: "frontend.delivery", intents: generation ? ["create", "validate"] : ["validate"],
    inputs: ["project-source", ...(generation ? ["reviewed-requirements", "project-api"] : [])],
    outputs: ["validation-findings", ...(generation ? ["vue-pages"] : [])] }];
}

function projectAvailability(context) {
  if (!context) return {};
  const kitProfile = context.profile ? profileInfo(context.profile) : null;
  return { projectRoot: context.projectRoot, kitProfile, effectiveMode: effectiveProjectKitProfile(context)?.id ?? null, availability: context.scope.status,
    profileBinding: profileBindingGuidance(kitProfile, context.scope) };
}

function makeProtocol(context, includeInventory = false) {
  const unavailable = context && !effectiveProjectKitProfile(context);
  return createProtocol({
    bin: BIN,
    packageName: pkg.name,
    packageVersion: pkg.version,
    capabilities: capabilities(context),
    constraints: { projectScope: { config: ".wl-skills-scope.json", schema: "lib/project-scope.schema.json", adoption: "own-manifest-or-direct-dependency-or-explicit-enable", inheritance: "never-across-project-boundaries", excluded: ["mobile", "unadopted-project", "aggregate-workspace"] },
      cliProjectRootPriority: ["explicit", "WL_PROJECT_ROOT", "cwd"],
      inventoryScope: context ? "current-project" : "package-catalog", ...projectAvailability(context),
      node: (pkg.engines && pkg.engines.node) || null, boundaryVersion: capabilitiesDocument.boundaryVersion || null },
    operations: unavailable ? OPERATIONS.filter(({ readOnly }) => readOnly) : OPERATIONS,
    executors: unavailable ? [] : require("./executors.json"),
    ...(includeInventory ? { inventory: buildInventory(context) } : {}),
  });
}

let publicProtocol;
function packageProtocol() { return publicProtocol ||= makeProtocol(null, true); }

function protocolProjectRoot(explicit) {
  if (explicit !== undefined && (typeof explicit !== "string" || !explicit.trim())) throw new Error("请提供非空的项目根目录");
  return path.resolve(explicit ?? (process.env.WL_PROJECT_ROOT || process.cwd()));
}

function assertSameProtocolRoot(payloadRoot, optionRoot) {
  if (payloadRoot === undefined || optionRoot === undefined) return;
  const canonical = (input) => {
    const root = protocolProjectRoot(input);
    return fs.existsSync(root) ? fs.realpathSync(root) : root;
  };
  if (canonical(payloadRoot) !== canonical(optionRoot)) throw new Error("请求中的 projectRoot 与 --project 不一致，请选择同一项目根目录");
}

function assertOwnedTargets(projectRoot, targets) {
  for (const target of targets) {
    const root = path.isAbsolute(target) && !isWithin(projectRoot, target) ? fs.realpathSync(projectRoot) : projectRoot;
    assertProjectOwnership(root, target);
  }
}

function runOperation(operation, input) {
  if (input.context?.pageScope !== undefined && (typeof input.context.pageScope !== "string" || !input.context.pageScope.trim())) {
    throw new Error("context.pageScope 必须为项目内范围清单路径字符串；未写入任务记录");
  }
  const normalized = {
    projectRoot: protocolProjectRoot(input.projectRoot),
    task: input.task,
    targets: Array.isArray(input.targets) ? input.targets : [],
    runId: input.runId,
    skill: input.skill,
    host: input.host,
    context: input.context,
    pageScope: input.context?.pageScope,
  };
  assertOwnedTargets(normalized.projectRoot, normalized.targets);
  return integration.runTaskAction(operation, normalized);
}

function invokeProjectExecutor(admitted) {
  try {
    assertOwnedTargets(admitted.projectRoot, admitted.parameters.targets);
  } catch (error) {
    throw new ExecutionError("invalid-executor-input", error.message);
  }
  return invokeExecutor(admitted);
}

function envelopeError(code, message, field) {
  return { protocolVersion: 1, package: pkg.name, packageVersion: pkg.version, operation: null, requestId: null, ok: false, error: { code, message, ...(field ? { field } : {}) }, diagnostics: [] };
}

function boundaryFeedback(result) {
    if (result.error?.code === "internal-error" && result.diagnostics?.some(message => message.includes("目标位于另一个项目边界"))) {
      return { ...result, error: { code: "invalid-input", field: "targets",
        message: "检查目标跨越工程。请为每个工程单独选择项目根目录，再提交该工程内的相对路径。不会沿用父目录的 Kit 预设。" } };
    }
    return result;
}

async function requestEnvelope(input, optionRoot) {
  if (input && Object.hasOwn(input, "pageScope")) {
    return envelopeError("invalid-input", "pageScope 不是协议顶层字段；请通过 task 的 context.pageScope 声明项目内范围清单", "pageScope");
  }
  const protocol = makeProtocol();
  if (!input || typeof input !== "object" || Array.isArray(input)) return protocol.request(input, runOperation);
  try {
    assertSameProtocolRoot(input.projectRoot, optionRoot);
  } catch (error) {
    return envelopeError("invalid-input", error.message, "projectRoot");
  }
  const selected = optionRoot === undefined ? input : { projectRoot: optionRoot, ...input };
  if (selected.operation !== "execute") {
    const result = await protocol.request(selected, runOperation);
    return boundaryFeedback(result);
  }
  const execute = { ...selected, projectRoot: selected.projectRoot === undefined ? protocolProjectRoot() : selected.projectRoot };
  return protocol.requestExecute(execute, { readStatus: (root, runId) => runOperation("status", { projectRoot: root, runId }), invoke: invokeProjectExecutor });
}

function describeCommand(argv) {
  const { values } = parseArgs({ args: argv, options: { project: { type: "string" }, json: { type: "boolean" } } });
  const selected = projectToolContext(protocolProjectRoot(values.project));
  const useProject = values.project !== undefined || Boolean(process.env.WL_PROJECT_ROOT) || selected.scope.reason !== "package-not-adopted-in-target-project";
  return (useProject ? makeProtocol(selected, true) : packageProtocol()).describe();
}

function requestOptions(argv) {
  return parseArgs({ args: argv, options: { "input-file": { type: "string" }, project: { type: "string" }, json: { type: "boolean" } } }).values;
}

function printRequestError(code, message, field) {
  console.log(JSON.stringify(envelopeError(code, message, field), null, 2));
  return 2;
}

async function runCli(argv) {
  const sub = argv[0];
  if (sub === "describe") {
    console.log(JSON.stringify(describeCommand(argv.slice(1)), null, 2));
    return 0;
  }
  if (sub === "request") {
    let options;
    try {
      options = requestOptions(argv.slice(1));
    } catch (error) {
      return printRequestError("invalid-input", error.message);
    }
    const file = options["input-file"];
    if (!file) return printRequestError("missing-input", "缺少必要输入：--input-file <request.json>", "input-file");
    let input;
    try {
      input = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
    } catch (error) {
      const message = error.code === "ENOENT" ? `请求文件不存在：${file}` : `请求文件无法解析：${error.message}`;
      return printRequestError("invalid-input", message, "input-file");
    }
    const envelope = await requestEnvelope(input, options.project);
    console.log(JSON.stringify(envelope, null, 2));
    return envelope.ok ? 0 : 2;
  }
  console.error("用法：");
  console.error("  wl-skills protocol describe [--project <path>] --json");
  console.error("  wl-skills protocol request --input-file <request.json> [--project <path>] --json");
  return 2;
}

module.exports = { get protocol() { return packageProtocol(); }, runOperation, runCli, OPERATIONS };
