"use strict";

const fs = require("fs");
const path = require("path");
const { queryPermissionMenuTree, querySysDomainList } = require("../api/menuApi");
function getProjectRoot() {
  return process.env.WL_PROJECT_ROOT
    ? path.resolve(process.env.WL_PROJECT_ROOT)
    : process.cwd();
}

function cleanCell(value) {
  return String(value || "")
    .replace(/^`|`$/g, "")
    .replace(/\*\*/g, "")
    .trim();
}

function splitMarkdownRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map(cleanCell);
}

function isDividerRow(line) {
  return /^\|\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(line.trim());
}

function parseBoolean(value) {
  const text = cleanCell(value).toLowerCase();
  return ["true", "yes", "y", "1", "是", "隐藏", "hidden"].includes(text);
}

function normalizeTree(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data && data.records)) return data.records;
  if (Array.isArray(data && data.list)) return data.list;
  if (Array.isArray(data && data.children)) return data.children;
  return [];
}

function flattenMenus(tree, parentId, result) {
  for (const node of normalizeTree(tree)) {
    result.push({ ...node, parentId: node.parentId || parentId });
    flattenMenus(
      node.children || node.childList || node.childrenList || [],
      node.id,
      result,
    );
  }
  return result;
}

// A missing or malformed response is never evidence that a menu disappeared.
function checkedMenus(data) {
  if (!Array.isArray(data) && ![data?.records, data?.list, data?.children].some(Array.isArray)) {
    throw new Error("菜单接口未返回有效的树或列表，无法核对操作范围。");
  }
  const roots = normalizeTree(data);
  if (Number(data.pages) > 1 || Number(data.current) > 1 || Number(data.total) > roots.length) {
    throw new Error("菜单列表不完整，请先核对分页，不能据此判断菜单不存在。");
  }
  const rows = [];
  const seen = new Set();
  function visit(node, parentId) {
    const id = node?.id;
    if (!["string", "number"].includes(typeof id) || !String(id).trim() || seen.has(String(id))) {
      throw new Error("菜单编号缺失或重复，无法核对操作范围。");
    }
    seen.add(String(id));
    const children = checkedChildren(node);
    rows.push({ ...node, parentId: parentId ?? node.parentId ?? null });
    for (const child of children) visit(child, id);
  }
  for (const node of roots) visit(node);
  return rows;
}

function checkedChildren(node) {
  const branches = [node.children, node.childList, node.childrenList].filter(value => value != null);
  if (branches.some(value => !Array.isArray(value)) || branches.filter(value => value.length).length > 1) {
    throw new Error("子菜单列表异常，无法核对操作范围。");
  }
  return branches.find(value => value.length) || [];
}

function findExisting(flatMenus, item) {
  return flatMenus.find((menu) => {
    const sameParent =
      !item.parentId || String(menu.parentId || "") === String(item.parentId);
    const samePath =
      item.path && menu.path && String(menu.path) === String(item.path);
    const sameName =
      item.menuName &&
      menu.menuName &&
      String(menu.menuName) === String(item.menuName);
    return sameParent && (samePath || sameName);
  });
}

/**
 * 从 getPermissionMenuTree 顶层节点中，按关键字（menuName/sysAppNo/path）定位目标应用域。
 * 定位优先级：sysAppNo 精确匹配 > menuName 包含关键词 > path 包含关键词。
 *
 * @param {object[]} topNodes  顶层应用域节点
 * @param {{ sysAppNo?: string, keyword?: string }} matchers
 * @returns {object|null}  命中的应用域节点（含 id/parentId/sysAppNo/menuName）
 */
function locateAppDomain(topNodes, matchers) {
  if (!Array.isArray(topNodes) || topNodes.length === 0) return null;

  // ① sysAppNo 精确匹配（最可靠）
  if (matchers.sysAppNo) {
    const hit = topNodes.find(
      (n) => String(n.sysAppNo || "") === String(matchers.sysAppNo),
    );
    if (hit) return hit;
  }

  // ② menuName / path 关键词包含匹配
  const kw = (matchers.keyword || "").trim();
  if (kw) {
    const byName = topNodes.find((n) =>
      String(n.menuName || "").includes(kw),
    );
    if (byName) return byName;
    const byPath = topNodes.find((n) => String(n.path || "").includes(kw));
    if (byPath) return byPath;
  }

  return null;
}

function locateSysDomain(records, domainCode, keyword) {
  if (!Array.isArray(records)) return null;
  const exact = domainCode
    ? records.find((domain) => String(domain.code || "") === domainCode)
    : null;
  if (exact) return exact;
  return keyword
    ? records.find((domain) => String(domain.name || "").includes(keyword))
    : null;
}

