"use strict";

// Package-local checks: task records own the baseline; no background watcher or business switch.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { resolveProjectPath } = require("./project-path");
const { assertProjectOwnership, isNestedProject } = require("./project/target-scope.cjs");
const { defaultPageRoot } = require("./project/kit-options.cjs");
const { analyzeTask } = require("./task-intent.cjs");
const LIMIT = 4000;
const VERIFIER_FILE_LIMIT = 64;
const VERIFIER_FILE_BYTES = 2 * 1024 * 1024;
const VERIFIER_TOTAL_BYTES = 8 * 1024 * 1024;
const PAGE_ROOTS = ["src/views", "src/pages", "pages"];
const ROOT_REGISTRATION = /^(?:pages|routes)\.(?:[cm]?[jt]s|json)$/;
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const slash = value => value.split(path.sep).join("/");

const menuOrderPatterns = [
  /(?:调整|修改|更改|修复|统一|重排|更新|改好)[^，。；;\n]{0,16}(?:菜单|导航)(?!配置|组件|页面|样式|标题|字段|数据)[^，。；;\n]{0,16}(?:顺序|排序)/,
  /(?:菜单|导航)(?!配置|组件|页面|样式|标题|字段|数据)[^，。；;\n]{0,18}(?:顺序|排序)\s*(?:改|调整|设|更新|调到)/,
  /(?:菜单|导航)(?!配置|组件|页面|样式|标题|字段|数据)[^，。；;\n]{0,18}(?:放|移|挪|调|拖|排)[^，。；;\n]{0,16}(?:前面|后面|之前|之后|最前(?:面)?|最后(?:面)?|顶部|底部|首位|末位|第[一二三四五六七八九十百两\d]{1,6}(?:位|项|个))/,
  /(?:菜单|导航)(?!配置|组件|页面|样式|标题|字段|数据)[^，。；;\n]{0,12}(?:往|向)[上下](?:移|挪|调|拖)/,
  /(?:给|为)[^，。；;\n]{0,12}(?:菜单|导航)排序/,
  /(?:菜单|导航)[^，。；;\n]{0,18}(?:置顶|置底|上移|下移)/,
];
const frontendMenuOrder = /菜单(?:配置页|管理页|页)|(?:菜单|导航栏)(?:的)?(?:按钮|图标|组件|样式|字体|字号|颜色)|(?:拖拽|拖动|排序)(?:功能|组件|交互|手柄)|(?:只|仅)(?:改|调|修改|调整)\s*(?:Vue|CSS|样式|组件)/i;
const negatedMenuOrder = /(?:不要|不用|无需|禁止|不得|别|不必|不需要|不想|不)(?:再|先|直接|去)?(?:(?:把|将)[^，。；;\n]{0,12})?(?:调整|修改|重排|排序|移动|挪|调|拖|置顶|置底|上移|下移|放|排|(?:往|向)[上下])/;

function menuOrderMatch(active) {
  for (const clause of active.split(/[，,。；;\n]/)) {
    if (frontendMenuOrder.test(clause)) continue;
    for (const pattern of menuOrderPatterns) {
      const matched = clause.match(pattern);
      if (matched && !negatedMenuOrder.test(clause.slice(0, matched.index + matched[0].length))) return matched[0];
    }
  }
}

const sourceEdit = /调整|修改|更改|修复|修(?:正|好|一下)|补(?:上|齐|充|一下)|增加|添加|完善|优化|改(?:好|一下)|统一/u;

function scopeKind(task) {
  const active = analyzeTask(task).activeText;
  if (menuOrderMatch(active)) return "menu-order";
  if (!sourceEdit.test(active) && !/实现|重排|排序|加上/.test(active)) return null;
  const multiple = /(?:全部|所有|全项目|整个项目|全工程|整个工程|全站)[^。；，,\n]{0,30}(?:页面|工位|界面)|(?:[各每]个?|这(?:几|些)个?|几个|多个|多张)的?(?:页面|工位|界面)/u;
  const coordinated = /(?:批量|统一|一并)[^。；\n]{0,60}(?:页面|工位|查询反馈|查询提示)/u;
  const pageAction = /(?:页面|工位)[^。；\n]{0,30}(?:统一|一并|批量(?:调整|修改|更改|修复|补|增加|添加|优化|完善)|(?:全部|所有)(?:都|要|补|改|加))/u;
  return multiple.test(active) || coordinated.test(active) || pageAction.test(active) ? "batch-pages" : null;
}

