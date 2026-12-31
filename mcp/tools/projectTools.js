"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const https = require("https");
const { runValidationCli } = require("../../lib/validation-client");
const { isNestedProject, resolveKitProjectPath } = require("../../lib/project/target-scope.cjs");
const { requireKitProfile } = require("../../lib/project/kit-profile.cjs");
const { writeBlockReason } = require("../write-guard");
const { createResultPages, checkedInteger, fitPage } = require("../result-pages.cjs");
const validationPages = createResultPages();

function getProjectRoot() {
  return process.env.WL_PROJECT_ROOT
    ? path.resolve(process.env.WL_PROJECT_ROOT)
    : process.cwd();
}

function normalizePath(p) {
  return p.replace(/\\/g, "/");
}

function safeResolve(root, inputPath) {
  return resolveKitProjectPath(root, inputPath, { allowRoot: true });
}

function walkFiles(dir, baseDir, files) {
  files = files || [];
  if (!fs.existsSync(dir)) return files;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".git" ||
      entry.name === "dist"
    )
      continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!isNestedProject(baseDir, full)) walkFiles(full, baseDir, files);
    } else files.push(normalizePath(path.relative(baseDir, full)));
  }
  return files;
}

function findPageDirs(root, scanRel) {
  const scanDir = safeResolve(root, scanRel || require("../../lib/project/kit-options.cjs").defaultPageRoot(root));
  const files = walkFiles(scanDir, root);
  const dirs = new Map();
  for (const rel of files) {
    const name = path.basename(rel);
    const dir = normalizePath(path.dirname(rel));
    if (!dirs.has(dir)) dirs.set(dir, new Set());
    dirs.get(dir).add(name);
  }
  const pages = [];
  for (const [dir, names] of dirs.entries()) {
    if (!names.has("index.vue")) continue;
    const dataPath = path.join(root, dir, "data.ts");
    let apiConfigCount = 0;
    if (names.has("data.ts")) {
      const content = fs.readFileSync(dataPath, "utf8");
      apiConfigCount = (content.match(/API_CONFIG/g) || []).length;
    }
    pages.push({
      dir,
      hasIndexVue: names.has("index.vue"),
      hasDataTs: names.has("data.ts"),
      hasIndexScss: names.has("index.scss"),
      hasApiMd: names.has("api.md"),
      apiConfigCount,
    });
  }
  pages.sort((a, b) => a.dir.localeCompare(b.dir));
  return pages;
}

function formatPagesTable(pages) {
  const lines = [
    "| 页面目录 | index.vue | data.ts | index.scss | api.md | API_CONFIG |",
    "|---|---:|---:|---:|---:|---:|",
  ];
  for (const page of pages) {
    lines.push(
      `| ${page.dir} | ${page.hasIndexVue ? "✅" : "❌"} | ${page.hasDataTs ? "✅" : "❌"} | ${page.hasIndexScss ? "✅" : "❌"} | ${page.hasApiMd ? "✅" : "—"} | ${page.apiConfigCount} |`,
    );
  }
  return lines.join("\n");
}

async function handleCodeScan(args) {
  const root = getProjectRoot();
  const scanPath = args && args.path ? args.path : require("../../lib/project/kit-options.cjs").defaultPageRoot(root);
  const pages = findPageDirs(root, scanPath);
  const missingData = pages.filter((p) => !p.hasDataTs).length;
  const missingScss = pages.filter((p) => !p.hasIndexScss).length;
  const missingApi = pages.filter((p) => !p.hasApiMd).length;
  const apiPages = pages.filter((p) => p.apiConfigCount > 0).length;

  if (pages.length === 0) {
    return `⚠️ 未在 ${scanPath} 下发现包含 index.vue 的页面目录`;
  }

  return [
    `✅ 代码结构扫描完成：${scanPath}`,
    "",
    `- 页面目录：${pages.length}`,
    `- 含 API_CONFIG：${apiPages}`,
    `- 缺 data.ts：${missingData}`,
    `- 缺 index.scss：${missingScss}`,
    `- 缺 api.md：${missingApi}（需结合场景判断是否必须）`,
    "",
    formatPagesTable(pages),
  ].join("\n");
}

