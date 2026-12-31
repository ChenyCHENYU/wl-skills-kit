"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { assertProjectOwnership } = require("./target-scope.cjs");

const ESLINT = "eslint.config.cjs";
const ALTERNATIVE_ESLINT = ["js", "mjs", "ts", "mts", "cts"].map(extension => `eslint.config.${extension}`);
const SHEBANG = "#!/usr/bin/env sh\n";

const PRE_COMMIT =
    "#!/usr/bin/env sh\n" +
    "# wl-skills-hook-v2" + "\n" +
    "# wl-skills-kit 自动管理：提交前规范检测（error 阻断提交）\n" +
    "# 如果 node_modules 不存在或 kit 未安装，优雅跳过，不阻断提交\n" +
    'if [ -f "node_modules/@agile-team/wl-skills-kit/bin/wl-skills.js" ]; then\n' +
    '  node node_modules/@agile-team/wl-skills-kit/bin/wl-skills.js validate --pre-commit\n' +
    "  if [ $? -ne 0 ]; then\n" +
    '    echo ""\n' +
    '    echo "  ✖ 规范检测未通过，提交已阻断。修复后重新 git add + git commit"\n' +
    "    exit 1\n" +
    "  fi\n" +
    "else\n" +
    '  echo "  ⚠ wl-skills-kit 未安装（node_modules 中未找到），跳过提交前检测"\n' +
    "fi\n";

const PRE_PUSH =
    "#!/usr/bin/env sh\n" +
    "# wl-skills-prepush-hook-v1" + "\n" +
    "# wl-skills-kit 自动管理：推送前全量类型检查（K14，error 阻断推送）\n" +
    "# 含 vue-tsc/tsc --noEmit，体积较大故放 pre-push 而非 pre-commit\n" +
    "# 如果 node_modules 不存在或 kit 未安装，优雅跳过，不阻断推送\n" +
    'if [ -f "node_modules/@agile-team/wl-skills-kit/bin/wl-skills.js" ]; then\n' +
    '  node node_modules/@agile-team/wl-skills-kit/bin/wl-skills.js validate --typecheck\n' +
    "  if [ $? -ne 0 ]; then\n" +
    '    echo ""\n' +
    '    echo "  ✖ 类型检查/规范检测未通过，推送已阻断（K14 类型错误零容忍）"\n' +
    '    echo "  → 修复后重新 git push，或单独 commit 后用 --no-verify 跳过（CI 仍会拦截）"\n' +
    "    exit 1\n" +
    "  fi\n" +
    "else\n" +
    '  echo "  ⚠ wl-skills-kit 未安装，跳过推送前类型检查"\n' +
    "fi\n";

const HOOKS = new Map([
  [".husky/pre-commit", PRE_COMMIT],
  [".husky/pre-push", PRE_PUSH],
]);

function digest(body) {
  return createHash("sha256").update(body).digest("hex");
}

function stat(root, relative) {
  return fs.lstatSync(path.join(root, relative), { throwIfNoEntry: false });
}

function readLocalFile(root, relative) {
  const entry = stat(root, relative);
  if (!entry) return null;
  if (!entry.isFile() || entry.isSymbolicLink()) return undefined;
  const buffer = fs.readFileSync(assertProjectOwnership(root, relative));
  const text = buffer.toString("utf8");
  return buffer.equals(Buffer.from(text, "utf8")) ? text : undefined;
}

function previousWlInfrastructure(manifest) {
  if (!manifest || Object.hasOwn(manifest, "managedInfrastructure")) return false;
  const { kitProfile, integration } = manifest;
  const profile = kitProfile ?? integration?.kitProfile;
  return (profile?.id ?? "wl-jh") === "wl-jh" && (integration?.integration ?? "expanded") === "expanded";
}

function item(path, action, extra = {}) {
  return { path, action, ...extra };
}

function preserved(relative, record, reason = "已修改或所有权不明，请核对当前预设的安装需求") {
  return item(relative, "preserve", { record, reason });
}

function planLinter(root, want, previous, legacy, template) {
  if (!want && !previous && !legacy) return null;
  const existing = readLocalFile(root, ESLINT);
  if (existing === null) {
    return want ? item(ESLINT, "write", { before: null, content: template, record: { hash: digest(template) } }) : null;
  }
  if (existing === undefined) return preserved(ESLINT, previous, "已有配置不是项目内普通文件");
  return planExistingLinter(existing, want, previous, legacy, template);
}

function planExistingLinter(existing, want, previous, legacy, template) {
  const owned = previous || (legacy && existing === template ? { hash: digest(template) } : null);
  if (!owned) return legacy && existing.includes("ESLint Flat Config 模板 — wl-skills-kit 生成")
    ? preserved(ESLINT, null, "旧版生成配置已修改，保留并请核对 ESLint 生效入口") : null;
  if (digest(existing) !== owned.hash) return preserved(ESLINT, owned, "已有受管配置包含本地修改，请核对 ESLint 生效入口");
  if (!want) return item(ESLINT, "remove", { before: existing });
  return existing === template ? item(ESLINT, "none", { record: owned })
    : item(ESLINT, "write", { before: existing, content: template, record: { hash: digest(template) } });
}