function resolvedSysDomain(domain, sysAppNo) {
  return {
    ok: true,
    domainId: String(domain.id || ""),
    appRootId: String(domain.id || ""),
    sysAppNo: sysAppNo || "",
    menuName: domain.name || "",
    domainCode: domain.code || "",
  };
}

function visibleDomainNames(topNodes) {
  return topNodes
    .map((node) =>
      `${node.menuName || "?"}(sysAppNo=${node.sysAppNo || "?"})`,
    )
    .join("、");
}

function normalizeDomainOptions(opts) {
  const options = opts || {};
  return {
    domainCode: options.domainCode || "",
    keyword: options.keyword || "",
  };
}

function resolvedMenuDomain(node, configuredSysAppNo) {
  return {
    ok: true,
    domainId: String(node.parentId || ""),
    appRootId: String(node.id || ""),
    sysAppNo: node.sysAppNo || configuredSysAppNo || "",
    menuName: node.menuName || "",
  };
}

/**
 * 自动解析 domainId（应用域归属 ID）。
 *
 * 优先链路：sysDomain/list（仅需 token，不依赖菜单权限）
 *   → 全部应用域（生产/质量/...，含系统内置域）
 *   → 按 code/sysAppNo/关键词定位目标域
 *   → 取域 id 即为 domainId
 *
 * Fallback 链路：getPermissionMenuTree（依赖菜单权限）
 *   → 顶层各应用域
 *   → 取该节点的 parentId 即为 domainId
 *
 * 注意：生产域（production）等可能存在但当前账号无菜单权限，
 *       此时 getPermissionMenuTree 查不到，必须用 sysDomain/list。
 *
 * @param {object} config  含 gatewayPath/token，可选 sysAppNo
 * @param {{ keyword?: string, domainCode?: string }} [opts]  应用域名称/编码关键词（如"生产"/"production"）
 * @returns {Promise<{ ok: boolean, domainId?: string, appRootId?: string, sysAppNo?: string, menuName?: string, error?: string }>}
 */
async function resolveDomainId(config, opts) {
  const { domainCode, keyword } = normalizeDomainOptions(opts);

  // ── ① 优先：sysDomain/list（不依赖菜单权限）──
  const domainResult = await querySysDomainList(config);
  const records = domainResult.ok ? domainResult.data : [];
  const matchedDomain = locateSysDomain(records, domainCode, keyword);
  if (matchedDomain) return resolvedSysDomain(matchedDomain, config.sysAppNo);

  // ── ② Fallback：getPermissionMenuTree（依赖菜单权限）──
  const result = await queryPermissionMenuTree(config);
  if (!result.ok) {
    return { ok: false, error: `查询应用域失败: ${result.error}（sysDomain/list 和 getPermissionMenuTree 均不可用）` };
  }

  const topNodes = normalizeTree(result.data);
  if (topNodes.length === 0) {
    return { ok: false, error: "权限菜单树为空，当前账号可能无任何菜单权限" };
  }

  const matchedNode = locateAppDomain(topNodes, {
    sysAppNo: config.sysAppNo,
    keyword,
  });

  if (!matchedNode) {
    const names = visibleDomainNames(topNodes);
    return {
      ok: false,
      error: `未能匹配到目标应用域。请确认 sysAppNo/keyword/domainCode。当前可见应用域: ${names}`,
    };
  }

  return resolvedMenuDomain(matchedNode, config.sysAppNo);
}

function getReportDirs(root) {
  return [
    path.join(root, ".wl-skills", "reports"),
    path.join(root, ".github", "reports"),
  ];
}

function findLatestReport(root) {
  for (const reportsDir of getReportDirs(root)) {
    if (!fs.existsSync(reportsDir)) continue;
    const reports = fs
      .readdirSync(reportsDir)
      .filter((name) => /^SYS_MENU_INFO.*\.md$/.test(name))
      .map((name) => path.join(reportsDir, name))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (reports[0]) return reports[0];
  }
  return null;
}

function resolveReportPath(inputPath) {
  const root = getProjectRoot();
  if (inputPath) {
    const full = path.resolve(root, inputPath);
    if (!fs.existsSync(full)) return null;
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(full);
    const relative = path.relative(realRoot, realFile);
    return relative && (relative.startsWith("..") || path.isAbsolute(relative)) ? null : realFile;
  }
  return findLatestReport(root);
}

