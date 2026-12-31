"use strict";

const path = require("node:path");
const { templateBindings, matchesTemplateBinding, templateSources } = require("../template-bindings.cjs");
const { parseProgram, unwrapExpression } = require("../../../lib/adapters/vue-source.cjs");
const { inspectListContract } = require("./list-api-types.cjs");

const REQUEST_CORE = /^@robot-admin\/request-core(?:\/axios)?$/u;
const NON_READ_CLIENT_METHODS = new Set(["post", "put", "patch", "delete", "request"]);
const FUNCTION_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const CALL_TYPES = new Set(["CallExpression", "OptionalCallExpression"]);
const NESTED_FUNCTION_TYPES = new Set([...FUNCTION_TYPES, "ObjectMethod", "ClassMethod"]);

function declaredFunctions(declaration) {
  if (declaration?.type === "FunctionDeclaration") return [[declaration.id?.name, declaration]];
  if (declaration?.type !== "VariableDeclaration") return [];
  return declaration.declarations.map(item => [item.id.name, unwrapExpression(item.init)]);
}

function localExport(body, exported) {
  const bindings = new Map(body.flatMap(statement => declaredFunctions(statement.declaration || statement)));
  for (const statement of body) {
    if (statement.type !== "ExportNamedDeclaration" || statement.exportKind === "type" || statement.source) continue;
    const direct = declaredFunctions(statement.declaration).find(([name]) => name === exported);
    if (direct) return direct[1];
    const alias = statement.specifiers.find(item => item.exportKind !== "type" && (item.exported.name || item.exported.value) === exported);
    if (alias) return bindings.get(alias.local.name);
  }
  return null;
}

function requestCoreImports(body) {
  const names = new Map();
  for (const entry of body) {
    if (entry.type !== "ImportDeclaration" || entry.importKind === "type" || !REQUEST_CORE.test(entry.source.value)) continue;
    for (const binding of entry.specifiers) {
      if (binding.type !== "ImportSpecifier" || binding.importKind === "type") continue;
      names.set(binding.local.name, binding.imported.name || binding.imported.value);
    }
  }
  return names;
}

