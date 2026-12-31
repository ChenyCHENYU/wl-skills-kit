"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { resolveProjectPath } = require("./project-path");

/** Command-specific options prevent an ignored flag from silently widening a check. */
const VALUE_FLAGS = new Set(["--target", "--project", "--run-id", "--page-verifier", "--profile-base", "--changed-from"]);
const BOOLEAN_FLAGS = new Set(["--json", "--strict", "--pre-commit", "--typecheck", "--help", "-h"]);

function readFlag(args, index) {
  const argument = args[index];
  const flag = argument.split("=")[0];
  if (BOOLEAN_FLAGS.has(flag)) {
    if (argument !== flag) throw new Error(`${flag} 使用独立布尔开关；不接受未实现的等号值`);
    return {index, flag};
  }
  if (!VALUE_FLAGS.has(flag)) throw new Error(`validate 不支持参数 ${flag}，请查看该命令帮助`);
  const hasEquals = argument.includes("=");
  const value = hasEquals ? argument.slice(argument.indexOf("=") + 1) : args[index + 1];
  if (!value || !value.trim() || value.startsWith("-")) throw new Error(`${flag} 缺少有效值；未启动校验或写入记录`);
  return {index:hasEquals ? index : index + 1, flag, value};
}

function flagTargets(args) {
  const targets = [];
  let changedRange = false;
  for (let index = 0; index < args.length; index++) {
    if (!args[index].startsWith("-")) continue;
    const {index: nextIndex, flag, value} = readFlag(args,index);
    index = nextIndex;
    if (flag === "--target") targets.push(value);
    if (flag === "--changed-from") {
      if (changedRange) throw new Error("validate 只接受一个 --changed-from 基线。");
      changedRange = true;
    }
  }
  return { targets, changedRange };
}

function validationScope(args, positionals, pageRoot) {
  if (!["validate", "validate-page"].includes(positionals[0])) return positionals[1] || "src/views";
  const { targets, changedRange } = flagTargets(args);
  if (targets.length > 1 || positionals.length > 2) throw new Error("validate 只接受一个文件/目录范围，不静默忽略额外目标");
  if (targets.length && positionals[1] && targets[0] !== positionals[1]) throw new Error("validate 的位置目标与 --target 冲突");
  const target = [targets[0], positionals[1]].find(Boolean);
  if (target) return target;
  return defaultTarget(changedRange, pageRoot);
}

function defaultTarget(changedRange, pageRoot) {
  if (changedRange) return ".";
  return pageRoot ? pageRoot() : "src/views";
}

/** A page entry has an explicit owning directory; other files do not imply one. */
function validationPageScope(projectRoot, requestedTarget, { acceptFile } = {}) {
  const target = resolveProjectPath(projectRoot, requestedTarget, { allowRoot: true });
  const details = fs.statSync(target, { throwIfNoEntry: false });
  if (!details || details.isDirectory()) return relativeScope(projectRoot, target);
  if (details.isFile() && path.basename(target) !== "index.vue" && acceptFile?.(relativeScope(projectRoot, target))) return relativeScope(projectRoot, target);
  if (!details.isFile() || path.basename(target) !== "index.vue") {
    throw new Error("validate 文件目标只支持页面 index.vue；其他文件请明确指定所属页面目录，不自动扩大扫描范围");
  }
  return relativeScope(projectRoot, path.dirname(target));
}

function relativeScope(projectRoot, target) {
  return path.relative(projectRoot, target).split(path.sep).join("/") || ".";
}

module.exports = {validationScope, validationPageScope};