const robotBatchWords = /批量|成批|一并|统一|所有|全部|[各每]个|这[几些]个?|几(?:个|处|页)|多(?:个|处|张|页)|挨个/u;
const robotPageWork = /页面|界面|前端|组件|按钮|管理页|工位页|空状态|空态|loading|(?:查询|搜索|筛选|加载|分页|提交)[^，。；]{0,12}(?:反馈|提示|缓慢|失败|状态|效果|交互|样式)/iu;
const robotDirectOperation = /^(?:(?:请你?|帮我|再|先|把|将|给|为|批量|成批|一并|统一|所有|全部|选中|选定|\s)+)?(?:删除|删掉|导出|导入|下发|执行|同步|发布|分配|授权|创建|新增|更新)/u;
const robotRecordOperation = /(?:删除|删掉|清空|导出|导入)[^，。；]{0,20}(?:用户|账号|订单|记录|角色|字典项|数据|菜单)(?:吧|一下)?$|(?:用户|账号|订单|记录|角色|字典项|数据|菜单)(?:全部|一并|批量|统统|都)?(?:删除|删掉|清空|导出|导入)(?:吧|一下)?$/u;
const robotPlatformObject = /菜单|字典|权限|审批流|环境配置|路由注册|角色分配/u;
const robotPlatformChange = /删除|新增|创建|更新|配置|授权|调整|发布|导入|同步|分配/u;
const robotInactiveBatch = /^(?:(?:请你?|帮我|暂时|暂|先|本次|这次|我们|我|你)\s*)*(?:不要|不用|无需|不必|不允许|不需要|不打算|不是(?:要)?|不想|不|别|禁止)\s*(?:再|去|把|做|进行)?\s*(?:批量|成批|统一|一并|所有|全部)/u;
const robotScopeSeparator = /[，,。；;\n]|(?:同时|顺便|另外|接着|然后|并且|再|并)(?=\s*(?:批量|统一|一并|把|将|删除|导出|导入|同步|授权))/u;

function robotNonPageOperation(clause) {
  if (robotRecordOperation.test(clause)) return true;
  if (robotPageWork.test(clause)) return false;
  return robotDirectOperation.test(clause) || (robotPlatformObject.test(clause) && robotPlatformChange.test(clause));
}

function robotSourceTarget(target) {
  return withinScanRoots(String(target).replace(/\\/gu, "/"));
}

function inferredRobotScope(clauses, targets, action) {
  if (action.mode !== "apply") return null;
  const sourceTarget = targets.some(robotSourceTarget);
  return clauses.some(clause => sourceEdit.test(clause) && (robotPageWork.test(clause) || sourceTarget)) ? "batch-pages" : null;
}

function declaredRobotScope(clauses, excluded, batch) {
  if (batch) return "batch-pages";
  const prohibited = [...clauses, ...excluded.map(entry => entry.text)].some(clause => robotInactiveBatch.test(clause));
  return prohibited ? "negated" : "batch-pages";
}

function robotScopeIntent({ task, targets = [], pageScope }) {
  const { activeText, action, excluded } = analyzeTask(task);
  const declared = pageScope !== undefined;
  if (!activeText || ["explain", "plan"].includes(action.mode)) return null;
  if (menuOrderMatch(activeText)) return declared ? "menu-order" : null;
  const clauses = activeText.split(robotScopeSeparator).map(clause => clause.trim()).filter(Boolean);
  const active = clauses.filter(clause => !robotInactiveBatch.test(clause));
  const batch = active.some(clause => robotBatchWords.test(clause));
  if (!declared && !batch) return null;
  if (active.some(robotNonPageOperation)) return "business";
  if (!declared) return inferredRobotScope(active, targets, action);
  return declaredRobotScope(clauses, excluded, batch);
}

function sourceFiles(root) {
  const files = [];
  const problems = [];
  const separateProjects = [];
  function visit(relative) {
    const physical = path.join(root, relative);
    if (!fs.existsSync(physical)) return;
    if (fs.lstatSync(physical).isSymbolicLink()) { problems.push(`未跟随符号链接：${relative}`); return; }
    if (isNestedProject(root, physical)) { separateProjects.push(relative); return; }
    for (const entry of fs.readdirSync(physical, { withFileTypes: true })) {
      if (["node_modules", "dist", ".git"].includes(entry.name)) continue;
      const file = slash(path.join(relative, entry.name));
      if (files.length >= LIMIT) { problems.push(`源码清单超过 ${LIMIT} 文件，需缩小项目范围`); return; }
      if (entry.isSymbolicLink()) { problems.push(`未跟随符号链接：${file}`); continue; }
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) files.push(file);
    }
  }
  ["src", "vite", "pages", "router", "routes"].forEach(visit);
  files.push(...fs.readdirSync(root).filter(file => ROOT_REGISTRATION.test(file)));
  return { files: files.sort(), problems: [...new Set(problems)], separateProjects: separateProjects.sort() };
}

function pageRoots(root) {
  const configured = defaultPageRoot(root);
  return withinScanRoots(configured) ? PAGE_ROOTS : [...PAGE_ROOTS, configured];
}

