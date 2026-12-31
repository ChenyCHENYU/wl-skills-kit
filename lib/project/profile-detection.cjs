"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseProgram, staticTemplateNodes, templateProps } = require("../adapters/vue-source.cjs");
const { isNestedProject } = require("./target-scope.cjs");

const ROBOT_PACKAGE = "@robot-admin/naive-ui-components";
const WL_PACKAGES = ["@jhlc/common-core", "@jhlc/jh-ui"];
const ENTRY_FILES = ["src/main-core.ts", "src/main.ts", "src/main.js", "vite.config.ts", "vite.config.js", "src/config/vite/viteComponentsConfig.ts"];
const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", "dist-ssr", "target", "coverage", "storybook-static", "vendor"]);
const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_PAGE_FILES = 32;
const MAX_ENTRIES = 400;
const MAX_DEPTH = 5;

function ownFile(root, relative) {
  const segments = relative.split(path.sep);
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    const info = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!info || info.isSymbolicLink()) return null;
    if (index === segments.length - 1) return info.isFile() && info.size <= MAX_SOURCE_BYTES ? current : null;
    if (!info.isDirectory() || isNestedProject(root, current)) return null;
  }
  return null;
}

function readOwnSource(root, relative) {
  const absolute = ownFile(root, relative);
  return absolute ? fs.readFileSync(absolute, "utf8") : null;
}

function declaredDependencies(metadata) {
  return { ...metadata?.dependencies, ...metadata?.devDependencies, ...metadata?.optionalDependencies };
}

function recognizedProfileCandidates(deps) {
  const evidence = new Map();
  if (deps[ROBOT_PACKAGE]) evidence.set("robot-admin", ROBOT_PACKAGE);
  const wl = WL_PACKAGES.find((dependency) => deps[dependency]);
  if (wl) evidence.set("wl-jh", wl);
  return evidence;
}

function declaredProjectType(root) {
  const source = readOwnSource(root, ".wl-skills-scope.json");
  if (!source) return null;
  try { return JSON.parse(source)?.projectType; } catch { return null; }
}

function mobilePlatform(root, deps) {
  const mobile = Object.keys(deps).find((name) => /^@dcloudio\/uni(?:-|$)|^@tarojs\/|^react-native$|^expo$|^@ionic\/|^@capacitor\//u.test(name));
  if (mobile) return { source: "package.json", detail: `检测到移动端依赖 ${mobile}` };
  if (ownFile(root, "pages.json") && ownFile(root, "manifest.json")) {
    return { source: "pages.json + manifest.json", detail: "检测到移动端入口" };
  }
  return null;
}

function workspaceWithoutApplication(root, metadata, projectType) {
  if (!metadata?.workspaces || projectType === "pc") return false;
  return !ownFile(root, "src/main.ts") && !ownFile(root, "src/main.js");
}

function otherProjectType(root, deps, metadata) {
  const projectType = declaredProjectType(root);
  if (projectType && !["pc", "unknown"].includes(projectType)) {
    return { source: ".wl-skills-scope.json", detail: `项目声明的类型为 ${projectType}，请选择 PC Vue 项目根目录` };
  }
  if (workspaceWithoutApplication(root, metadata, projectType)) {
    return { source: "package.json", detail: "检测到多项目工作区，请选择对应的 PC Vue 项目根目录" };
  }
  if (deps.vue) return null;
  if (deps.react || deps.svelte || deps["@angular/core"]) {
    return { source: "package.json", detail: "当前项目未声明 Vue，使用另一套前端框架" };
  }
  return null;
}

function createDetection(suggestion, confidence, evidence, candidates, projectStage = null, candidateDetails = []) {
  return { suggestion, confidence, evidence, candidates, projectStage, candidateDetails };
}

function ownedParsers() {
  try {
    return { babel: require("@babel/parser"), sfc: require("@vue/compiler-sfc") };
  } catch {
    return null;
  }
}

function namedImport(program, source, imported) {
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration" || !source(statement.source.value) || statement.importKind === "type") continue;
    const binding = statement.specifiers.find((item) => item.importKind !== "type" && (item.imported?.name || "default") === imported);
    if (binding) return binding.local.name;
  }
  return null;
}

