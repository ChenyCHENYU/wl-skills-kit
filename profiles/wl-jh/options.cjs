"use strict";

const { wanted, rejected, requestedTable } = require("../../lib/project/profile-boundary.cjs");

// Only expose combinations for which a generator AND a checker exist.
const settings = Object.freeze({
  "page.root": { fallback: "src/views", description: "未指定目标时的页面目录", validate: sourcePath },
  "page.structure": { fallback: "three-files", choices: ["three-files"], description: "公司页面的文件组织" },
  "table.component": { fallback: "BaseTable", choices: ["BaseTable"], description: "列表表格组件" },
  "table.renderer": { fallback: "agGrid", choices: ["agGrid"], description: "已适配的表格渲染器" },
  "components.pagination": { fallback: "jh-pagination", choices: ["jh-pagination", "el-pagination"], description: "列表分页组件" },
  "validation.mockPolicy": { fallback: "optional", choices: ["disabled", "optional", "required"], description: "Mock 验证要求" },
  "validation.exemptions": { fallback: [], description: "仅限指定页面的 K3 或 K10 临时豁免", validate: exemptions },
});

function sourcePath(value) {
  return typeof value === "string" && /^src(?:\/[\p{L}\p{N}_-]+)+$/u.test(value)
    && !value.split("/").some(item => ["node_modules", "dist", "target", "coverage"].includes(item));
}

function validException(entry) {
  if (!entry || typeof entry !== "object" || Object.keys(entry).some(k => !["page", "rule", "reason", "until"].includes(k))) return false;
  return sourcePath(entry.page) && ["K3", "K10"].includes(entry.rule)
    && typeof entry.reason === "string" && entry.reason.trim().length >= 5 && validDate(entry.until);
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function exemptions(value) {
  return Array.isArray(value) && value.length <= 100 && value.every(validException);
}

function activeExceptions(entries, today = new Date().toISOString().slice(0, 10)) {
  return entries.filter(entry => entry.until >= today);
}

function conflict(text, options) {
  if (rejected(text, "ag(?:[ -]?grid)?|base-?table") || requestedTable(text, "mach[ -]?table|el-?table|(?:n-?)?data-?table|C_Table")) {
    return "当前 WL 列表生成器只验证过 BaseTable + agGrid，无法按指定表格组合生成。";
  }
  const pagination = options?.components.pagination || settings["components.pagination"].fallback;
  const other = wanted(text, "el-pagination|jh-pagination").find(m => m[1].toLowerCase() !== pagination);
  if (other || rejected(text, pagination)) {
    return "当前分页组件为 " + pagination + "，和请求不同。请用 wl-skills config explain components.pagination 核对。";
  }
  return null;
}

module.exports = { settings, activeExceptions, conflict };