function protectedSource(file, roots) {
  return withinScanRoots(file, roots) || /(?:^|\/)pages\.[cm]?[jt]s$/.test(file)
    || /^(?:src\/)?(?:router|routes)\//.test(file) || ROOT_REGISTRATION.test(file);
}

function inspectSources(root, includeBehavior = true) {
  const inventory = sourceFiles(root);
  const roots = pageRoots(root);
  const dependencyFiles = includeBehavior
    ? ["package.json", "pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock", "bun.lockb"].filter(file => fs.existsSync(path.join(root, file)))
    : [];
  const files = {};
  const behaviorFiles = {};
  let bytes = 0;
  // Runtime input is not limited to code extensions: shared JSON/styles/templates
  // can change page behavior too. Menu-only checks need only protected sources.
  for (const file of [...inventory.files.filter(file => includeBehavior || protectedSource(file, roots)), ...dependencyFiles]) {
    const physical = path.join(root, file);
    const stat = fs.lstatSync(physical);
    if (stat.isSymbolicLink()) { inventory.problems.push(`未跟随符号链接：${file}`); continue; }
    if (!stat.isFile()) { inventory.problems.push(`不是普通文件，未取证：${file}`); continue; }
    const { size } = stat;
    bytes += size;
    if (size > 2 * 1024 * 1024 || bytes > 32 * 1024 * 1024) { inventory.problems.push(`超过单文件2MiB/总32MiB预算，未取证：${file}`); continue; }
    const hash = digest(fs.readFileSync(physical));
    behaviorFiles[file] = hash;
    if (protectedSource(file, roots)) files[file] = hash;
  }
  const pages = inventory.files.filter(file => file.endsWith("/index.vue"))
    .map(file => path.posix.dirname(file)).filter(page => withinScanRoots(page, roots) && !roots.includes(page));
  return { files, pages, separateProjects: inventory.separateProjects, problems: inventory.problems,
    fingerprint: digest(JSON.stringify(behaviorFiles)), sourceHashes: behaviorFiles };
}

function normalizePage(root, input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("页面路径必须为非空字符串");
  const local = slash(path.relative(root, resolveProjectPath(root, input)));
  return local.endsWith("/index.vue") ? local.slice(0, -10) : local;
}

function readSelection(root, file, candidates) {
  if (!file) return null;
  const physical = resolveProjectPath(root, file);
  if (fs.statSync(physical).size > 256 * 1024) throw new Error("page-scope 清单超过 256 KiB");
  const value = JSON.parse(fs.readFileSync(physical, "utf8"));
  validateSelection(value);
  const affectedPages = value.affectedPages.map(page => ({ path: normalizePage(root, page.path), expectation: String(page.expectation || "").trim(), ...readBrowserRequirements(page.browserChecks) }));
  const excludedPages = value.excludedPages.map(page => ({ path: normalizePage(root, page.path), reason: String(page.reason || "").trim() }));
  const all = [...affectedPages, ...excludedPages];
  if (all.some(page => !candidates.includes(page.path)) || new Set(all.map(page => page.path)).size !== all.length) throw new Error("page-scope 包含未知或重复页面");
  if (affectedPages.some(page => !page.expectation) || excludedPages.some(page => !page.reason)) throw new Error("影响页面须有 expectation，排除页面须有 reason");
  const scanRoots = readScanRoots(root, value.scanRoots);
  if (affectedPages.some(page => !withinScanRoots(page.path, scanRoots))) throw new Error("受影响页面不在显式 scanRoots 范围内；请相应扩大范围，或明确排除并说明原因");
  return { affectedPages, excludedPages, scanRoots, ...readVerifierDeclaration(root, value.verifierInputs), basis: value.basis.trim(), file: slash(path.relative(root, physical)), sha256: digest(fs.readFileSync(physical)) };
}

function readVerifierDeclaration(root, values) {
  if (values === undefined) return {};
  if (!Array.isArray(values) || values.length > VERIFIER_FILE_LIMIT || values.some(value => typeof value !== "string" || !value.trim())) {
    throw new Error(`verifierInputs 须为最多 ${VERIFIER_FILE_LIMIT} 个项目内文件路径的数组`);
  }
  const verifierInputs = values.map(value => slash(path.relative(root, resolveProjectPath(root, value)))).sort();
  if (new Set(verifierInputs).size !== verifierInputs.length) throw new Error("verifierInputs 中存在重复文件");
  return { verifierInputs };
}

function readBrowserRequirements(checks) {
  if (checks === undefined) return {};
  if (!Array.isArray(checks) || !checks.length || new Set(checks).size !== checks.length ||
    checks.some(id => typeof id !== "string" || id.trim() !== id || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id))) {
    throw new Error("browserChecks 须为非空、不重复的 kebab-case 检查 ID 数组");
  }
  return { browserChecks: checks };
}