function someNode(root, predicate) {
  const children = root ? [root] : [];
  while (children.length) {
    const node = children.pop();
    if (predicate(node)) return true;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) children.push(...value.filter((child) => child?.type));
      else if (value?.type) children.push(value);
    }
  }
  return false;
}

function isCall(node, name) {
  return node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === name;
}

function field(node, key) {
  return node?.properties?.find((property) => property.type === "ObjectProperty" && !property.computed && (property.key.name || property.key.value) === key)?.value;
}

function hasWlPreset(body) {
  const install = namedImport(body, (source) => source === "@agile-team/wl-skills-ui/runtime/common-preset", "installCommonPreset");
  if (!install) return false;
  return someNode(body, (node) => isCall(node, install) && ["legacy-jh-ag", "legacy-jh-element", "native-jh-ag"].includes(field(node.arguments[0], "profile")?.value));
}

function topLevelVariables(program) {
  return program.body.flatMap((statement) => statement.type === "VariableDeclaration" ? statement.declarations : []);
}

function variableValues(program) {
  return new Map(topLevelVariables(program).filter(({ id }) => id.type === "Identifier").map(({ id, init }) => [id.name, init]));
}

function staticString(node, variables) {
  return node?.type === "Identifier" ? variables.get(node.name)?.value : node?.value;
}

function packageResolverUrl(source, program) {
  if (source?.type !== "MemberExpression" || source.computed || source.property.name !== "href") return false;
  const toUrl = namedImport(program, (module) => module === "node:url" || module === "url", "pathToFileURL");
  const resolve = namedImport(program, (module) => module === "node:path" || module === "path", "resolve");
  const variables = variableValues(program);
  const url = variables.get(source.object.name);
  if (!url || !isCall(url, toUrl)) return false;
  return resolverInsidePackage(url.arguments[0], resolve, variables);
}

function resolverInsidePackage(file, resolve, variables) {
  if (!file || !isCall(file, resolve)) return false;
  const [directory, resolverFile] = file.arguments;
  if (staticString(resolverFile, variables) !== "dist/resolver.js") return false;
  const packageRoot = variables.get(directory?.name);
  if (!packageRoot || !isCall(packageRoot, resolve)) return false;
  const segments = packageRoot.arguments.map((segment) => staticString(segment, variables));
  return segments.at(-2) === "node_modules" && segments.at(-1) === ROBOT_PACKAGE;
}

function dynamicImportSource(node) {
  const untyped = node?.type === "TSAsExpression" ? node.expression : node;
  const expression = untyped?.type === "AwaitExpression" ? untyped.argument : untyped;
  if (expression?.type === "ImportExpression") return expression.source;
  if (expression?.type === "CallExpression" && expression.callee.type === "Import") return expression.arguments[0];
  return null;
}

function robotDynamicImport(declaration, program) {
  if (declaration.id.type !== "ObjectPattern") return null;
  const source = dynamicImportSource(declaration.init);
  if (source?.value !== `${ROBOT_PACKAGE}/resolver` && !packageResolverUrl(source, program)) return null;
  return declaration.id.properties.find((property) => property.key?.name === "RobotNaiveUiResolver")?.value?.name;
}

function robotResolver(body) {
  const direct = namedImport(body, (source) => source === `${ROBOT_PACKAGE}/resolver`, "RobotNaiveUiResolver");
  if (direct) return direct;
  return topLevelVariables(body).map((declaration) => robotDynamicImport(declaration, body)).find(Boolean) || null;
}

function hasRobotResolver(body) {
  const components = namedImport(body, (source) => source === "unplugin-vue-components/vite", "default");
  const resolver = robotResolver(body);
  if (!components || !resolver) return false;
  return someNode(body, (node) => isCall(node, components) && someNode(field(node.arguments[0], "resolvers"), (entry) => isCall(entry, resolver)));
}

