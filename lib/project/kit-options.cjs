"use strict";

const { isDeepStrictEqual } = require("node:util");
const { readProjectConfig } = require("../project-integration.cjs");

function descriptors(id) {
  return id === "wl-jh" ? require("../../profiles/wl-jh/options.cjs").settings : {};
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function unknownFields(raw, definitions, diagnostics) {
  if (!object(raw)) return diagnostics.push("wlSkills.kit.options 必须是对象");
  for (const [group, items] of Object.entries(raw)) {
    if (!Object.keys(definitions).some(key => key.startsWith(group + "."))) {
      diagnostics.push(`当前预设不支持 wlSkills.kit.options.${group}`);
      continue;
    }
    if (!object(items)) diagnostics.push(`${group} 必须是对象`);
    else for (const name of Object.keys(items)) {
      if (!Object.hasOwn(definitions, group + "." + name)) diagnostics.push(`未知配置 wlSkills.kit.options.${group}.${name}`);
    }
  }
}

function checkOption(key, definition, value) {
  if (definition.choices) return definition.choices.includes(value) ? null : `${key} 仅支持 ${definition.choices.join("、")}，请先核对可用实现`;
  if (definition.validate(value)) return null;
  return key === "page.root" ? "page.root 必须是 src 下的项目相对目录，如 src/views"
    : "validation.exemptions 仅接受指定页面目录 page、规则 rule (K3/K10)、原因 reason (至少5字)、到期日 until (YYYY-MM-DD)";
}

function compileOptions(id, input) {
  const raw = input === undefined ? {} : input;
  const definitions = descriptors(id);
  const diagnostics = [];
  const options = {};
  const explicit = [];
  unknownFields(raw, definitions, diagnostics);
  for (const [key, definition] of Object.entries(definitions)) {
    const [group, field] = key.split(".");
    const configured = raw?.[group]?.[field];
    if (configured !== undefined) explicit.push(key);
    const value = configured === undefined ? definition.fallback : configured;
    const message = checkOption(key, definition, value);
    if (message) diagnostics.push(message);
    (options[group] ??= {})[field] = message ? definition.fallback : value;
  }
  const customized = explicit.some(key => {
    const [group, field] = key.split(".");
    return !isDeepStrictEqual(options[group][field], definitions[key].fallback);
  });
  return { options, explicit, diagnostics, customized };
}

function profileOptions(id, kit) {
  const result = compileOptions(id, kit?.options);
  for (const key of Object.keys(kit || {})) {
    if (!["profile", "options"].includes(key)) result.diagnostics.push(`未知配置 wlSkills.kit.${key}，请使用 config show 查询支持项`);
  }
  return result;
}

function defaultPageRoot(root) {
  const {kit} = readProjectConfig(root).value;
  if (kit?.profile !== "wl-jh") return "src/views";
  const { options, diagnostics } = profileOptions(kit.profile, kit);
  if (diagnostics.length) throw new Error(diagnostics.join("；"));
  return options.page.root;
}

function configItems(profile, validation) {
  return Object.entries(descriptors(profile.id)).map(([key, setting]) => {
    const [group, name] = key.split(".");
    const explicit = profile.configuredOptions?.includes(key);
    const legacy = key === "validation.mockPolicy" && !explicit && validation?.value.mockPolicy !== undefined;
    const value = legacy ? validation.mockPolicy : profile.options[group][name];
    const source = legacy ? ".wl-skills-validate.json" : explicit ? "wlSkills.kit.options" : "preset";
    return { key, value, source, description: setting.description, choices: setting.choices, default: setting.fallback,
      changed: !isDeepStrictEqual(value, setting.fallback) };
  });
}

module.exports = { profileOptions, configItems, defaultPageRoot };