function readScanRoots(root, input) {
  if (input === undefined) return pageRoots(root);
  if (!Array.isArray(input) || !input.length || input.some(value => typeof value !== "string")) throw new Error("scanRoots 须为非空目录数组，未指定则核对全部候选；不从影响页反推全集");
  return [...new Set(input.map(value => {
    const physical = resolveProjectPath(root, value);
    if (!fs.statSync(physical).isDirectory()) throw new Error("scanRoots 必须是已存在的项目内目录");
    return slash(path.relative(root, physical));
  }))];
}

function withinScanRoots(page, roots = PAGE_ROOTS) {
  return roots.some(root => page === root || page.startsWith(`${root}/`));
}

function validateSelection(value) {
  if (!value || !Array.isArray(value.affectedPages) || !Array.isArray(value.excludedPages) || typeof value.basis !== "string" || !value.basis.trim()) {
    throw new Error("page-scope 需要 basis、affectedPages 数组和 excludedPages 数组");
  }
}

function allProjectPages(task) {
  const active = analyzeTask(task).activeText;
  // “炼钢所有页面”“所有工位”都有限定，不能据此把全项目标为受影响。
  return /(?:全项目|整个项目|全工程|整个工程|全站|项目内|工程内)的?(?:(?:所有|全部|每个|各个)的?)?页面/u.test(active)
    || /(?:^|[，,。；;\n])\s*(?:请|你|帮我|给|为|将|把|统一|批量|修改|调整|优化|完善|补齐|修复|更改|针对|在|对){0,8}(?:所有|全部|每个|各个)的?页面/u.test(active);
}

function nearestPage(file, pages) {
  let parent = path.posix.dirname(file);
  while (parent !== "." && !pages.has(parent)) parent = path.posix.dirname(parent);
  return pages.has(parent) ? parent : undefined;
}

function targetSelection(root, targets, candidates) {
  const pages = new Set(candidates);
  const directories = [];
  const owners = new Set();
  for (const target of targets) {
    if (fs.statSync(path.join(root, target), { throwIfNoEntry: false })?.isDirectory()) {
      directories.push(target);
      continue;
    }
    // A specific file belongs to its nearest page, not to every nested index.vue.
    const parent = nearestPage(target, pages);
    if (parent) owners.add(parent);
  }
  const selected = candidates.filter(page => owners.has(page) || withinScanRoots(page, directories));
  const scanRoots = [...new Set([...directories, ...owners])];
  return { selected, scanRoots: scanRoots.length ? scanRoots : pageRoots(root),
    basis: selected.length ? "按指定路径列出候选；请核对独立页面、共享组件及排除项" : "指定路径未匹配页面，请确认所属页面或用 --page-scope 声明范围" };
}

function defaultSelection(root, input, candidates) {
  const targets = (input.targets || []).filter(target => target.trim())
    .map(target => slash(path.relative(root, resolveProjectPath(root, target, { allowRoot: true }))));
  const specific = targets.filter(Boolean);
  const global = !specific.length && (targets.includes("") || allProjectPages(input.task));
  const { selected, scanRoots, basis } = specific.length ? targetSelection(root, specific, candidates) : {
    selected: global ? candidates : [], scanRoots: pageRoots(root),
    basis: global ? "按项目范围列出候选；请核对组件和排除项" : "请指定要处理的目录或页面，或用 --page-scope 声明范围",
  };
  return { affectedPages: selected.map(page => ({ path: page, expectation: "待补充可观察的功能预期" })), excludedPages: [], scanRoots, basis };
}

function planChangeScope(decision, input, root, kind, profile) {
  const { sourceHashes, separateProjects, ...baseline } = inspectSources(root, kind === "batch-pages");
  const selection = kind === "batch-pages" ? batchSelection(root, input, baseline.pages, sourceHashes) : {};
  if (selection.scanRoots) describeProjectBoundary(selection, separateProjects);
  if (kind === "batch-pages" && profile === "wl-jh" && !baseline.problems.length) {
    groupPageComponents(root, input, baseline.pages, sourceHashes, selection);
  }
  const changeScope = { kind, baseline, ...selection,
    candidateCompleteness: "filesystem-and-static-witnesses; semantic scope needs confirmation" };
  return { ...decision, changeScope, requiredFiles: [...new Set([...decision.requiredFiles, ".wl-skills/guides/change-scope.md"])], requiredChecks: [...new Set([...decision.requiredChecks, ...scopeCheckIds(kind)])] };
}

function describeProjectBoundary(selection, directories) {
  const relevant = directories.filter(directory => withinScanRoots(directory, selection.scanRoots)
    || selection.scanRoots.some(scanRoot => withinScanRoots(scanRoot, [directory])));
  if (!relevant.length) return;
  selection.separateProjects = relevant;
  selection.basis += `。范围内另有 ${relevant.length} 个独立工程未纳入，请从各自根目录处理，见 separateProjects`;
}

