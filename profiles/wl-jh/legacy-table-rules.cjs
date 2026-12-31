"use strict";

/**
 * 检测模板中是否有 el-table（非 BaseTable）
 */
function hasRawElTable(template) {
  return /<el-table[\s>]/.test(template || "");
}
function hasBaseTable(template) {
  return /<BaseTable[\s>]/.test(template || "");
}

/**
 * 从文件中提取 cid 实际值（字符串字面量，排除 Vue 动态绑定）
 */
function extractCidsFromContent(content) {
  const cids = [];
  for (const m of content.matchAll(/TABLE_CID\s*=\s*["']([^"']+)["']/g)) {
    cids.push(m[1]);
  }
  for (const m of content.matchAll(/(?<![:\w])cid\s*=\s*["']([^"']+)["']/g)) {
    cids.push(m[1]);
  }
  return cids;
}

/**
 * 判断页面是否为列表型（有 BaseTable 或 el-table + 分页）
 */
function isListTypePage(template) {
  if (/<BaseTable|<el-table/.test(template || "")) return true;
  if (/jh-pagination/.test(template || "")) return true;
  return false;
}

/**
 * 更精确地判断是否为"纯列表型"页面（LIST/MASTER_DETAIL/TREE_LIST）
 * 这些页面必须使用 AbstractPageQueryHook，且 index.vue 应几乎只有模板
 *
 * 判据（同时满足才算纯列表）：
 * - 主区域有 BaseTable（非弹窗内的小表格）
 * - 有 jh-pagination 分页
 * - 没有 el-form/el-tabs（表单/Tab 页面不是纯列表）
 *
 * DETAIL_TABS/FORM_ROUTE/CHANGE_HISTORY 页面虽然可能含 BaseTable 子表，
 * 但不满足以上全部条件，因此不会被判为"纯列表型"。
 */
function isLikelyListPage(template, pagination) {
  const t = template || "";
  const hasBaseTable = /<BaseTable[\s>]/.test(t);
  const hasPagination = /jh-pagination/.test(t) || (pagination === "el-pagination" && /<el-pagination[\s>]/.test(t));
  const hasForm = /<el-form[\s>]/.test(t);
  const hasTabs = /<el-tabs[\s>]/.test(t);
  // 纯列表 = 有表格 + 有分页 + 无表单 + 无 Tab
  return hasBaseTable && hasPagination && !hasForm && !hasTabs;
}

const FORBIDDEN_NATIVE_COMPONENTS = [
  { tag: "el-form", replace: "BaseQuery（查询区）或 c_formModal（弹窗表单）" },
  { tag: "el-pagination", replace: "jh-pagination" },
  { tag: "el-date-picker", replace: "jh-date / jh-date-range" },
  { tag: "el-select", replace: "jh-select（dict 属性自动加载字典）" },
  { tag: "el-tree", replace: "C_Tree" },
  { tag: "el-upload", replace: "jh-file-upload" },
];

function createTableRules({ hasIgnoreMarker, pushIssue }) {
  function checkRawTable(context) {
    const rawTable = hasRawElTable(context.template) && !hasBaseTable(context.template);
    const ignored = hasIgnoreMarker(context.fullSource, "K3") || context.exempt.isExempt(context.page.dir, "K3");
    if (rawTable && !ignored) pushIssue(context, "warn", "K3", "建议优先使用 BaseTable；现有有效的 el-table 写法可保留");
  }

  function collectPageCids(context) {
    const pageCids = new Set();
    for (const content of [context.fullSource, context.dataContent]) {
      for (const cid of extractCidsFromContent(content)) pageCids.add(cid);
    }
    for (const cid of pageCids) {
      if (!context.globalCidMap.has(cid)) context.globalCidMap.set(cid, new Set());
      context.globalCidMap.get(cid).add(context.page.dir);
    }
  }

  function checkListHook(context) {
    if (!context.page.names.has("data.ts") || !context.isList) return;
    if (!/AbstractPageQueryHook|(?:export\s+)?(?:const|function)\s+(?:use|create)[A-Z][\w$]*/.test(context.dataContent)) {
      pushIssue(context, "warn", "K5", "建议列表页使用清晰的组合函数或 AbstractPageQueryHook，统一查询与分页职责");
    }
  }

  function checkPlatformComponents(context) {
    const ignored = hasIgnoreMarker(context.fullSource, "K10") || context.exempt.isExempt(context.page.dir, "K10");
    if (ignored) return;
    for (const { tag, replace } of FORBIDDEN_NATIVE_COMPONENTS) {
      if (tag === context.exempt.pagination) continue;
      if (new RegExp(`<${tag}[\\s>]`).test(context.template)) {
        pushIssue(context, "warn", "K10", `建议优先使用 ${replace}；现有 <${tag}> 保留有效事件、校验及样式时可继续使用（规范 13）`);
      }
    }
  }

  function appendDuplicateCidIssues(globalCidMap, issues) {
    for (const [cid, dirs] of globalCidMap.entries()) {
      if (dirs.size <= 1) continue;
      const dirArray = [...dirs];
      issues.push({ level: "error", dir: dirArray.join(" | "), text: `cid "${cid}" 在 ${dirArray.length} 个页面中重复使用`, rule: "K4" });
    }
  }

  return { checkRawTable, collectPageCids, checkListHook, checkPlatformComponents, appendDuplicateCidIssues };
}

module.exports = { createTableRules, isLikelyListPage, isListTypePage };