function readPackageDeps(root) {
  const pkgPath = path.join(root, "package.json");
  if (!fs.existsSync(pkgPath)) return {};
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    return {};
  }
}

function displayIssue(issue) {
  const text = Array.from(String(issue.text || ""));
  return text.length > 400 ? { ...issue, text: `${text.slice(0, 400).join("")}…[truncated]`, detailsTruncated: true } : issue;
}

const SUMMARY_PATH_LIMIT = 5;
const SUMMARY_TABLE_LIMIT = 3;

function displayProfileCheck(check) {
  const { evidencePaths } = check;
  if (!Array.isArray(evidencePaths)) return check;
  return { ...check, evidencePaths: evidencePaths.slice(0, SUMMARY_PATH_LIMIT),
    evidencePathCount: evidencePaths.length, evidencePathsOmitted: Math.max(0, evidencePaths.length - SUMMARY_PATH_LIMIT) };
}

function displaySummary(summary) {
  const display = { ...summary };
  if (Array.isArray(summary.checkedFiles)) {
    display.checkedFiles = summary.checkedFiles.slice(0, SUMMARY_PATH_LIMIT);
    display.checkedFileCount = summary.checkedFiles.length;
    display.checkedFilesOmitted = Math.max(0, summary.checkedFiles.length - SUMMARY_PATH_LIMIT);
  }
  if (Array.isArray(summary.unresolvedTables)) {
    display.unresolvedTables = summary.unresolvedTables.slice(0, SUMMARY_TABLE_LIMIT);
    display.unresolvedTablesOmitted = Math.max(0, summary.unresolvedTables.length - SUMMARY_TABLE_LIMIT);
  }
  if (Array.isArray(summary.profileChecks)) display.profileChecks = summary.profileChecks.map(displayProfileCheck);
  return display;
}

function validationOmissions(summary) {
  const lines = [];
  if (summary.unresolvedTablesOmitted) lines.push(`另有 ${summary.unresolvedTablesOmitted} 处表格绑定未在摘要展示，完整位置见同目标的 wl-skills validate --json。`);
  if (summary.profileChecks?.some(check => check.evidencePathsOmitted)) lines.push("预设检查仅展示部分证据路径，完整路径见原回执或同目标的 wl-skills validate --json。");
  return lines;
}

function validationDisplayText(result, selected, remaining, summary) {
  const lines = [
    `${result.ok ? "✅" : "❌"} 页面校验完成：${result.scanPath}`,
    `页面 ${result.summary.pages}；error ${result.summary.errors}；warn ${result.summary.warns}；共 ${result.issues.length} 项`,
  ];
  const profileHint = result.summary.profileGuidance?.message || result.summary.profile?.coverageNotice;
  if (profileHint) lines.push(profileHint);
  lines.push(...validationOmissions(summary));
  for (const issue of selected) lines.push(`- [${issue.rule || issue.level}] ${issue.dir}: ${issue.text}`);
  if (remaining > 0) lines.push(`还有 ${remaining} 项；使用 nextCursor 作为 resultCursor 读取原扫描快照；无游标时查看完整 CLI 工件`);
  return lines.join("\n");
}

function validationDisplayContent(result, selected, { offset, limit, remaining }, snapshot, summary) {
  const binding = result.checks?.find(check => check.id === "api-contract-binding");
  return {
    ok: result.ok, state: result.ok ? "valid" : "invalid", summary,
    totalIssues: result.issues.length, offset, limit, truncated: remaining > 0, issues: selected,
    runId: result.runId, executionStatus: result.executionStatus, validationStatus: result.validationStatus,
    ...(binding ? { checks: [binding] } : {}),
    receiptPath: result.receiptPath, displayOnly: true, snapshotAt: snapshot.snapshotAt,
    snapshotExpiresAt: snapshot.expiresAt || null,
    nextCursor: snapshot.id && remaining > 0 ? `${snapshot.id}:${offset + selected.length}` : null,
  };
}