function entryEvidence(root, profile, parsers) {
  for (const relative of ENTRY_FILES) {
    const source = readOwnSource(root, relative);
    if (!source) continue;
    let program;
    try { program = parseProgram(parsers.babel, source, path.extname(relative).slice(1)); } catch { continue; }
    const exists = profile === "robot-admin" ? hasRobotResolver(program) : hasWlPreset(program);
    if (exists) return {
      source: relative,
      detail: profile === "robot-admin" ? "项目将 RobotNaiveUiResolver 接入 Vue 组件解析" : "项目启用了 JH 界面预设",
    };
  }
  return null;
}

function candidateDirectory(root, relative) {
  const absolute = path.join(root, relative);
  const parent = fs.lstatSync(path.dirname(absolute), { throwIfNoEntry: false });
  if (!parent?.isDirectory() || parent.isSymbolicLink() || isNestedProject(root, path.dirname(absolute))) return false;
  const info = fs.lstatSync(absolute, { throwIfNoEntry: false });
  return Boolean(info?.isDirectory() && !info.isSymbolicLink() && !isNestedProject(root, absolute));
}

function directoryEntries(root, relative, remaining) {
  if (!candidateDirectory(root, relative)) return [];
  const handle = fs.opendirSync(path.join(root, relative));
  const entries = [];
  try {
    for (let index = 0; index < remaining; index++) {
      const entry = handle.readSync();
      if (!entry) break;
      entries.push(entry);
    }
  } finally { handle.closeSync(); }
  return entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function pageDirectory(entry, depth) {
  return depth < MAX_DEPTH && entry.isDirectory() && !entry.name.startsWith(".") && !SKIPPED_DIRECTORIES.has(entry.name);
}

function collectPages(root) {
  const queue = [{ relative: path.join("src", "pages"), depth: 0 }, { relative: path.join("src", "views"), depth: 0 }];
  const files = [];
  let remaining = MAX_ENTRIES;
  while (queue.length && files.length < MAX_PAGE_FILES && remaining > 0) {
    const { relative, depth } = queue.pop();
    const entries = directoryEntries(root, relative, Math.min(48, remaining));
    remaining -= entries.length;
    for (const entry of entries) {
      if (files.length >= MAX_PAGE_FILES) break;
      if (entry.isFile() && entry.name.endsWith(".vue")) files.push(path.join(relative, entry.name));
    }
    const children = entries.filter((entry) => pageDirectory(entry, depth)).reverse();
    for (const child of children) queue.push({ relative: path.join(relative, child.name), depth: depth + 1 });
  }
  return files;
}

function localRobotTableSource(program) {
  const direct = (statement) => statement.type === "ImportDeclaration" && statement.importKind !== "type" &&
    statement.specifiers.some((binding) => binding.local.name === "C_Table" && binding.importKind !== "type");
  return program.body.some(direct) || variableValues(program).has("C_Table");
}

function pagePrograms(descriptor, parsers) {
  const programs = [];
  for (const block of [descriptor.scriptSetup, descriptor.script]) {
    if (!block) continue;
    if (block.src) return null;
    try { programs.push(parseProgram(parsers.babel, block.content, block.lang || "js")); } catch { return null; }
  }
  return programs;
}

function usesImportedRobotTable(program, tags) {
  const library = namedImport(program, (source) => source === ROBOT_PACKAGE || source === `${ROBOT_PACKAGE}/C_Table`, "C_Table");
  return tags.includes(library);
}

function hasRobotTable(page, parsers, registration) {
  const programs = pagePrograms(page.descriptor, parsers);
  if (!programs) return false;
  const tags = page.nodes.map(({ tag }) => tag);
  if (programs.some((program) => usesImportedRobotTable(program, tags))) return true;
  return Boolean(registration && tags.includes("C_Table") && !programs.some(localRobotTableSource));
}

function hasWlTable(nodes) {
  const tables = nodes.filter((node) => /^(?:BaseTable|base-table)$/u.test(node.tag));
  const ag = (node) => templateProps(node).some(({ key, text, isAttribute }) => isAttribute && key === "render-type" && text === "agGrid");
  return tables.length > 0 && (tables.some(ag) || nodes.some((node) => node.tag === "jh-pagination"));
}

function parsedPage(root, relative, parsers) {
  const source = readOwnSource(root, relative);
  if (!source) return null;
  const result = parsers.sfc.parse(source, { filename: relative });
  if (result.errors.length || result.descriptor.template?.src) return null;
  const { descriptor } = result;
  return { relative, descriptor, nodes: staticTemplateNodes(descriptor.template?.ast) };
}

function pageMatches(page, profile, parsers, registration) {
  if (profile === "wl-jh") return hasWlTable(page.nodes);
  return hasRobotTable(page, parsers, registration);
}

function collectProjectSignals(root, files, candidates) {
  const parsers = ownedParsers();
  if (!parsers) return [];
  const pages = files.map((file) => parsedPage(root, file, parsers)).filter(Boolean);
  return candidates.map((id) => {
    const registration = entryEvidence(root, id, parsers);
    const matched = pages.filter((page) => pageMatches(page, id, parsers, registration));
    return { id, registration, pageCount: matched.length, examplePage: matched[0]?.relative ?? null };
  });
}

function existingProjectStage(root, files) {
  const known = [".wl-skills/state/kit/manifest.json", ".wl-skills-manifest.json"];
  return files.length > 0 || known.some((file) => ownFile(root, file)) ? "existing" : "new";
}

function candidateEvidence(signal) {
  const evidence = signal.registration ? [signal.registration] : [];
  if (signal.examplePage) evidence.push({
    source: signal.examplePage,
    detail: signal.id === "robot-admin" ? `抽样发现 ${signal.pageCount} 个 RobotAdmin 表格页面` : `抽样发现 ${signal.pageCount} 个 BaseTable 与 JH/AG 页面`,
  });
  return evidence;
}

function projectRecommendation(signals, candidates) {
  if (candidates.length === 0) return { suggestion: null, confidence: "unknown" };
  const used = signals.filter(({ registration, pageCount }) => registration || pageCount);
  if (used.length === 1) return { suggestion: used[0].id, confidence: "verified" };
  if (candidates.length === 1) return { suggestion: candidates[0], confidence: "possible" };
  return { suggestion: null, confidence: "ambiguous" };
}

function collectDependencyEvidence(matches, direct) {
  return [...matches.values()].map((dependency) => ({
    source: "package.json",
    detail: direct[dependency] ? `声明了 ${dependency}` : `可选依赖包含 ${dependency}`,
  }));
}

function evaluateProfileCandidates(root, matches, metadata, metadataOnly) {
  const candidates = [...matches.keys()];
  const direct = { ...metadata?.dependencies, ...metadata?.devDependencies };
  const evidence = collectDependencyEvidence(matches, direct);
  if (metadataOnly) {
    const { suggestion, confidence } = projectRecommendation([], candidates);
    return createDetection(suggestion, confidence, evidence, candidates);
  }
  const files = collectPages(root);
  const signals = candidates.length ? collectProjectSignals(root, files, candidates) : [];
  const { suggestion, confidence } = projectRecommendation(signals, candidates);
  const level = suggestion && !direct[matches.get(suggestion)] ? "possible" : confidence;
  return createDetection(suggestion, level, [...evidence, ...signals.flatMap(candidateEvidence)], candidates, existingProjectStage(root, files), signals);
}

function inspectProfileEvidence(projectRoot, metadata, { metadataOnly = false } = {}) {
  const root = path.resolve(projectRoot);
  const deps = declaredDependencies(metadata);
  const unsupported = mobilePlatform(root, deps) ?? otherProjectType(root, deps, metadata);
  if (unsupported) return createDetection(null, "unsupported", [unsupported], []);
  return evaluateProfileCandidates(root, recognizedProfileCandidates(deps), metadata, metadataOnly);
}

module.exports = { inspectProfileEvidence };
