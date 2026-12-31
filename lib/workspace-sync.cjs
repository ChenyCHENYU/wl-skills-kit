"use strict";

// Diagnose the installed set without loading any consumer code. On explicit
// confirmation, each native installer still owns its preflight and conflict rules.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { readProjectConfig, resolveIntegration, selectedMcpHosts } = require("./project-integration.cjs");
const { resolveScope } = require("./project-scope.cjs");
const { inspectRuntime, installedMcpManifest } = require("./task-observability.cjs");
const { inspectMcpConfiguration } = require("./mcp-config.cjs");
const { DEFAULT_PACKAGES } = require("./shared-distribution.cjs");
const digest = data => createHash("sha256").update(data).digest("hex");
const localFile = (file, root) => file.startsWith(root + path.sep);

function profiles(root, config) {
  const file = path.join(root, ".wl-ui-profile.json");
  let ui = null;
  if (fs.existsSync(file)) {
    if (!fs.lstatSync(file).isFile()) throw new Error("需核对 UI 预设路径");
    ui = JSON.parse(fs.readFileSync(file, "utf8")).profile;
  }
  const kit = config.kit?.profile || null;
  return { kit, ui, kitSource: kit ? "wlSkills.kit.profile" : "未显式指定", uiSource: ui ? ".wl-ui-profile.json" : "未显式指定",
    review: Boolean(kit && ui && ((kit === "wl-jh") !== (ui === "legacy-jh-element"))) };
}

function hostState(root, pkg, host, active, api) {
  const info = api.inspect(root, pkg, host);
  const { files } = inspectMcpConfiguration({ projectRoot: root, packageName: pkg.name, host });
  const fileHashes = files.map(name => {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) return [name, null];
    if (!localFile(fs.realpathSync(file), root) || !fs.lstatSync(file).isFile() || fs.statSync(file).size > 1048576) return [name, "review"];
    return [name, digest(fs.readFileSync(file))];
  });
  return { ...info, active, fileHashes };
}

function decide({ key, scope, runtime, binHash, hosts }) {
  if (scope !== "applicable" || runtime !== "aligned" || !binHash) return "review-installation";
  if (key === "design") return "skill-only";
  const selected = hosts.filter(h => h.active);
  if (!selected.length) return "excluded";
  if (selected.some(h => !["configured", "missing", "missing-server", "unsupported-manual", "managed-project-relocated"].includes(h.mcp))) return "review-conflict";
  if (selected.some(h => ["missing", "missing-server", "managed-project-relocated"].includes(h.mcp))) return "update";
  return selected.some(h => h.manual) ? "manual" : "configured";
}

function binIdentity(root, key, name, api) {
  const bin = api.launch(root, key);
  if (!fs.existsSync(bin)) return null;
  const real = fs.realpathSync(bin);
  const folder = fs.realpathSync(path.join(root, "node_modules", name));
  if (!localFile(real, folder) || !fs.statSync(real).isFile()) return null;
  return digest(real + "\n" + digest(fs.readFileSync(real)));
}

function inspectPackage(root, key, api, enable) {
  const name = "@agile-team/wl-skills-" + key;
  const { scope } = resolveScope({ projectRoot: root, packageName: name });
  const runtime = inspectRuntime(root, { packageName: name });
  if (!scope.adopted && !runtime.distributedVersion && !runtime.localVersion) return null;
  const recorded = installedMcpManifest(root, name);
  const policy = resolveIntegration({ projectRoot: root, packageKey: key, recorded, mcp: enable ? true : undefined });
  const active = selectedMcpHosts(policy);
  const hosts = policy.hosts.map(host => hostState(root, { name }, host, active.includes(host), api));
  const item = { key, scope: scope.status, runtime: runtime.status, installed: runtime.localVersion, gatewayVersion: runtime.distributedVersion,
    hosts, manifestHash: digest(JSON.stringify(recorded)), binHash: binIdentity(root, key, name, api) };
  return { ...item, action: decide(item) };
}