function attachScope(decision, input, root) {
  const kind = decision.applicable === true ? scopeKind(input.task) : null;
  if (!kind || kind === "batch-pages" && decision.backendWorkflow) return decision;
  return planChangeScope(decision, input, root, kind, "wl-jh");
}

function robotScopeGap(decision, reason, suggestion = "在项目内补充包含 basis、affectedPages、excludedPages 的 JSON 清单，并用 --page-scope 重新判定。") {
  return { ...decision, status: "needs-context", ready: false, reason, reasons: [...decision.reasons, reason],
    gaps: [...decision.gaps, { reason, suggestion }], requiredChecks: [] };
}

function attachRobotScope(decision, input, root, kind) {
  if (!decision.applicable || decision.pageDelivery?.blocked || decision.status === "gap") return decision;
  if (kind === "menu-order") return robotScopeGap(decision, "RobotAdmin 的批量页面清单只验收页面改动。请先拆分菜单排序与页面改动。");
  if (kind === "negated") return robotScopeGap(decision, "当前任务明确排除了批量改动。", "请移除 --page-scope，或重新确认需要逐页验收的范围。");
  if (kind !== "batch-pages") return decision;
  if (!input.pageScope) return robotScopeGap(decision, "批量页面任务需要声明每个受影响页面和实际验收预期。");
  return robotScopePlan(decision, input, root);
}

function robotScopePlan(decision, input, root) {
  try {
    // Check ownership before scanning the source inventory for a declared scope.
    fs.statSync(assertProjectOwnership(root, input.pageScope));
    const scoped = planChangeScope(decision, input, root, "batch-pages", "robot-admin");
    if (!scoped.changeScope.affectedPages.length) return robotScopeGap(decision, "清单至少应包含一个受影响页面。");
    return scoped;
  } catch (error) {
    const reason = error.code === "ENOENT" ? "未找到项目内的 --page-scope 文件。"
      : error instanceof SyntaxError ? "项目内的 --page-scope 文件不是有效的 JSON。" : error.message;
    return robotScopeGap(decision, reason);
  }
}

function batchSelection(root, input, pages, sourceHashes) {
  const selection = readSelection(root, input.pageScope, pages) || defaultSelection(root, input, pages);
  // Drafts still lack expectations and cannot pass validation. Trace dependencies
  // when the caller confirms a narrower scope, retaining the full baseline for both.
  if (selection.file && pages.some(page => !withinScanRoots(page, selection.scanRoots))) {
    selection.witnesses = require("./page-scope-witness").scopeWitnesses(root, pages, sourceHashes, input);
  }
  return selection;
}

function groupPageComponents(root, input, pages, hashes, selection) {
  if (!pages.some(page => page.includes("/components/"))) return;
  const declared = new Set([...selection.affectedPages, ...selection.excludedPages].map(page => page.path));
  const candidates = pages.filter(page => withinScanRoots(page, selection.scanRoots) && !(selection.file && declared.has(page)));
  const linked = require("./page-scope-witness").linkedComponents(root, candidates, hashes, declared, input);
  if (!linked.length) return;
  selection.linkedComponents = linked;
  if (selection.file) return;
  const components = new Set(linked.map(item => item.path));
  selection.affectedPages = selection.affectedPages.filter(page => !components.has(page.path));
  selection.basis += `。另有 ${linked.length} 个子组件随所属页面核对，见 linkedComponents`;
}

function scopeCheckIds(kind) {
  return kind === "menu-order" ? ["menu-source-scope"] : ["batch-page-inventory", "batch-page-coverage", "batch-page-behavior"];
}

function changedFiles(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(file => before[file] !== after[file]);
}

function menuAssessment(scope, current) {
  const changes = changedFiles(scope.baseline.files, current.files);
  const problems = [...scope.baseline.problems, ...current.problems];
  const status = changes.length ? "failed" : problems.length ? "skipped" : "passed";
  return { kind: scope.kind, changes, problems, checks: [{ id: "menu-source-scope", status,
    reason: changes.length ? "菜单排序越界：页面源码/目录、pages 注册表或路由发生变化，恢复后再执行" : problems.length ? "基线不完整，不能证明源码范围未变" : "页面文件、pages 注册表和路由与任务基线一致；仅证明源码范围" }] };
}

function coveredPages(root, status, checkedFiles, pages) {
  const candidates = [...(checkedFiles || []).map(file => ({ path: file })), ...(status.tools || []).flatMap(tool => tool.checkedFiles || [])];
  // Match current ownership before opening evidence from a previous scope.
  const entries = new Set(pages.map(page => page + "/index.vue"));
  return new Set(candidates.filter(file => entries.has(file.path) && currentFile(root, file)).map(file => path.posix.dirname(file.path)));
}

