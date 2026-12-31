"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Limit the number of reported diagnostics while preserving the full error count.
const TYPECHECK_ERROR_CAP = 50;

function spawnTypeChecker(bin, args, options) {
  const localBase = path.join(options.cwd, "node_modules", ".bin", bin);
  if (process.platform !== "win32") {
    return spawnSync(fs.existsSync(localBase) ? localBase : bin, args, options);
  }
  const command = fs.existsSync(localBase + ".cmd") ? localBase + ".cmd" : bin;
  return spawnSync("cmd.exe", ["/d", "/s", "/c", command, ...args], options);
}

function typeCheckSkipped(label, text, required = false) {
  return { issues: [{ level: required ? "error" : "warn", dir: label, text, rule: "K14" }], ran: false, errorCount: required ? 1 : 0 };
}

function typeCheckerEnvironment(root) {
  const localBin = path.join(root, "node_modules", ".bin");
  const currentPath = process.env.PATH || process.env.Path || "";
  return { ...process.env, PATH: `${localBin}${path.delimiter}${currentPath}` };
}

function findTypeChecker(root, env, candidates) {
  for (const bin of candidates) {
    try {
      const probe = spawnTypeChecker(bin, ["--version"], {
        cwd: root, env, encoding: "utf8", timeout: 20000,
      });
      if (probe.status === 0) return bin;
    } catch {
      // 继续探测下一个 checker
    }
  }
  return null;
}

function executeTypeChecker(checker, checkerArgs, root, env) {
  try {
    return { ok: true, result: spawnTypeChecker(checker, checkerArgs, {
      cwd: root, env, encoding: "utf8", timeout: 180000,
    }) };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

function parseTypeErrors(output) {
  const pattern = /^(.+?)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s*(.+)$/gm;
  const errors = new Map();
  for (const match of output.matchAll(pattern)) {
    errors.set(match[0], { file: match[1], line: match[2], code: match[4], msg: match[5] });
  }
  return [...errors.values()];
}

function unparsedTypeCheckResult(command, result, output, label, required = false) {
  if (result.status === 0) return { issues: [], ran: true, errorCount: 0 };
  const configError = /tsconfig|Cannot find module.*\.json|error TS6053|error TS5023|File not found/i.test(output);
  const detail = configError
    ? "（疑似 tsconfig 配置问题，非类型错误，请检查 tsconfig.json）"
    : "（无标准 TS 错误输出，请检查 tsconfig / 类型配置）";
  return {
    issues: [{ level: configError && !required ? "warn" : "error", dir: label,
      text: `${command} 退出码 ${result.status}${detail}`, rule: "K14" }],
    ran: true,
    errorCount: configError && !required ? 0 : 1,
  };
}

function relativeTypeErrorPath(root, file) {
  const absolute = path.isAbsolute(file) ? file : path.resolve(root, file);
  return path.relative(root, absolute).replace(/\\/g, "/") || file;
}

function isDependencyTypeError(root, error) {
  const rel = relativeTypeErrorPath(root, error.file);
  return rel === "node_modules" || rel.startsWith("node_modules/");
}

function formatProjectTypeIssues(root, errors) {
  return errors.slice(0, TYPECHECK_ERROR_CAP).map((error) => {
    const rel = relativeTypeErrorPath(root, error.file);
    return {
      level: "error",
      dir: path.dirname(rel) || ".",
      text: `${error.code} ${error.msg} (${path.basename(rel)}:${error.line})`,
      rule: "K14",
    };
  });
}

function formatDependencyTypeIssue(root, errors) {
  if (errors.length === 0) return [];
  const first = errors[0];
  const rel = relativeTypeErrorPath(root, first.file);
  return [{
    level: "warn",
    dir: "node_modules",
    text: `依赖包源码存在 ${errors.length} 个类型错误，未归因到业务项目；首项 ${first.code} ${first.msg} (${rel}:${first.line})`,
    rule: "K14",
  }];
}

function formatTypeCheckResult(root, errors) {
  const projectErrors = errors.filter((error) => !isDependencyTypeError(root, error));
  const dependencyErrors = errors.filter((error) => isDependencyTypeError(root, error));
  return {
    issues: [
      ...formatProjectTypeIssues(root, projectErrors),
      ...formatDependencyTypeIssue(root, dependencyErrors),
    ],
    errorCount: projectErrors.length,
  };
}

function typeCheckConfiguration(buildMode) {
  if (buildMode) {
    // RobotAdmin uses a solution tsconfig with empty files and project references.
    return { candidates: ["vue-tsc"], args: ["--build", "--force", "--noEmit", "--pretty", "false"] };
  }
  return { candidates: ["vue-tsc", "tsc"], args: ["--noEmit", "--noUnusedLocals", "--noUnusedParameters"] };
}

function runTypeCheck(root, options = {}) {
  const safeRoot = root || process.cwd();
  const label = path.basename(safeRoot) || ".";
  const required = options.required === true;
  if (!fs.existsSync(path.join(safeRoot, "tsconfig.json"))) {
    return typeCheckSkipped(label, "未发现 tsconfig.json，跳过类型检查 K14", required);
  }
  const env = typeCheckerEnvironment(safeRoot);
  const config = typeCheckConfiguration(options.buildMode);
  const checker = findTypeChecker(safeRoot, env, config.candidates);
  if (!checker) {
    return typeCheckSkipped(label, `未发现 ${config.candidates.join(" / ")}，跳过类型检查 K14（建议安装后纳入 CI）`, required);
  }
  const execution = executeTypeChecker(checker, config.args, safeRoot, env);
  if (!execution.ok) return typeCheckSkipped(label, `类型检查执行异常：${execution.error}`, required);
  const { result } = execution;
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  const errors = parseTypeErrors(output);
  if (errors.length === 0) return unparsedTypeCheckResult(`${checker} ${config.args[0]}`, result, output, label, required);
  const formatted = formatTypeCheckResult(safeRoot, errors);
  return { ...formatted, ran: true };
}

module.exports = { runTypeCheck, TYPECHECK_ERROR_CAP };