function plan(root, api, enable) {
  const config = readProjectConfig(root);
  const policy = resolveIntegration({ projectRoot: root });
  const packages = DEFAULT_PACKAGES.map(key => inspectPackage(root, key, api, enable && config.value.packages?.[key]?.mcp !== false)).filter(Boolean);
  const preview = { root, enable, mcp: policy.mcp, saved: config.value.mcp ?? null, profiles: profiles(root, config.value),
    configHash: digest(JSON.stringify(config.value)), packages };
  return { ...preview, planHash: digest(JSON.stringify(preview)) };
}

const label = { update: "可补齐", "review-installation": "核对安装及版本", "review-conflict": "保留冲突配置，请人工核对",
  "skill-only": "仅技能和 CLI", manual: "需要手动配置", configured: "服务已配置", excluded: "不在启用范围" };

function syncHint(state) {
  if (state.enable) return "确认后为列出的包启用 MCP，保留单包明确关闭的设置。";
  if (state.mcp) return "按各包已选宿主检查 MCP";
  return "项目已关闭 MCP。保留现有选择。如需启用，请使用对应包的 update --mcp 或在本命令追加 --mcp 预览。";
}

function describe(state) {
  const lines = [state.root, syncHint(state)];
  for (const p of state.packages) {
    lines.push(p.key + " · " + label[p.action] + " · " + p.hosts.map(h => h.host + " " + h.mcp).join(" / "));
    for (const h of p.hosts) if (h.active && h.manual) lines.push("手动配置 " + JSON.stringify(h.manual));
  }
  if (state.profiles.review) lines.push("请核对 Kit / UI 各自预设，不自动切换。");
  if (state.packages.some(p => p.action === "update")) {
    lines.push("确认后按当前选择运行所列包的本地 update，按原安装器同步技能入口和配置。仅在你信任该工程及本地工具时给原命令追加");
    lines.push((state.enable ? "--mcp " : "") + "--confirm --plan-hash " + state.planHash);
  }
  if (!state.packages.length) lines.push("未发现已接入的工具包，请先确认目录。");
  lines.push("这是本地配置诊断，仍需在编辑器核对连接和工具调用。");
  return lines.join("\n");
}

function apply(preview, api) {
  const results = [];
  for (const item of preview.packages.filter(p => p.action === "update")) {
    try {
      const { root } = preview;
      if (item.binHash !== binIdentity(root, item.key, "@agile-team/wl-skills-" + item.key, api)) throw new Error("执行入口变化，请重新预览");
      api.install(root, item.key, "update", preview.enable ? ["--mcp"] : []);
      results.push({ key: item.key, executed: true });
    } catch (error) { results.push({ key: item.key, executed: false, reason: error.message }); }
  }
  return results;
}

function sync(args, options, api) {
  if (args.length || !options.project || Object.keys(options).some(k => !["json", "confirm", "project", "plan-hash", "mcp"].includes(k))) throw new Error("用法 workspace sync --project <已接入的项目>");
  const root = fs.realpathSync(options.project);
  const preview = plan(root, api, Boolean(options.mcp));
  if (!options.confirm && !options["plan-hash"]) return { ...preview, text: describe(preview) };
  if (!options.confirm || options["plan-hash"] !== preview.planHash) throw new Error("请先重新预览并核对范围与 --plan-hash");
  const results = apply(preview, api);
  const after = plan(root, api, Boolean(options.mcp));
  const failures = results.filter(item => !item.executed);
  const pending = after.packages.some(p => ["update", "review-conflict", "review-installation"].includes(p.action));
  const text = [describe(after), ...failures.map(item => item.key + " " + item.reason)].join("\n");
  return { ...after, results, text, exitCode: failures.length || pending ? 2 : 0 };
}

module.exports = { sync };
