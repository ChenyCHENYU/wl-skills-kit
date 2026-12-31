"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { resolveProjectPath } = require("../project-path");

const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_DIFF_ITEMS = 100;

function assertFlowJson(value) {
  if (!value || typeof value !== "object") throw new Error("审批流输入必须是 JSON 对象或数组");
  const remaining = [[value, 0]];
  let visited = 0;
  while (remaining.length) {
    const [item, depth] = remaining.pop();
    if (++visited > 100000 || depth > 64) throw new Error("审批流 JSON 的深度或元素数量超过限制");
    if (item === null || typeof item !== "object") continue;
    for (const [key, child] of Object.entries(item)) {
      if (key === "__proto__") throw new Error("审批流 JSON 不允许使用 __proto__ 键");
      remaining.push([child, depth + 1]);
    }
  }
  return value;
}

function readFlowFile(file, name, root) {
  if (typeof file !== "string" || path.isAbsolute(file) || !/\.json$/i.test(file)) {
    throw new Error(`${name}Path 必须是项目内的相对 JSON 路径`);
  }
  const target = resolveProjectPath(root, file);
  const info = fs.statSync(target);
  if (!info.isFile() || info.size > MAX_JSON_BYTES) throw new Error(`${name}Path 必须是 2 MiB 以内的普通文件`);
  try {
    return assertFlowJson(JSON.parse(fs.readFileSync(target, "utf8")));
  } catch (error) {
    throw new Error(`${name}Path 无法读取为审批流 JSON：${error.message}`, { cause: error });
  }
}

function readFlowInput(input, name, { root = process.cwd() } = {}) {
  const file = input[`${name}Path`];
  if (file !== undefined) {
    if (input[name] !== undefined) throw new Error(`${name} 和 ${name}Path 只能提供一个`);
    return readFlowFile(file, name, root);
  }
  if (input[name] === undefined) throw new Error(`请提供 ${name} 或 ${name}Path`);
  return assertFlowJson(input[name]);
}

function pointer(parent, child) {
  return `${parent}/${String(child).replace(/~/g, "~0").replace(/\//g, "~1")}`;
}

function previewValue(value) {
  if (value === undefined) return undefined;
  const json = JSON.stringify(value);
  return json.length <= 240 ? value : { preview: json.slice(0, 240), truncated: true };
}

function comparableBranches(before, after) {
  return before && after && typeof before === "object" && typeof after === "object" && Array.isArray(before) === Array.isArray(after);
}

function ownValue(object, key) {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

function compareFlowJson(current, desired) {
  const differences = [];
  let count = 0;
  function compare(before, after, location) {
    if (before === after) return;
    if (comparableBranches(before, after)) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of [...keys].sort()) {
        compare(ownValue(before, key), ownValue(after, key), pointer(location, key));
      }
      return;
    }
    count++;
    if (differences.length < MAX_DIFF_ITEMS) {
      differences.push({ path: location || "/", type: before === undefined ? "add" : after === undefined ? "remove" : "replace",
        before: previewValue(before), after: previewValue(after) });
    }
  }
  compare(current, desired, "");
  return { count, truncated: count > differences.length, differences };
}

function runFlowLocal(input, context) {
  const { validateImportPayload, generateTemplate } = require("./model");
  if (input.operation === "validate") {
    const result = validateImportPayload(readFlowInput(input, "payload", context), { autoFillHuaxin: input.autoFillHuaxin === true });
    const { payload, ...report } = result;
    return { ...report, state: report.ok ? "verified" : "invalid", ...(input.includePayload === true ? { payload } : {}) };
  }
  if (input.operation === "diff") {
    return { ok: true, state: "compared", ...compareFlowJson(readFlowInput(input, "current", context), readFlowInput(input, "desired", context)) };
  }
  if (input.operation === "generate") {
    const generated = generateTemplate(readFlowInput(input, "spec", context));
    const report = validateImportPayload(generated.payload);
    if (!report.ok) return { ok: false, state: "invalid", errors: report.errors, warnings: report.warnings };
    return { ok: true, state: "generated", ...generated, summary: report.summary, warnings: report.warnings };
  }
  throw new Error(`未知审批流本地操作：${input.operation}`);
}

module.exports = { compareFlowJson, readFlowInput, runFlowLocal };