function blockLocation(existing, body) {
  const index = existing.indexOf(body);
  if (index < 0 || existing.indexOf(body, index + 1) >= 0) return -1;
  return index === 0 || existing[index - 1] === "\n" ? index : -1;
}

function legacyHookRecord(existing, full, body, index, legacy) {
  if (!legacy || index < 0) return null;
  const whole = existing === full;
  return { hash: digest(body), whole, separator: index > 1 && existing.slice(index - 2, index) === "\n\n" ? "\n" : "",
    ...(whole ? { fullHash: digest(full) } : {}) };
}

function planHookWrite(relative, existing, full, body) {
  const whole = existing === null;
  const separator = !existing ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
  const content = whole ? full : existing + separator + body;
  return item(relative, "write", { before: existing, content, executable: whole,
    record: { hash: digest(body), whole, separator, ...(whole ? { fullHash: digest(full) } : {}) } });
}

function retireHook(relative, existing, body, index, record) {
  if (record.whole && record.fullHash === digest(existing)) return item(relative, "remove", { before: existing });
  if (index < 0 || record.hash !== digest(body)) return preserved(relative, record, "本地改过的 Kit 钩子区块需要人工核对");
  const separator = ["\n", "\n\n"].includes(record.separator) && existing.slice(0, index).endsWith(record.separator)
    ? record.separator.length : 0;
  const prefix = existing.slice(0, index - separator);
  const suffix = existing.slice(index + body.length);
  const content = joinHookRemainder(prefix, suffix);
  return item(relative, "write", { before: existing, content, retirement: true });
}

function joinHookRemainder(prefix, suffix) {
  const delimiter = prefix && suffix && !prefix.endsWith("\n") && !suffix.startsWith("\n") ? "\n" : "";
  return prefix + delimiter + suffix;
}

function planHook({ root, relative, full, enabled, previous, legacy, parentOrdinary }) {
  if (!enabled && !previous && !legacy) return null;
  if (!parentOrdinary) return previous ? preserved(relative, previous, "钩子目录不是项目内普通目录") : null;
  const existing = readLocalFile(root, relative);
  const body = full.slice(SHEBANG.length);
  if (existing === null) return enabled ? planHookWrite(relative, null, full, body) : null;
  if (existing === undefined) return preserved(relative, previous, "已有钩子不是项目内普通文件");
  return planExistingHook(existing, body, { relative, full, enabled, previous, legacy });
}

function planExistingHook(existing, body, { relative, full, enabled, previous, legacy }) {
  const index = blockLocation(existing, body);
  const record = previous || legacyHookRecord(existing, full, body, index, legacy);
  if (record) {
    if (!enabled) return retireHook(relative, existing, body, index, record);
    return index < 0 || record.hash !== digest(body) ? preserved(relative, record) : item(relative, "none", { record });
  }
  if (/wl-skills(?:-kit|-hook|-prepush|\s+validate\b)/u.test(existing)) return preserved(relative, null, "已有 Kit 相关钩子，先核对项目维护的脚本");
  return enabled ? planHookWrite(relative, existing, full, body) : null;
}

function planInstallInfrastructure(root, policy, manifest, template, cleaning = false) {
  const enabled = !cleaning && policy.kitProfile.id === "wl-jh" && policy.integration === "expanded";
  const recorded = manifest?.managedInfrastructure || {};
  const legacy = previousWlInfrastructure(manifest);
  if (!enabled && !legacy && Object.keys(recorded).length === 0) return [];
  return planPresentInfrastructure({ root, enabled, recorded, legacy, template });
}

function planPresentInfrastructure({ root, enabled, recorded, legacy, template }) {
  const alternateLinter = ALTERNATIVE_ESLINT.some(relative => stat(root, relative));
  const husky = stat(root, ".husky");
  const parentOrdinary = Boolean(husky?.isDirectory() && !husky.isSymbolicLink());
  const hooksEnabled = enabled && parentOrdinary && Boolean(stat(root, ".git"));
  const linter = planLinter(root, enabled && !alternateLinter && template !== null, recorded[ESLINT], legacy, template);
  const hooks = [...HOOKS].map(([relative, full]) => planHook({
    root, relative, full, enabled: hooksEnabled, previous: recorded[relative], legacy, parentOrdinary,
  }));
  return [linter, ...hooks].filter(Boolean);
}

function infrastructureTargets(items) {
  return items.filter(row => row.action === "write" || row.action === "remove").map(row => row.path);
}

function infrastructureRecords(items) {
  return Object.fromEntries(items.filter(item => item.record).map(row => [row.path, row.record]));
}

function applyInstallInfrastructure(items, { root, dryRun, write, remove, report, beforeWrite }) {
  for (const row of items) {
    if (row.action === "none") continue;
    if (!dryRun && (row.action === "write" || row.action === "remove")) {
      if (readLocalFile(root, row.path) !== row.before) throw new Error(`${row.path} 在安装预览后已变更，请重试`);
      const file = assertProjectOwnership(root, row.path);
      beforeWrite?.(row.path);
      if (row.action === "remove") remove(file);
      else {
        write(file, row.content);
        if (row.executable) fs.chmodSync(file, 0o755);
      }
    }
    report(row);
  }
}

module.exports = { applyInstallInfrastructure, infrastructureRecords, infrastructureTargets, planInstallInfrastructure };