function callKind(node, imports) {
  if (!CALL_TYPES.has(node.type)) return null;
  const { callee } = node;
  if (callee.type === "Identifier") {
    if (callee.name === "fetch") return "unknown";
    const imported = imports.get(callee.name);
    if (imported === "getData") return "read";
    return imported ? "unknown" : null;
  }
  if (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") return null;
  const method = callee.computed ? callee.property.value : callee.property.name;
  return NON_READ_CLIENT_METHODS.has(method) ? "unknown" : null;
}

function children(node) {
  return Object.values(node).flatMap(value => Array.isArray(value) ? value.filter(child => child?.type) : value?.type ? [value] : []);
}

function hasIdentifier(node, name) {
  const pending = [node];
  while (pending.length) {
    const current = pending.pop();
    if (current.type === "Identifier" && current.name === name) return true;
    pending.push(...children(current));
  }
  return false;
}

function shadowedReader(node, imports) {
  const pattern = node.type === "VariableDeclarator" || node.type === "FunctionDeclaration" ? node.id : null;
  return pattern && [...imports.entries()].some(([name, imported]) => imported === "getData" && hasIdentifier(pattern, name));
}

function functionSyntax(body, excluded = new Set()) {
  const pending = [{ node: body, nested: false }];
  const syntax = [];
  while (pending.length) {
    const item = pending.pop();
    const { node, nested } = item;
    if (excluded.has(node)) continue;
    syntax.push(item);
    pending.push(...children(node).map(child => ({ node: child, nested: nested || NESTED_FUNCTION_TYPES.has(node.type) })));
  }
  return syntax;
}

function staticBindings(syntax) {
  const bindings = new Map();
  for (const { node, nested } of syntax) {
    if (nested || node.type !== "VariableDeclaration" || node.kind !== "const") continue;
    for (const { id, init } of node.declarations) {
      if (id.type !== "Identifier") continue;
      bindings.set(id.name, bindings.has(id.name) ? null : init);
    }
  }
  return bindings;
}

function resolveAlias(value, bindings) {
  const seen = new Set();
  let node = unwrapExpression(value);
  while (node?.type === "Identifier" && bindings.get(node.name) && !seen.has(node.name)) {
    seen.add(node.name);
    node = unwrapExpression(bindings.get(node.name));
  }
  return node;
}

function staticPropertyName(property) {
  if (property.key?.type === "StringLiteral") return property.key.value;
  return property.computed ? null : property.key?.name;
}

function requestOption(options, key) {
  if (options?.type !== "ObjectExpression") return null;
  for (const property of [...options.properties].reverse()) {
    if (property.type === "SpreadElement") return null;
    if (staticPropertyName(property) === key) return property.value;
  }
  return null;
}

function memberName(node) {
  return node.computed ? node.property.value : node.property.name;
}

function isForwardedPage(value, property, pagination, bindings) {
  const node = resolveAlias(value, bindings);
  if (node?.type === "Identifier") return node.name === pagination[property];
  if (node?.type !== "MemberExpression" || !pagination.parameter) return false;
  const receiver = resolveAlias(node.object, bindings);
  return receiver?.type === "Identifier" && receiver.name === pagination.parameter && memberName(node) === property;
}

function forwardsPageOption(value, property, pagination, bindings, seen = new Set()) {
  const node = resolveAlias(value, bindings);
  if (node?.type === "Identifier") return node.name === pagination.parameter;
  if (node?.type !== "ObjectExpression" || seen.has(node)) return false;
  seen.add(node);
  for (const option of [...node.properties].reverse()) {
    if (option.type === "SpreadElement") return forwardsPageOption(option.argument, property, pagination, bindings, seen);
    if (staticPropertyName(option) === property) {
      return isForwardedPage(option.value, property, pagination, bindings);
    }
  }
  return false;
}

// Only flag proven drops. Renamed filters, spread objects and conversions
// belong to the project's own adapter and need an actual exchange to confirm.
function checkSubmittedFilters(observed, options, bindings, query) {
  if (!query?.length) return;
  const params = requestOption(options, "params");
  if (params?.type !== "ObjectExpression") return;
  const keys = params.properties.map(staticPropertyName);
  const known = new Set(["page", "pageSize", ...query.map(item => item.name)]);
  if (!keys.every(key => known.has(key))) return;
  for (const { name } of query) {
    const value = resolveAlias(requestOption(params, name), bindings);
    if (!value || ["StringLiteral", "NumericLiteral", "BooleanLiteral", "NullLiteral"].includes(value.type)) observed.add("filter:" + name);
  }
}

function recordReadOptions(observed, node, contract, bindings) {
  const options = resolveAlias(node.arguments[1], bindings);
  const signalValue = resolveAlias(requestOption(options, "signal"), bindings);
  const hasSignal = signalValue?.name === contract.signal;
  const requestParams = requestOption(options, "params");
  const hasPagination = ["page", "pageSize"].every(property => forwardsPageOption(requestParams, property, contract.pagination, bindings));
  if (hasSignal) observed.add("signal");
  if (hasPagination) observed.add("pagination");
  if (hasSignal && hasPagination) observed.add("compatible");
  return hasSignal && hasPagination;
}

function functionReturns(body, syntax) {
  return body.type === "BlockStatement"
    ? syntax.filter(item => !item.nested && item.node.type === "ReturnStatement").map(item => item.node.argument)
    : [body];
}

function responseMember(value, response, keys) {
  const node = unwrapExpression(value);
  if (!keys.length) return node?.type === "Identifier" && node.name === response?.name;
  return node?.type === "MemberExpression" && memberName(node) === keys.at(-1)
    && responseMember(node.object, response, keys.slice(0, -1));
}

function normalizedResponse(value, entry, { rows, total }) {
  // Each response layer is preserved. Only the rows array may be replaced.
  if (rows.every((key, index) => total[index] === key)) return null;
  const response = unwrapExpression(value.properties[0]?.argument);
  if (response?.type !== "Identifier") return null;
  let current = value;
  for (const [index, key] of rows.entries()) {
    current = mappedMember(current, response, rows.slice(0, index), key);
  }
  if (!isRowMap(current, response, rows)) return null;
  return responseImmediatelyReturned(entry.body, value, response.name);
}

function responseImmediatelyReturned(body, object, name) {
  const [statement, returned] = (body.body || []).slice(-2);
  if (returned?.type !== "ReturnStatement" || unwrapExpression(returned.argument) !== object) return null;
  if (statement.kind !== "const" || statement.declarations.length !== 1) return null;
  const declaration = statement.declarations[0];
  if (declaration.id.name !== name) return null;
  const awaited = unwrapExpression(declaration.init);
  // No intervening statement may replace parts of the response envelope.
  return awaited?.type === "AwaitExpression" ? unwrapExpression(awaited.argument) : null;
}

function mappedMember(node, response, parent, key) {
  if (node?.type !== "ObjectExpression" || node.properties.length !== 2) return null;
  const [spread, field] = node.properties;
  return spread.type === "SpreadElement" && field.type === "ObjectProperty" && staticPropertyName(field) === key
    && responseMember(spread.argument, response, parent) ? unwrapExpression(field.value) : null;
}

function synchronousMapper(mapper, responseName) {
  return FUNCTION_TYPES.has(mapper?.type) && !mapper.async && !mapper.generator && !hasIdentifier(mapper, responseName);
}

function isRowMap(node, response, rows) {
  return node?.type === "CallExpression" && node.arguments.length === 1 && node.callee.type === "MemberExpression"
    && memberName(node.callee) === "map" && responseMember(node.callee.object, response, rows)
    && synchronousMapper(node.arguments[0], response.name);
}

function projectMockBranches(entry, moduleBody, syntax) {
  const declaration = moduleBody.find(node => node.type === "ImportDeclaration"
    && node.importKind !== "type" && node.source.value === "@/config/dataMode");
  const name = declaration?.specifiers.find(binding => binding.type === "ImportSpecifier"
    && binding.importKind !== "type" && binding.imported.name === "isMockDataMode")?.local.name;
  if (!name || entry.params.some(parameter => hasIdentifier(parameter, name)) || hasMockShadow(syntax, name)) return new Set();
  return new Set((entry.body.body || []).filter(statement => isMockBranch(statement, name))
    .map(statement => statement.consequent));
}

function hasMockShadow(syntax, name) {
  return syntax.some(({ node, nested }) => !nested && (
    node.type === "VariableDeclarator" || node.type === "FunctionDeclaration" || node.type === "ClassDeclaration"
  ) && node.id && hasIdentifier(node.id, name));
}

function isMockBranch(statement, name) {
  const test = unwrapExpression(statement.test);
  return statement.type === "IfStatement" && test?.type === "CallExpression"
    && test.callee.type === "Identifier" && test.callee.name === name && !test.arguments.length;
}

function returnedValues(entry, syntax, bindings, imports, responsePaths) {
  const pending = functionReturns(entry.body, syntax);
  const values = new Set();
  const mapped = new Set();
  let unresolved = false;
  while (pending.length) {
    const node = resolveAlias(pending.pop(), bindings);
    if (!node) { unresolved = true; continue; }
    if (values.has(node)) continue;
    values.add(node);
    if (node.type === "AwaitExpression") pending.push(node.argument);
    else if (node.type === "ConditionalExpression") pending.push(node.consequent, node.alternate);
    else if (node.type === "ObjectExpression") {
      const origin = normalizedResponse(node, entry, responsePaths);
      if (origin && callKind(origin, imports) === "read") {
        values.add(origin);
        mapped.add(origin);
      } else unresolved = true;
    } else if (callKind(node, imports) !== "read") unresolved = true;
  }
  return { values, mapped, unresolved };
}

function observedRequests(entry, moduleBody, imports, contract) {
  const observed = new Set();
  const syntax = functionSyntax(entry.body);
  // An explicit project mock branch has its own response binding. Keep its
  // requests visible to the read-only check without using its returned data
  // or local bindings as proof of the remote response shape.
  const remoteSyntax = functionSyntax(entry.body, projectMockBranches(entry, moduleBody, syntax));
  const bindings = staticBindings(remoteSyntax);
  const returns = returnedValues(entry, remoteSyntax, bindings, imports, contract.responsePaths);
  if (returns.mapped.size && returns.unresolved) observed.add("returned-incomplete");
  for (const { node, nested } of syntax) {
    const kind = callKind(node, imports);
    if (uncheckedRequest(node, kind, nested, imports, returns)) observed.add("unknown");
    if (kind === "read" && !nested) {
      observeRead({ observed, node, contract, bindings, returns });
    }
  }
  return observed;
}

function uncheckedRequest(node, kind, nested, imports, { mapped }) {
  return kind === "unknown" || shadowedReader(node, imports) || nested && mapped.size && kind === "read";
}

function observeRead({ observed, node, contract, bindings, returns }) {
  observed.add("read");
  const compatible = recordReadOptions(observed, node, contract, bindings);
  if (compatible && returns.values.has(node)) {
    checkSubmittedFilters(observed, resolveAlias(node.arguments[1], bindings), bindings, contract.query);
  }
  if (returns.values.has(node)) observed.add(compatible ? "returned-compatible" : "returned-incomplete");
  else if (returns.mapped.size) observed.add("returned-incomplete");
}

function argumentPattern(node) {
  return node?.type === "AssignmentPattern" ? node.left : node;
}

function signalName(node) {
  const parameter = argumentPattern(node);
  if (parameter?.type !== "Identifier") return null;
  const typeName = parameter.typeAnnotation?.typeAnnotation?.typeName?.name;
  return /(?:^|abort)signal$/i.test(parameter.name) || typeName === "AbortSignal" ? parameter.name : null;
}

function paginationContract(node) {
  const parameter = argumentPattern(node);
  if (parameter?.type === "Identifier" && !signalName(parameter)) return { parameter: parameter.name };
  if (parameter?.type !== "ObjectPattern") return null;
  const nameFor = key => argumentPattern(parameter.properties.find(property => staticPropertyName(property) === key)?.value)?.name;
  const page = nameFor("page");
  const pageSize = nameFor("pageSize");
  return page && pageSize ? { page, pageSize } : null;
}

function checkRequestEvidence(observed, exported) {
  if (observed.has("unknown")) return `${exported} 存在非 GET 或无法确认只读的请求，不能在列表挂载时自动调用`;
  if (!observed.has("read")) return `${exported} 未发现 RobotAdmin request-core 的 getData 调用，请绑定可核实的 GET 列表函数`;
  if (!observed.has("signal")) return `${exported} 未将 AbortSignal 传给 getData 的请求选项，无法核实分页请求可取消`;
  if (!observed.has("pagination")) return `${exported} 未将分页参数传给 getData 的 params，无法核实服务端分页`;
  if (!observed.has("compatible")) return `${exported} 必须在同一个 getData 调用中传递分页参数和 AbortSignal`;
  if (!observed.has("returned-compatible") || observed.has("returned-incomplete")) {
    return `${exported} 未确认返回给列表的 GET 响应都使用本次分页参数与 AbortSignal，请核对实际 return`;
  }
  return null;
}

function checkListFunction(node, body, exported, scenario) {
  const [params, cancellation] = node.params;
  const contract = { pagination: paginationContract(params), signal: signalName(cancellation), responsePaths: scenario.robotApi,
    query: scenario.pattern === "list-detail" ? scenario.query : null };
  if (!contract.pagination || !contract.signal) return `${exported} 须接收分页参数和第二个 AbortSignal 参数`;
  const imports = requestCoreImports(body);
  if (node.params.some(parameter => [...imports.keys()].some(name => hasIdentifier(parameter, name)))) {
    return `${exported} 的参数遮蔽了 request-core 导入，无法核实实际接口调用`;
  }
  const observed = observedRequests(node, body, imports, contract);
  const filter = [...observed].find(key => key.startsWith("filter:"));
  return checkRequestEvidence(observed, exported) || (filter ? `${exported} 的 GET params 遗漏或写死了筛选字段 ${filter.slice(7)}，请核对已提交的查询条件` : null);
}

function checkRequestComposable(node) {
  const syntax = functionSyntax(node.body);
  const bindings = staticBindings(syntax);
  const returns = functionReturns(node.body, syntax);
  const valid = value => {
    const fields = resolveAlias(value, bindings);
    const run = resolveAlias(requestOption(fields, "run"), bindings);
    return requestOption(fields, "loading") && FUNCTION_TYPES.has(run?.type);
  };
  return returns.length && returns.every(valid) ? null : "useLatestRequest 未返回列表所需的 loading 与可调用的 run";
}

function inspectExport(source, filename, exported, options = {}) {
  let parser;
  try { parser = require("@babel/parser"); } catch { return "缺少 @babel/parser，无法核实项目已有的 API 或组合函数"; }
  let body;
  try { ({ body } = parseProgram(parser, source, path.extname(filename).slice(1))); }
  catch { return `无法解析项目模块 ${filename}，请确认源码和导出`; }
  const target = localExport(body, exported);
  if (!FUNCTION_TYPES.has(target?.type)) return `未能在 ${filename} 核实实际定义并导出的函数 ${exported}`;
  if (!options.scenario) return checkRequestComposable(target);
  const requestError = checkListFunction(target, body, exported, options.scenario);
  return requestError || inspectListContract(parser, body, target, filename, options.scenario, options.readSource);
}

// 窄构建可能只生成 C_ 组件。只读取项目明确启用的 Naive UI 类型，不加载项目脚本。
function hasNaiveDependency(pkg) {
  return Boolean(pkg?.dependencies?.["naive-ui"] || pkg?.devDependencies?.["naive-ui"]);
}

function naiveGlobalComponents(parser, { projectRoot, readSource }) {
  if (!projectRoot || !readSource) return null;
  const entry = readSource("src/types/naive-ui.d.ts");
  if (!entry) return null;
  const { readFileSync, statSync } = require("node:fs");
  const { createRequire } = require("node:module");
  try {
    const enabled = parseProgram(parser, entry, "ts").body.some(node => node.type === "ImportDeclaration"
      && node.source.value === "naive-ui/volar" && node.specifiers.length === 0);
    if (!enabled) return null;
    const pkg = JSON.parse(readSource("package.json"));
    if (!hasNaiveDependency(pkg)) return null;
    const file = createRequire(path.join(projectRoot, "package.json")).resolve("naive-ui/volar.d.ts");
    if (statSync(file).size > 256 * 1024) return null;
    return templateBindings(parseProgram(parser, readFileSync(file, "utf8"), "ts").body, "components");
  } catch { return null; }
}

function supplementNaiveBindings(declared, names, parser, options) {
  const needed = names.filter(name => name.startsWith("N") && !declared.has(name));
  if (!needed.length) return;
  const official = naiveGlobalComponents(parser, options);
  for (const name of needed) {
    if (official?.has(name)) declared.set(name, official.get(name));
  }
}

function inspectTemplateBindings(source, filename, scope, names, options = {}) {
  let parser;
  try { parser = require("@babel/parser"); } catch { return "缺少 @babel/parser，无法核实 RobotAdmin 的模板声明"; }
  let program;
  try { program = parseProgram(parser, source, "ts"); }
  catch { return `无法读取 ${filename} 的类型声明，请运行 bun run typecheck 重新生成`; }
  const declared = templateBindings(program.body, scope);
  if (scope === "components") supplementNaiveBindings(declared, names, parser, options);
  const missing = names.filter(name => !declared.has(name));
  if (missing.length) return `${filename} 缺少 ${missing.join("、")}，请核对 RobotAdmin 自动导入配置并运行 bun run typecheck`;
  const mismatch = names.find(name => !matchesTemplateBinding(name, declared.get(name)));
  if (!mismatch) return null;
  const actual = declared.get(mismatch);
  const reason = actual ? `绑定了 ${actual.source} 的 ${actual.imported}` : "的来源或导出无法确认";
  return `${filename} 中 ${mismatch} ${reason}。此模板需要 ${templateSources(mismatch)[0]} 的同名导出。请核实项目声明或按自有组件手动实现。`;
}

module.exports = { inspectExport, inspectTemplateBindings };
