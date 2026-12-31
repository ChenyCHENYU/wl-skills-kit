"use strict";

const { readFlowInput } = require("./tools");
const { LOCAL_OPERATIONS, QUERY_OPERATIONS, CHANGE_OPERATIONS, PLAN_OPERATION } = require("./operations");

const VALUE_FLAGS = new Set(["--input", "--project", "--run-id", "--plan-hash"]);
const BOOLEAN_FLAGS = new Set(["--confirm", "--json"]);

function readFlagValue(flag, value) {
  if (!value || value.startsWith("-")) throw new Error(`${flag} 缺少参数值`);
  return value;
}

function parseFlags(argv) {
  const flags = new Map();
  const positional = [];
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (!token.startsWith("-")) { positional.push(token); continue; }
    const equals = token.indexOf("=");
    const flag = equals < 0 ? token : token.slice(0, equals);
    if (flags.has(flag)) throw new Error(`参数重复：${flag}`);
    if (VALUE_FLAGS.has(flag)) {
      const value = equals < 0 ? argv[++index] : token.slice(equals + 1);
      flags.set(flag, readFlagValue(flag, value));
    } else {
      if (equals >= 0 || !BOOLEAN_FLAGS.has(flag)) throw new Error(`flow 不接受参数 ${token}`);
      flags.set(flag, true);
    }
  }
  return { flags, positional };
}

function parse(argv) {
  const { flags, positional } = parseFlags(argv);
  if (positional.length !== 2 || !flags.has("--input")) {
    throw new Error("用法：wl-skills flow <operation> --input <项目内请求.json> [--run-id <id>] [--confirm --plan-hash <hash>]");
  }
  validateConfirmationFlags(positional[1], flags);
  if (flags.has("--plan-hash") && !/^[a-f0-9]{64}$/.test(flags.get("--plan-hash"))) throw new Error("--plan-hash 必须使用预览返回的 SHA-256 值");
  return { operation: positional[1], flags };
}

function validateConfirmationFlags(operation, flags) {
  if (operation === PLAN_OPERATION) {
    if (flags.has("--confirm")) throw new Error("计划查询和取消不能使用 --confirm");
    return;
  }
  if (flags.has("--confirm") !== flags.has("--plan-hash")) throw new Error("执行写入须同时提供 --confirm 和 --plan-hash");
}

function formatFlowHelp() {
  return [
    "用法：wl-skills flow <operation> --input <项目内请求.json> [--run-id <id>]",
    `离线操作：${LOCAL_OPERATIONS.join(" / ")}`,
    `平台查询：${QUERY_OPERATIONS.join(" / ")}`,
    `平台变更：${CHANGE_OPERATIONS.join(" / ")}`,
    `计划管理：${PLAN_OPERATION}（查询单个计划或取消时使用 --plan-hash）`,
    "平台变更默认预览。明确确认后追加 --confirm --plan-hash <hash>，沿用相同输入。",
    "项目内使用说明：approval-flow Skill → USAGE.md。",
  ].join("\n");
}

function errorMessage(result) {
  const details = result.structuredContent;
  if (!result.isError || details?.message || details?.errors?.length || typeof result.text !== "string") return {};
  return { message: result.text };
}

async function callRegisteredFlow(input, root, requestPath) {
  const { HANDLERS } = require("../../mcp/registry");
  const { flowToolName } = require("../../mcp/tools/flow-template");
  const { validateSchema } = require("../../mcp/schema-validator");
  const { beginMcpTool, finishMcpTool } = require("../task-integration");
  const desc = HANDLERS[flowToolName(input.operation)];
  if (!desc) throw new Error(`未知审批流操作：${input.operation}`);
  const args = { ...input };
  if (!Object.hasOwn(desc.inputSchema.properties, "operation")) delete args.operation;
  const validation = validateSchema(desc.inputSchema, args);
  if (!validation.valid) throw new Error(validation.errors.join("；"));
  const execution = beginMcpTool(desc, args, { root, requestPath });
  let result;
  try {
    result = await desc.handle({ ...args, runId: execution.metadata.runId }, { root });
  } catch (error) {
    result = { isError: true, structuredContent: { ok: false, state: "blocked", message: error.message } };
  }
  const receipt = finishMcpTool(execution, desc, result);
  return { ...result, structuredContent: { ...result.structuredContent, ...errorMessage(result), execution: receipt } };
}

async function runFlowCli(argv, root) {
  try {
    const { operation, flags } = parse(argv);
    const requestPath = flags.get("--input");
    const input = readFlowInput({ requestPath }, "request", { root });
    if (Array.isArray(input) || ["operation", "confirmApply", "planHash", "runId"].some((key) => Object.hasOwn(input, key))) {
      throw new Error("审批流 CLI 请求须为对象，操作、确认、计划哈希和运行编号通过命令行传入");
    }
    const response = await callRegisteredFlow({ ...input, operation,
      ...(flags.has("--confirm") ? { confirmApply: true } : {}),
      ...(flags.has("--plan-hash") ? { planHash: flags.get("--plan-hash") } : {}),
      ...(flags.has("--run-id") ? { runId: flags.get("--run-id") } : {}) }, root, requestPath);
    console.log(JSON.stringify(response.structuredContent, null, 2));
    return response.isError || response.structuredContent?.ok === false ? 1 : 0;
  } catch (error) {
    console.log(JSON.stringify({ ok: false, state: "blocked", message: error.message }));
    return 1;
  }
}

module.exports = { formatFlowHelp, runFlowCli };