function parseReport(content) {
  const dirs = [];
  const pages = [];
  const state = { section: "", currentDirName: "", header: null };
  for (const line of content.split(/\r?\n/)) {
    if (updateReportSection(state, line)) continue;
    const subMenu = line.match(/^###\s+\d+\.\s+(.+?)\s*子菜单/);
    if (subMenu) {
      state.currentDirName = cleanCell(subMenu[1]);
      state.header = null;
    }
    if (!line.trim().startsWith("|") || isDividerRow(line)) continue;
    const cells = splitMarkdownRow(line);
    if (!state.header) {
      state.header = cells;
      continue;
    }
    const row = rowFromCells(state.header, cells);
    if (state.section === "dir") appendDirectoryRow(dirs, row);
    if (state.section === "page") appendPageRow(pages, row, state.currentDirName);
  }
  return { dirs, pages };
}

function updateReportSection(state, line) {
  if (/^##\s+.*一级目录/.test(line)) {
    state.section = "dir";
    state.header = null;
    return true;
  }
  if (!/^##\s+.*二级菜单/.test(line)) return false;
  state.section = "page";
  state.header = null;
  return true;
}

function rowFromCells(header, cells) {
  return Object.fromEntries(header.map((key, index) => [key, cells[index] || ""]));
}

function firstValue(...values) {
  return values.find((value) => value != null && value !== "") || "";
}

function appendDirectoryRow(dirs, row) {
  const menuName = firstValue(row["菜单名"], row.menuName);
  const menuPath = firstValue(row.path, row["菜单路径"]);
  if (!menuName || !menuPath) return;
  if (menuName.includes("目录名") || menuPath.includes("目录path")) return;
  dirs.push({
    type: "M",
    menuName,
    path: menuPath,
    orderNum: Number(firstValue(row.orderNum, row["显示排序"], dirs.length + 1)),
  });
}

function appendPageRow(pages, row, parentMenuName) {
  const menuName = firstValue(row["菜单名"], row.menuName);
  const menuPath = firstValue(row.path, row["菜单路径"]);
  const component = firstValue(row.component, row["组件路径"]);
  if (!menuName || !menuPath || !component || menuName.includes("页面名称")) return;
  pages.push({
    type: "C",
    menuName,
    path: menuPath,
    component,
    permission: firstValue(row.permission, row["权限标识"]),
    hidden: parseBoolean(firstValue(row.hidden, row["是否隐藏"])),
    parentMenuName,
  });
}

function buildMenuBody(item, config, parentId, parentMenuNameCode, orderNum) {
  const codePrefix = parentMenuNameCode ? `${parentMenuNameCode}:` : "";
  // ⚠️ path 必须是 camelCase 短名（如 mmwrCustomerArchive），禁止斜杠路径（/xxx/yyy）
  // 平台用 path 做唯一性检查，斜杠路径会与同前缀目录冲突报"该权限标识已存在"
  const rawPath = String(item.path || "");
  if (rawPath.includes("/")) {
    throw new Error(
      `菜单 path 不能含斜杠：收到 "${rawPath}"。path 必须是 camelCase 短名（如 mmwrCustomerArchive），不是路由路径（如 /steelmaking/planning）。` +
      `参考 SKILL.md: kebab-case 目录名转 camelCase（mmwr-customer-archive → mmwrCustomerArchive）。`,
    );
  }
  const camelPath = toCamelCase(rawPath);
  return {
    useCache: 1,
    icon: item.icon || "list",
    common: 2,
    hidden: Boolean(item.hidden),
    editMode: false,
    type: item.type,
    parentId,
    sysAppNo: config.sysAppNo,
    orderNum,
    menuName: item.menuName,
    menuNameCode: item.menuNameCode || `${codePrefix}${camelPath}`,
    path: camelPath,
    component: item.type === "C" ? item.component : undefined,
    // permission 是菜单可见性过滤条件，不是普通标记。
    // 仅在调用方显式提供时提交；空值表示不由权限码过滤。
    permission: item.type === "C" ? (item.permission || undefined) : undefined,
  };
}

/**
 * kebab-case 或下划线 → camelCase（mmwr-customer-archive → mmwrCustomerArchive）
 * 已是 camelCase 则原样返回。
 */
function toCamelCase(str) {
  if (!str) return str;
  // 去首尾连字符/下划线，再转 camelCase
  const trimmed = str.replace(/^[-_]+|[-_]+$/g, "");
  if (!/[-_]/.test(trimmed)) return trimmed;
  return trimmed.replace(/[-_](.)/g, (_, c) => c.toUpperCase());
}

/**
 * wls_menu_query 工具处理器
 * 自动从 config.menu.domainId 读取应用域 ID，查询完整菜单树。
 * 若 domainId 缺失，则通过 getPermissionMenuTree 自动反推（仅需 token + sysAppNo/关键词）。
 *
 * @param {object} config
 * @returns {Promise<string>} 返回给 AI 的文本内容
 */
module.exports = {
  buildMenuBody,
  cleanCell,
  checkedMenus,
  findExisting,
  findLatestReport,
  flattenMenus,
  getProjectRoot,
  getReportDirs,
  isDividerRow,
  locateAppDomain,
  normalizeTree,
  parseBoolean,
  parseReport,
  resolveDomainId,
  resolveReportPath,
  splitMarkdownRow,
  toCamelCase,
};