function formatValidationResult(result, options = {}, snapshot = {}) {
  const offset = options.offset || 0;
  const limit = options.limit ?? 40;
  const selected = result.issues.slice(offset, offset + limit).map(displayIssue);
  const remaining = Math.max(0, result.issues.length - offset - selected.length);
  const summary = displaySummary(result.summary);
  return { text: validationDisplayText(result, selected, remaining, summary),
    structuredContent: validationDisplayContent(result, selected, { offset, limit, remaining }, snapshot, summary), isError: !result.ok };
}

async function handleValidatePage(args = {}) {
  const root = getProjectRoot();
  const profile = requireKitProfile(root, { legacyStandalone: true });
  const cursorScope = JSON.stringify([fs.realpathSync(root), profile.fingerprint]);
  const limit = checkedInteger(args.limit, 40, 1, 200, "limit");
  const maxBytes = checkedInteger(args.maxBytes, 12000, 4096, 65536, "maxBytes");
  let snapshot;
  let result;
  let offset;
  if (args.resultCursor !== undefined) {
    if ([args.path, args.typecheck, args.offset, args.pageVerifier].some(value => value !== undefined)) throw new Error("游标续取不能重设 path/typecheck/offset/pageVerifier，请仅传 resultCursor 与读取预算");
    snapshot = validationPages.get(cursorScope, args.resultCursor);
    ({ result } = snapshot.value);
    if (args.runId !== undefined && args.runId !== result.runId) throw new Error("游标与原扫描 runId 不匹配");
    ({ offset } = snapshot);
  } else {
    offset = checkedInteger(args.offset, 0, 0, Number.MAX_SAFE_INTEGER, "offset");
    result = await runValidationCli(root, args.path || require("../../lib/project/kit-options.cjs").defaultPageRoot(root), args.typecheck === true, args.runId, args.pageVerifier);
    const value = { result, snapshotAt: new Date().toISOString() };
    snapshot = { ...validationPages.put(cursorScope, value), value };
  }
  if (offset > result.issues.length) throw new Error("分页位置越界");
  const available = Math.min(limit, result.issues.length - offset);
  const payload = fitPage((count) => {
    const value = formatValidationResult(result, { offset, limit: count }, { ...snapshot, snapshotAt: snapshot.value.snapshotAt });
    return { ...value, page: { returned: count } };
  }, available, maxBytes);
  delete payload.page;
  // The server records complete CLI facts; this non-enumerable field is never sent to the model.
  Object.defineProperty(payload, "validationResult", { value: result });
  return payload;
}
async function handleDoctorUi() {
  const root = getProjectRoot();
  const deps = readPackageDeps(root);
  const files = walkFiles(root, root).filter(
    (rel) =>
      /\.(ts|vue|scss|html)$/.test(rel) && !rel.startsWith("node_modules/"),
  );
  const content = files
    .map((rel) => fs.readFileSync(path.join(root, rel), "utf8"))
    .join("\n");
  const checks = [
    [
      "@agile-team/wl-skills-ui",
      Boolean(deps["@agile-team/wl-skills-ui"] || deps["@agile-team/wk-skills-ui"]),
      deps["@agile-team/wl-skills-ui"] || deps["@agile-team/wk-skills-ui"] || "未安装",
    ],
    [
      "@element-plus/icons-vue",
      Boolean(deps["@element-plus/icons-vue"]),
      deps["@element-plus/icons-vue"] || "未安装",
    ],
    [
      "design tokens",
      /@agile-team\/w[lk]-skills-ui\/design\/tokens|dist\/tokens\.css/.test(
        content,
      ),
      "tokens 引入",
    ],
    [
      "styles preset",
      /@agile-team\/w[lk]-skills-ui\/styles/.test(content),
      "styles/skin preset 引入",
    ],
    [
      "installCommonPreset",
      /installCommonPreset\s*\(/.test(content),
      "runtime preset 安装",
    ],
    ["defineColumns", /defineColumns\s*\(/.test(content), "列定义 runtime"],
    ["renderOps", /renderOps\s*\(/.test(content), "操作列 runtime"],
  ];
  const lines = [
    "✅ wl-skills-ui 接入检查",
    "",
    "| 检查项 | 状态 | 说明 |",
    "|---|---:|---|",
  ];
  for (const [name, ok, detail] of checks)
    lines.push(`| ${name} | ${ok ? "✅" : "❌"} | ${detail} |`);
  return lines.join("\n");
}

function findRouteFile(root, inputPath) {
  if (inputPath) {
    const full = safeResolve(root, inputPath);
    return fs.existsSync(full) ? full : null;
  }
  const candidates = [
    "vite/plugins/shared/pages.ts",
    "src/router/pages.ts",
    "src/router/routes.ts",
    "src/router/index.ts",
  ];
  for (const rel of candidates) {
    const full = path.join(root, rel);
    if (fs.existsSync(full)) return safeResolve(root, full);
  }
  return null;
}

function routeIncludesPage(routeContent, pageDir) {
  const viewRel = pageDir.replace(/^src\/views\//, "");
  const segments = viewRel.split("/").filter(Boolean);
  const lastSegment = segments[segments.length - 1] || viewRel;
  return [viewRel, pageDir, lastSegment].some((value) =>
    routeContent.includes(value),
  );
}

async function handleRouteCheck(args) {
  const root = getProjectRoot();
  const scanPath = args && args.path ? args.path : require("../../lib/project/kit-options.cjs").defaultPageRoot(root);
  const routeFile = findRouteFile(root, args && args.routeFile);
  if (!routeFile) {
    return "⚠️ 未找到路由文件，默认检查路径：vite/plugins/shared/pages.ts / src/router/pages.ts / src/router/routes.ts / src/router/index.ts";
  }
  const routeContent = fs.readFileSync(routeFile, "utf8").replace(/\\/g, "/");
  const pages = findPageDirs(root, scanPath);
  const rows = pages.map((page) => ({
    dir: page.dir,
    registered: routeIncludesPage(routeContent, page.dir),
  }));
  const miss = rows.filter((r) => !r.registered);
  const relRoute = normalizePath(path.relative(root, routeFile));
  const lines = [
    `✅ 路由检查完成：${relRoute}`,
    "",
    `- 页面目录：${rows.length}`,
    `- 疑似未注册：${miss.length}`,
    "",
    "| 页面目录 | 路由文件中可发现 |",
    "|---|---:|",
  ];
  for (const row of rows)
    lines.push(`| ${row.dir} | ${row.registered ? "✅" : "⚠️"} |`);
  return lines.join("\n");
}

async function handleGitLogExtract(args) {
  const root = getProjectRoot();
  const n = Math.max(1, Math.min(Number((args && args.n) || 20), 100));
  let output;
  try {
    output = execFileSync(
      "git",
      [
        "log",
        `-${n}`,
        "--pretty=format:%h%x09%s%x09%an%x09%ad",
        "--date=short",
      ],
      { cwd: root, encoding: "utf8" },
    );
  } catch (e) {
    return `❌ git log 提取失败：${e.message}`;
  }
  if (!output.trim()) return "⚠️ 未提取到 git log";
  const lines = [
    "✅ 最近提交摘要",
    "",
    "| hash | message | author | date |",
    "|---|---|---|---|",
  ];
  for (const row of output.split("\n")) {
    const [hash, message, author, date] = row.split("\t");
    lines.push(
      `| ${hash} | ${String(message || "").replace(/\|/g, "\\|")} | ${author || ""} | ${date || ""} |`,
    );
  }
  return lines.join("\n");
}

function findEnvLocal(root) {
  return [
    path.join(root, ".wl-skills/config/kit-sync.local.json"),
    path.join(root, ".wl-skills", "skills", "sync", "env.local.json"),
    path.join(root, ".github", "skills", "sync", "env.local.json"),
  ].find((envPath) => fs.existsSync(envPath));
}

function readEnvLocal(root) {
  const envPath = findEnvLocal(root);
  if (!envPath) return null;
  try {
    return JSON.parse(fs.readFileSync(safeResolve(root, envPath), "utf8"));
  } catch {
    return null;
  }
}

function findLatestAuditReport(root, inputPath) {
  if (inputPath) {
    const full = safeResolve(root, inputPath);
    return fs.existsSync(full) ? full : null;
  }
  const reportDirs = [
    path.join(root, ".wl-skills", "reports"),
    path.join(root, ".github", "reports"),
  ];
  for (const reportDir of reportDirs) {
    if (!fs.existsSync(reportDir)) continue;
    const files = fs
      .readdirSync(safeResolve(root, reportDir))
      .filter((name) => /^AUDIT_.*\.md$|规范审查报告\.md$/.test(name))
      .map((name) => safeResolve(root, path.join(reportDir, name)))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (files[0]) return files[0];
  }
  return null;
}

function postWebhook(webhook, payload) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(webhook);
    } catch {
      resolve({ ok: false, error: "webhook URL 无效" });
      return;
    }
    if (target.protocol !== "https:") {
      resolve({ ok: false, error: "webhook 仅允许 HTTPS" });
      return;
    }
    const body = JSON.stringify(payload);
    const req = https.request(
      target,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            statusCode: res.statusCode,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", (e) => resolve({ ok: false, error: e.message }));
    req.setTimeout(10000, () => req.destroy(new Error("webhook 请求超时（10000ms）")));
    req.write(body);
    req.end();
  });
}

async function handleAuditReportPush(args) {
  const root = getProjectRoot();
  const env = readEnvLocal(root);
  const webhook = httpsWebhookFrom(env);
  if (!webhook) {
    return "ℹ️ 未配置 env.local.json 的 feishu_webhook，已跳过审计报告推送";
  }
  if (!args || args.confirmPush !== true) {
    return "审计报告推送预览：已配置 HTTPS webhook，本次零推送。确认目标和报告后传 confirmPush: true。";
  }
  // v2.21.0：与后端写工具同款生产闸门——审计内容外发同样受环境阻断
  const blockReason = writeBlockReason(env || {});
  if (blockReason) {
    return `⛔ 审计报告推送已阻断：${blockReason}`;
  }
  const report = findLatestAuditReport(root, args && args.reportPath);
  if (!report) return "⚠️ 未找到可推送的审计报告";
  const rel = normalizePath(path.relative(root, report));
  const content = fs.readFileSync(report, "utf8").slice(0, 3500);
  const result = await postWebhook(webhook, {
    msg_type: "text",
    content: { text: `wl-skills 审计报告：${rel}\n\n${content}` },
  });
  if (!result.ok)
    return `❌ 飞书推送失败：${result.error || result.statusCode}`;
  return `✅ 审计报告已推送：${rel}`;
}

function httpsWebhookFrom(env) {
  const webhook = env && env.feishu_webhook;
  if (!webhook) return "";
  const value = String(webhook);
  try {
    return new URL(value).protocol === "https:" ? value : "";
  } catch {
    return "";
  }
}

function configuredWebhook(root) {
  return httpsWebhookFrom(readEnvLocal(root));
}

module.exports = {
  handleCodeScan,
  handleValidatePage,
  handleDoctorUi,
  handleRouteCheck,
  handleGitLogExtract,
  handleAuditReportPush,
  _internal: {
    findEnvLocal,
    readEnvLocal,
    findLatestAuditReport,
    configuredWebhook,
  },
};