function currentFile(root, file) {
  try {
    const physical = resolveProjectPath(root, file.path);
    return fs.statSync(physical).isFile() && (!file.sha256 || digest(fs.readFileSync(physical)) === file.sha256);
  } catch { return false; }
}

function selectionProblems(root, scope, current, unclassified, outside, components) {
  const affected = new Set(scope.affectedPages.map(page => page.path));
  const candidates = new Set([...scope.baseline.pages, ...current.pages]);
  for (const page of components) candidates.delete(page);
  const changedPages = new Set(changedFiles(scope.baseline.files, current.files).map(file => nearestPage(file, candidates)).filter(Boolean));
  const problems = [...scope.baseline.problems, ...current.problems];
  if (unclassified.length) problems.push(`还有 ${unclassified.length} 个未分类候选页，须明确影响或排除理由：${unclassified.slice(0, 30).join("、")}`);
  if (outside.length) problems.push(`扫描根外关联证据：${outside.slice(0, 12).map(item => `${item.page}（${item.witness}）`).join("、")}；扩大扫描根或填写逐页排除理由`);
  if (!scope.affectedPages.length) problems.push("尚未确认受影响页面；用 --page-scope 声明范围与功能预期");
  if (scope.affectedPages.some(page => page.expectation === "待补充可观察的功能预期")) problems.push("尚未确认每页可观察的功能预期；组件引用和 grep 不足以证明功能生效");
  for (const page of changedPages) if (!affected.has(page)) problems.push(`新增/删除、已排除或未声明的页面被修改：${page}`);
  if (scope.file && (!currentFile(root, { path: scope.file, sha256: scope.sha256 }))) problems.push("页面范围清单已变，请用同 runId 重新 task 后验证");
  return problems;
}

function outsideWitnesses(scope, current) {
  if (!scope.witnesses) return [];
  const accepted = new Set(scope.excludedPages.map(page => page.path));
  const outside = page => !withinScanRoots(page, scope.scanRoots) && !accepted.has(page);
  const imports = scope.witnesses.sources
    .filter(source => source.requested || current.sourceHashes[source.file] !== source.sha256)
    .flatMap(source => source.pages.map(page => ({ page, witness: `直接引用 ${source.file}` })));
  return [...new Map([...scope.witnesses.named, ...imports].filter(item => outside(item.page)).map(item => [item.page, item])).values()];
}

function currentComponents(root, scope, current) {
  if (!scope.linkedComponents?.length) return new Set();
  const owners = new Set(scope.linkedComponents.map(item => item.owner));
  const previous = new Set(scope.linkedComponents.map(item => item.path));
  const pages = current.pages.filter(page => previous.has(page));
  const verified = require("./page-scope-witness").linkedComponents(root, pages, current.sourceHashes, owners);
  return new Set(verified.map(item => item.path));
}

function classificationGaps(scope, current, outside, components) {
  const declared = new Set([...scope.affectedPages, ...scope.excludedPages].map(page => page.path));
  const inside = [...scope.baseline.pages, ...current.pages].filter(page => withinScanRoots(page, scope.scanRoots) && !components.has(page));
  return [...new Set([...inside, ...outside.map(item => item.page)])].filter(page => !declared.has(page));
}

