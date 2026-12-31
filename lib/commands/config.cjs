"use strict";

const { resolveKitProfile } = require("../project/kit-profile.cjs");
const { configItems } = require("../project/kit-options.cjs");
const { loadValidationConfig } = require("../validate-config");
const { loadDeliveryProfile } = require("../api-contract");

function resolveSettings(root) {
  const profile = resolveKitProfile(root);
  const diagnostics = [...profile.diagnostics];
  const result = { profile: profile.id, binding: profile.bindingStatus, source: profile.source,
    fingerprint: profile.fingerprint, diagnostics, items: [] };
  if (!profile.valid) return result;
  if (profile.bindingStatus === "unbound") diagnostics.push("项目尚未绑定预设，请运行 wl-skills profile 核对识别结果");
  if (profile.id !== "wl-jh") return result;
  const validation = loadValidationConfig(root);
  diagnostics.push(...validation.warnings);
  result.items = configItems(profile, validation);
  result.legacy = { excludePagePaths: validation.excludePagePaths, exemptions: validation.value.exemptions?.length || 0 };
  const delivery = loadDeliveryProfile(root);
  diagnostics.push(...delivery.errors);
  result.contract = { id: delivery.profile?.profileId, source: delivery.file };
  return result;
}

function configReport(root, action = "show", field) {
  const result = resolveSettings(root);
  if (!["show", "doctor", "diff", "explain"].includes(action) || (field && action !== "explain")) {
    throw new Error("用法 wl-skills config show | doctor | diff | explain <配置项>");
  }
  if (action === "diff") result.items = result.items.filter(item => item.changed);
  if (action === "explain") {
    result.items = result.items.filter(item => item.key === field);
    if (!result.items.length) result.diagnostics.push("请指定当前预设支持的配置项，用 config show 查看，例如 components.pagination");
  }
  result.ok = !result.diagnostics.length;
  return result;
}

function printItems(items) {
  for (const item of items) {
    const origins = { preset: "包内默认", "wlSkills.kit.options": "当前项目" };
    const choices = item.choices ? " · 可选 " + item.choices.join(" / ") : "";
    console.log(`  ${item.description} (${item.key}) = ${JSON.stringify(item.value)} · ${origins[item.source] || item.source}${choices}`);
  }
}

function printSettings(result) {
  console.log(`Kit · ${result.profile || "未识别"} · ${result.ok ? "配置检查通过" : "请检查配置"}`);
  printItems(result.items);
  if (result.contract) console.log(`  接口契约 ${result.contract.id || "未知"} · ${result.contract.source}`);
  if (result.legacy?.excludePagePaths.length || result.legacy?.exemptions) {
    console.log(`  旧配置额外排除 ${result.legacy.excludePagePaths.length} 个路径、${result.legacy.exemptions} 组豁免，请核对 .wl-skills-validate.json`);
  }
  for (const message of result.diagnostics) console.error(`  ✖ ${message}`);
}

function configCli(root, params, args) {
  const json = args.includes("--json");
  try {
    const extra = args.filter(arg => arg.startsWith("-") && !/^(?:--json|--project(?:=.*)?)$/.test(arg));
    if (params.length > 2 || extra.length) throw new Error("config 只支持只读子命令、--project 和 --json");
    const result = configReport(root, ...params);
    if (json) console.log(JSON.stringify(result));
    else printSettings(result);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    if (json) console.log(JSON.stringify({ ok: false, diagnostics: [error.message] }));
    else console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { configCli, configReport };