function runPageVerifier(root, script, scope, current) {
  const physical = resolveProjectPath(root, script);
  const stat = fs.statSync(physical);
  if (!/\.[cm]?js$/.test(physical) || !stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error("page-verifier 必须是项目内已存在且不超过2MiB的 JS 测试适配脚本");
  const inputs = readVerifierInputs(root, scope.verifierInputs || []);
  if (inputs.reason) return { status: "failed", reason: inputs.reason, pages: [] };
  const inputEvidence = inputs.files.length ? { inputs: inputs.files, inputsSha256: digest(JSON.stringify(inputs.files)) } : {};
  const invocation = { executable: process.execPath, args: [slash(path.relative(root, physical))], cwd: root, sha256: digest(fs.readFileSync(physical)), ...inputEvidence };
  console.error(`逐页功能验证（显式选择）：${JSON.stringify(invocation)}`);
  const result = spawnSync(process.execPath, [physical], { cwd: root, input: JSON.stringify({ pages: scope.affectedPages, fingerprint: current.fingerprint, scopeFingerprint: selectionFingerprint(scope) }), encoding: "utf8", timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) return { status: "failed", reason: "显式选择的逐页验证脚本失败/超时；未读取原始输出以避免泄露", invocation, pages: [] };
  if (!verificationInputsFresh(root, invocation, scope, current)) return { status: "failed", reason: "验证期间源码、范围、验证脚本或声明的验证依赖改变，结果不采信", invocation, pages: [] };
  return verifierPages(JSON.parse(result.stdout), scope, invocation, current.fingerprint);
}

function readVerifierInputs(root, declared) {
  const files = [];
  let bytes = 0;
  for (const relative of declared) {
    try {
      const physical = resolveProjectPath(root, relative);
      const stat = fs.lstatSync(physical);
      if (!stat.isFile() || stat.size > VERIFIER_FILE_BYTES || bytes + stat.size > VERIFIER_TOTAL_BYTES) {
        return { reason: `验证依赖须为普通文件并满足单文件 2 MiB、合计 8 MiB 上限：${relative}` };
      }
      const source = fs.readFileSync(physical);
      if (source.length !== stat.size) return { reason: `验证依赖正在改变：${relative}` };
      bytes += source.length;
      files.push({ path: relative, sha256: digest(source) });
    } catch {
      return { reason: `声明的验证依赖缺失、越界或无法读取：${relative}` };
    }
  }
  return { files };
}

function verifierInputsFresh(root, invocation, scope) {
  const current = readVerifierInputs(root, scope.verifierInputs || []);
  if (!current.files) return false;
  // 用没有被摘要深度/条数上限截断的总指纹复核全部细项。
  const currentHash = current.files.length ? digest(JSON.stringify(current.files)) : undefined;
  return currentHash === invocation.inputsSha256;
}

function verificationInputsFresh(root, invocation, scope, current) {
  return inspectSources(root).fingerprint === current.fingerprint && currentFile(root, { path: invocation.args[0], sha256: invocation.sha256 })
    && (!scope.file || currentFile(root, { path: scope.file, sha256: scope.sha256 })) && verifierInputsFresh(root, invocation, scope);
}

function selectionFingerprint(scope) {
  return digest(JSON.stringify({ affectedPages: scope.affectedPages, excludedPages: scope.excludedPages, scanRoots: scope.scanRoots, basis: scope.basis, verifierInputs: scope.verifierInputs, linkedComponents: scope.linkedComponents }));
}

function verifierPages(value, scope, invocation, fingerprint) {
  const { pages } = value;
  if (!Array.isArray(pages) || pages.length !== scope.affectedPages.length) throw new Error("page-verifier 必须逐一返回所有影响页面的 pages 结果");
  const expected = new Map(scope.affectedPages.map(page => [page.path, page]));
  const browserChecks = [];
  const verified = pages.map(page => {
    const requirement = expected.get(page.path);
    if (!expected.delete(page.path) || !["passed", "failed"].includes(page.status) || !Number.isInteger(page.assertions) || page.assertions < 1) throw new Error("page-verifier 页面重复、未知或没有实际断言计数");
    const { checks, ...receipt } = verifierPage(page, requirement.browserChecks);
    if (checks) browserChecks.push(...checks.map(check => ({ path: page.path, ...check })));
    return receipt;
  });
  const failedPages = verified.filter(page => page.status === "failed").map(page => page.path);
  const reason = failedPages.length ? `逐页功能断言未通过：${sampleReasons(failedPages)}`
    : "实际执行指定项目脚本的逐页断言结果；已声明的 browserChecks 须逐项通过，测试质量和场景完整性仍需审阅";
  return { status: failedPages.length ? "failed" : "passed", reason, pageCount: verified.length, resultsSha256: digest(JSON.stringify(pages)), pages: verified, ...(browserChecks.length ? { browserChecks } : {}), invocation, fingerprint, scopeFingerprint: selectionFingerprint(scope) };
}

function verifierPage(page, required) {
  const record = { path: page.path, status: page.status, assertions: page.assertions };
  if (!required) return record;
  const remaining = new Set(required);
  const checks = [];
  for (const check of Array.isArray(page.browserChecks) ? page.browserChecks : []) {
    if (!check || !remaining.delete(check.id) || !["passed", "failed"].includes(check.status)) {
      return { ...record, status: "failed", browserCheckError: "浏览器结果含未知、重复检查或无效状态" };
    }
    checks.push({ id: check.id, status: check.status });
  }
  const status = remaining.size || checks.some(check => check.status === "failed") ? "failed" : record.status;
  return { ...record, status, checks, ...(remaining.size ? { missingBrowserChecks: [...remaining] } : {}) };
}

function priorBehavior(root, status, scope, current) {
  const latest = (status.tools || []).filter(tool => matchingBehavior(tool.summary?.changeScope?.behavior, scope, current))
    .sort((left, right) => String(right.executionStartedAt || right.recordedAt).localeCompare(String(left.executionStartedAt || left.recordedAt))
      || Number(right.summary.changeScope.behavior.status === "failed") - Number(left.summary.changeScope.behavior.status === "failed"))[0]?.summary.changeScope.behavior;
  if (latest?.invocation && !currentFile(root, { path: latest.invocation.args[0], sha256: latest.invocation.sha256 })) {
    return { status: "skipped", reason: "最近一次验证的脚本已改变，须重新执行；不退回更旧的通过结果", pages: [] };
  }
  if (latest?.invocation && !verifierInputsFresh(root, latest.invocation, scope)) {
    return { status: "skipped", reason: "最近一次验证的声明依赖已改变或不可取证，须重新执行；不退回更旧的通过结果", pages: [] };
  }
  return latest || { status: "skipped", reason: "未运行逐页功能验证；静态扫描不能证明功能生效", pages: scope.affectedPages.map(page => ({ path: page.path, status: "unverified" })) };
}

function matchingBehavior(behavior, scope, current) {
  return behavior?.fingerprint === current.fingerprint && behavior.scopeFingerprint === selectionFingerprint(scope)
    && ["passed", "failed"].includes(behavior.status);
}

function assessScope(root, status, checkedFiles, verifier) {
  const scope = status.decision?.changeScope;
  if (!scope) return null;
  const current = inspectSources(root, scope.kind === "batch-pages");
  if (scope.kind === "menu-order") return menuAssessment(scope, current);
  const outside = outsideWitnesses(scope, current);
  const components = currentComponents(root, scope, current);
  const unclassified = classificationGaps(scope, current, outside, components);
  const problems = selectionProblems(root, scope, current, unclassified, outside, components);
  const covered = coveredPages(root, status, checkedFiles, current.pages);
  const missing = scope.affectedPages.filter(page => !covered.has(page.path)).map(page => page.path);
  if (missing.some(page => withinScanRoots(page, current.separateProjects))) {
    problems.push("原计划页面已归属独立工程，请按当前工程边界重新确认范围");
  }
  const behavior = scopeBehavior(root, status, scope, current, problems, verifier);
  return { kind: scope.kind, problems, missing, unclassifiedCandidates: unclassified.slice(0, 200), unclassifiedCount: unclassified.length,
    ...(outside.length ? { outsideWitnesses: outside.slice(0, 30) } : {}), behavior, checks: batchChecks(scope, problems, missing, behavior) };
}

function scopeBehavior(root, status, scope, current, problems, verifier) {
  if (problems.length) return { status: "skipped", reason: "范围清单尚未闭合，未运行/采信逐页行为验证", pages: [] };
  if (!verifier) return priorBehavior(root, status, scope, current);
  let behavior;
  try { behavior = runPageVerifier(root, verifier, scope, current); }
  catch { behavior = { status: "failed", reason: "逐页验证脚本路径/输出不可核对；本次失败不能由旧成功或静态扫描消项", pages: [] }; }
  return { ...behavior, fingerprint: current.fingerprint, scopeFingerprint: selectionFingerprint(scope) };
}

// The arrays still carry every item. Avoid copying hundreds of paths to
// each check, issue and human receipt, hiding the following check.
function sampleReasons(items) {
  return items.slice(0, 3).join("、") + (items.length > 3 ? `（共 ${items.length} 项）` : "");
}

function coverageReason(scope, missing) {
  if (!scope.affectedPages.length) return "尚未确定要检查的页面，未核对静态覆盖。";
  return missing.length ? `尚未静态校验：${sampleReasons(missing)}` : "已声明页面 index.vue 均有当前源码的实际静态校验记录";
}

function batchChecks(scope, problems, missing, behavior) {
  const browserRequired = scope.affectedPages.some(page => page.browserChecks?.length);
  const behaviorStatus = problems.length ? "skipped" : behavior.status;
  const behaviorReason = browserRequired && behaviorStatus === "skipped"
    ? `已声明浏览器验收，缺少当前范围的有效结果：${behavior.reason}`
    : behavior.reason;
  return [
    { id: "batch-page-inventory", status: problems.length ? "skipped" : "passed", reason: sampleReasons(problems) || "已声明范围依据、逐页预期与排除理由；语义范围仍由需求审阅确认" },
    { id: "batch-page-coverage", status: missing.length || !scope.affectedPages.length ? "skipped" : "passed", reason: coverageReason(scope, missing) },
    { id: "batch-page-behavior", status: behaviorStatus, reason: behaviorReason, ...(browserRequired ? { blocksValidation: true } : {}) },
  ];
}

function enforceMenuTask(root, status, name, input) {
  if (status.decision?.changeScope?.kind !== "menu-order" || !/^wls_menu_(?:upsert|sync_from_report|delete)$/.test(name)) return;
  const assessment = assessScope(root, status);
  if (assessment.checks.some(check => check.status !== "passed")) throw new Error("菜单排序源码边界未通过；禁止继续写入菜单，请先核对 status 中的 changeScopeVerification");
  if (name !== "wls_menu_upsert") throw new Error("仅排序任务只允许 wls_menu_upsert 的 orderOnly 模式，不能同步报告或删除菜单");
  input.orderOnly = true;
}

module.exports = { attachScope, attachRobotScope, assessScope, enforceMenuTask, menuOrderMatch, scopeKind, robotScopeIntent };
