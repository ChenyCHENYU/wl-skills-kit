"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { assertProjectOwnership } = require("../../lib/project/target-scope.cjs");
const { templateBindings, matchesTemplateBinding } = require("./template-bindings.cjs");
const { FIXTURE, inspectRoutes } = require("./route-validation.cjs");
const { inspectDeliveryPolicy, isDeliveryFile } = require("./delivery-policy.cjs");
const {
  declarations, importBinding, parseProgram, projectModule, propertyName,
  staticProgramSources, staticTemplateNodes, templateProps, unwrapExpression,
} = require("../../lib/adapters/vue-source.cjs");

const MACH_PACKAGE = "@agile-team/mach-table-vue";
const ROBOT_COMPONENTS = "@robot-admin/naive-ui-components";
const RULES = {
  pageName: "ROBOT-PAGE-NAME",
  pageRoot: "ROBOT-PAGE-TRANSITION-ROOT",
  rowKey: "ROBOT-TABLE-ROW-KEY",
  tableApi: "ROBOT-TABLE-API",
  pagination: "ROBOT-TABLE-REMOTE-PAGE",
};

function normalizeTag(tag) {
  return tag.replace(/[-_]/g, "").toLowerCase();
}

function isPackage(source, names) {
  return source === names || source.startsWith(`${names}/`);
}

function importedTable(binding) {
  if (binding.source === MACH_PACKAGE && binding.imported === "MachTable") return "MachTable";
  if (binding.source === `${MACH_PACKAGE}/async` && binding.imported === "AsyncMachTable") return "MachTable";
  return matchesTemplateBinding("C_Table", binding) ? "C_Table" : null;
}

function findInvocation(program, test) {
  const pending = [...program];
  while (pending.length) {
    const node = pending.pop();
    if (node.type === "CallExpression" && test(node)) return node;
    pending.push(...Object.values(node).flat().filter(entry => entry && typeof entry === "object" && typeof entry.type === "string"));
  }
  return null;
}

function globalMachRegistration(entry, context) {
  const entryFile = projectModule(context.root, entry.file, "@/main");
  if (!entryFile) return null;
  const main = context.read(entryFile);
  const direct = directCalls(staticProgramSources(main)).find(call => isMachPluginUse(call, main));
  if (direct) return { main, source: main, options: direct.arguments[1] };
  return machSetupRegistration(main, context);
}

function machSetupRegistration(main, context) {
  const setup = importBinding(main, "setupMachTable");
  if (!setup || !findInvocation(staticProgramSources(main), ({ callee }) => callee.name === "setupMachTable")) return null;
  const pluginFile = projectModule(context.root, main.file, setup.source);
  if (!pluginFile) return null;
  const plugin = context.read(pluginFile);
  const exported = staticProgramSources(plugin).find(statement => statement.type === "ExportNamedDeclaration"
    && statement.declaration?.type === "FunctionDeclaration" && statement.declaration.id?.name === setup.imported);
  const fn = exported?.declaration || unwrapExpression(exportedConst(plugin, setup.imported));
  const registered = useMachWithinFunction(plugin, fn);
  return registered ? { main, source: plugin, options: registered.arguments[1] } : null;
}

function directCalls(statements) {
  return statements.filter(node => node.type === "ExpressionStatement" && node.expression.type === "CallExpression")
    .map(node => node.expression);
}

function useMachWithinFunction(plugin, fn) {
  if (fn?.params?.[0]?.type !== "Identifier" || !fn.body) return null;
  const calls = fn.body.type === "CallExpression" ? [fn.body] : directCalls(fn.body.body || []);
  return calls.find(call => call.callee.object?.name === fn.params[0].name && isMachPluginUse(call, plugin));
}

function isMachPluginUse(call, entry) {
  const { callee, arguments: args } = call;
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.name !== "use") return false;
  if (args[0]?.type !== "Identifier") return false;
  const binding = importBinding(entry, call.arguments[0].name);
  return ["default", "AsyncMachTablePlugin", "MachTablePlugin"].includes(binding?.imported)
    && [MACH_PACKAGE, `${MACH_PACKAGE}/async`].includes(binding.source);
}

function trackMachRegistration(registration, context) {
  context.track(registration.main);
  context.track(registration.source);
}

function componentNames(tag) {
  if (!tag.includes("-")) return [tag];
  const pascal = tag.split("-").map(part => part[0]?.toUpperCase() + part.slice(1)).join("");
  return [tag, pascal, pascal.replace(/^C(?=[A-Z])/u, "C_")];
}

function componentBinding(entry, tag) {
  return componentNames(tag).map(name => importBinding(entry, name)).find(Boolean);
}

function registeredTable(tag, entry, context) {
  const file = projectModule(context.root, entry.file, "@/types/components.d.ts");
  if (!file) return undefined;
  const source = context.read(file);
  context.track(source);
  const components = templateBindings(staticProgramSources(source), "components");
  const name = componentNames(tag).find(candidate => components.has(candidate));
  if (!name) return undefined;
  const declared = components.get(name);
  return declared ? importedTable(declared) : null;
}

function knownTable(element, entry, context) {
  const { tag } = element;
  const binding = componentBinding(entry, tag);
  if (binding) return tableImport(binding, element, context);
  const name = normalizeTag(tag);
  if (name !== "ctable" && name !== "machtable") return null;
  if (componentNames(tag).some(local => hasLocalBinding(entry, local))) return null;
  const declared = registeredTable(tag, entry, context);
  if (declared !== undefined) return declared;
  if (name === "ctable") return "C_Table";
  const registration = globalMachRegistration(entry, context);
  if (!registration) return null;
  trackMachRegistration(registration, context);
  return "MachTable";
}

function tableImport(binding, element, context) {
  const sync = binding.source === MACH_PACKAGE;
  const asyncEntry = binding.source === `${MACH_PACKAGE}/async`;
  if ((sync || asyncEntry) && binding.imported === "default") {
    const component = sync ? "MachTable" : "AsyncMachTable";
    context.issue(RULES.tableApi, `${binding.source} 默认导出插件，模板组件请使用具名导出 ${component}。`, element.loc.start.line);
  }
  return importedTable(binding);
}

function componentOptions(entry) {
  return staticProgramSources(entry).flatMap(statement => {
    if (statement.type === "ExportDefaultDeclaration") {
      const node = statement.declaration;
      if (node.type === "ObjectExpression") return [node];
      if (node.callee?.name === "defineComponent") return [node.arguments[0]];
    }
    if (statement.type === "ExpressionStatement" && statement.expression.callee?.name === "defineOptions") {
      return [statement.expression.arguments[0]];
    }
    return [];
  });
}

function nameValue(node, entry, context, depth = 0) {
  const value = unwrapExpression(node);
  if (!value) return "missing";
  if (value.type === "StringLiteral") return value.value.trim() ? "named" : "missing";
  if (CONSTANT_TYPES.has(value.type)) return "missing";
  if (depth >= 8) return "unknown";
  const binding = optionsSource(value, entry, context);
  return binding ? nameValue(binding.node, binding.entry, context, depth + 1) : "unknown";
}

function checkComponentName(entry, context) {
  const privateComponent = context.deliveryTarget && /^src\/views\/.+\/components\/.+\.vue$/u.test(entry.relative);
  if (entry.external || path.basename(entry.file) !== "index.vue" && !privateComponent) return;
  const evidence = componentOptions(entry).map(option => {
    const facts = objectFacts(option, entry, context);
    const property = facts.properties.get("name");
    if (property) return nameValue(property.node, property.source, context);
    return facts.unknown && option ? "unknown" : "missing";
  });
  if (evidence.includes("named")) return;
  if (evidence.includes("unknown")) {
    context.summary.unresolvedComponentNames++;
    return;
  }
  context.issue(RULES.pageName, "组件应声明非空名称，例如 defineOptions({ name: 'OrderList' })，供 KeepAlive 与调试工具识别。", 1);
}

function parseExpression(context, text) {
  if (typeof text !== "string" || !text.trim()) return null;
  try { return parseProgram(context.parsers.babel, `(${text})`, "ts").body[0]?.expression; } catch { return null; }
}

function exportedConst(source, name) {
  for (const statement of staticProgramSources(source)) {
    if (statement.type === "ExportDefaultDeclaration" && name === "default") return defaultValue(statement.declaration, source);
    if (statement.type !== "ExportNamedDeclaration" || statement.source) continue;
    const value = namedExportValue(statement, source, name);
    if (value) return value;
  }
  return null;
}

function namedExportValue(statement, source, name) {
  const direct = statement.declaration;
  if (direct?.type === "VariableDeclaration" && direct.kind === "const") {
    return direct.declarations.find(item => item.id.name === name)?.init;
  }
  const alias = statement.specifiers.find(item => (item.exported?.name || item.exported?.value) === name && item.exportKind !== "type");
  return alias && declarations(source).find(item => item.id.name === alias.local.name)?.init;
}

function defaultValue(node, source) {
  return node.type === "Identifier" ? declarations(source).find(item => item.id.name === node.name)?.init : node;
}

function localValue(constants, name) {
  if (!name) return null;
  const declaration = constants.find((candidate) => candidate.id.name === name);
  if (declaration) return declaration.init;
  for (const { id, init } of constants) {
    if (id.type !== "ObjectPattern" || init?.type !== "CallExpression") continue;
    const field = id.properties.find(item => !item.computed && item.value?.name === name);
    if (field) return { type: "MemberExpression", object: init, property: field.key };
  }
  return null;
}

function importedSource(binding, entry, context) {
  const file = projectModule(context.root, entry.file, binding.source);
  if (!file) return null;
  const source = context.read(file);
  context.track(source);
  return source;
}

function optionsSource(node, entry, context) {
  if (node.type !== "Identifier") return null;
  const local = localValue(declarations(entry), node.name);
  if (local) return { node: local, entry };
  const binding = importBinding(entry, node.name);
  const source = binding && importedSource(binding, entry, context);
  if (!source) return null;
  const imported = exportedConst(source, binding.imported);
  return imported ? { node: imported, entry: source } : null;
}

function isVueCall(node, api, entry, context) {
  if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return false;
  const { name } = node.callee;
  const imported = importBinding(entry, name);
  if (imported) return matchesTemplateBinding(api, imported);
  if (name !== api || hasLocalBinding(entry, name)) return false;
  const file = projectModule(context.root, entry.file, "@/types/auto-imports.d.ts");
  if (!file) return false;
  const source = context.read(file);
  context.track(source);
  const binding = templateBindings(staticProgramSources(source), "global").get(api);
  return matchesTemplateBinding(api, binding);
}

function computedReturn(node, entry, context) {
  if (!isVueCall(node, "computed", entry, context)) return null;
  const getter = node.arguments[0];
  if (!["ArrowFunctionExpression", "FunctionExpression"].includes(getter?.type)) return null;
  return getter.async || getter.generator || getter.params.length ? null : trivialReturn(getter);
}

function declares(id, name) {
  if (id?.type === "ObjectPattern") return id.properties.some(item => declares(item.value || item.argument, name));
  if (id?.type === "ArrayPattern") return id.elements.some(item => declares(item, name));
  if (id?.type === "AssignmentPattern") return declares(id.left, name);
  return id?.name === name;
}

function hasLocalBinding(entry, name) {
  if (!name) return false;
  return staticProgramSources(entry).some(statement => {
    const declaration = statement.declaration || statement;
    if (declaration.type === "VariableDeclaration") return declaration.declarations.some(item => declares(item.id, name));
    return declaration.id?.name === name;
  });
}

function computedMember(node, entry, context) {
  if (node.type !== "Identifier") return null;
  const binding = optionsSource(node, entry, context);
  const source = unwrapExpression(binding?.node);
  const value = source ? computedReturn(source, binding.entry, context) : null;
  return value ? { node: value, entry: binding.entry } : null;
}

// Local controllers pass config through. Query controllers merge runtime bindings.
function localControllerConfig(node, entry) {
  if (node.type !== "MemberExpression" || node.computed || node.property.name !== "bindings") return null;
  const call = unwrapExpression(localValue(declarations(entry), node.object.name));
  if (call?.type !== "CallExpression" || call.callee.type !== "Identifier") return null;
  const binding = importBinding(entry, call.callee.name);
  if (binding?.source !== MACH_PACKAGE + "/workflows" || binding.imported !== "useMachTableController") return null;
  return staticControllerConfig(unwrapExpression(call.arguments[0]), entry);
}

function staticControllerConfig(options, entry) {
  if (options?.type !== "ObjectExpression") return null;
  if (options.properties.some(prop => !propertyName(prop) || propertyName(prop) === "query")) return null;
  const config = options.properties.findLast(prop => propertyName(prop) === "config");
  return config?.value ? { node: config.value, entry } : null;
}

function staticMember(node, entry, context, depth) {
  if (node.type !== "MemberExpression") return null;
  const { property } = node;
  const name = node.computed ? property.value : property.name;
  if (typeof name !== "string") return null;
  if (name === "value") {
    const computed = computedMember(node.object, entry, context) || localControllerConfig(node.object, entry);
    if (computed) return computed;
  }
  const object = objectFacts(node.object, entry, context, depth + 1);
  const found = object.properties.get(name);
  return found ? { node: found.node, entry: found.source } : null;
}

function resolveProperty(property, context, depth = 0) {
  const node = unwrapExpression(property?.node);
  if (!node || depth >= 8) return property;
  const next = optionsSource(node, property.source, context) || staticMember(node, property.source, context, depth);
  return next ? resolveProperty({ node: next.node, source: next.entry }, context, depth + 1) : { node, source: property.source };
}

function resolveValue(property, context) {
  return resolveProperty(property, context)?.node;
}

function tableOptionsCall(node, entry) {
  if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return false;
  const binding = importBinding(entry, node.callee.name);
  if (!binding) return false;
  return (binding.imported === "defineVueTableConfig" && isPackage(binding.source, MACH_PACKAGE))
    || (binding.imported === "defineTableConfig" && isPackage(binding.source, ROBOT_COMPONENTS));
}

// Follow one project-owned composable with an unconditional return. Never run project code.
function composableResult(node, entry, context) {
  if (entry.localScope || node.type !== "CallExpression" || node.arguments.length) return null;
  if (!node.callee.name) return null;
  const binding = importBinding(entry, node.callee.name);
  if (!binding || !/^use[A-Z]/u.test(binding.imported)) return null;
  const source = importedSource(binding, entry, context);
  if (!source) return null;
  const statements = staticProgramSources(source);
  const exported = statements.find(item => item.type === "ExportNamedDeclaration"
    && item.declaration?.type === "FunctionDeclaration" && item.declaration.id.name === binding.imported);
  const body = composableBody(exported);
  if (!body) return null;
  const scope = { ...source, localScope: true, programs: [{ body }] };
  if (statements.some(item => shadowsModule(scope, item))) return null;
  scope.programs.push(...source.programs);
  return { node: body.at(-1).argument, entry: scope };
}

function shadowsModule(scope, statement) {
  if (statement.type === "ImportDeclaration") return statement.specifiers.some(spec => hasLocalBinding(scope, spec.local.name));
  const declaration = statement.declaration || statement;
  if (declaration.type === "VariableDeclaration") return declaration.declarations.some(item => hasLocalBinding(scope, item.id.name));
  return !!declaration.id?.name && hasLocalBinding(scope, declaration.id.name);
}

function composableBody(statement) {
  const fn = statement?.declaration;
  if (!fn || fn.async || fn.generator || fn.params.length) return null;
  const { body } = fn.body;
  if (body.at(-1)?.type !== "ReturnStatement") return null;
  const allowed = ["VariableDeclaration", "FunctionDeclaration", "TSTypeAliasDeclaration", "TSInterfaceDeclaration"];
  const simple = body.slice(0, -1).every(item => allowed.includes(item.type)
    || item.type === "ExpressionStatement" && item.expression.type === "CallExpression" && item.expression.callee.type === "Identifier");
  return simple ? body : null;
}

function objectSource(node, entry, context) {
  if (tableOptionsCall(node, entry) || isVueCall(node, "proxyRefs", entry, context)) return { node: node.arguments[0], entry };
  const computed = computedReturn(node, entry, context);
  return computed ? { node: computed, entry } : composableResult(node, entry, context);
}

function objectFacts(expression, entry, context, depth = 0) {
  const node = unwrapExpression(expression);
  if (!node || depth > 8) return { properties: new Map(), unknown: true };
  if (node.type === "ObjectExpression") return literalFacts(node, entry, context, depth);
  const source = optionsSource(node, entry, context) || staticMember(node, entry, context, depth) || objectSource(node, entry, context);
  return source ? objectFacts(source.node, source.entry, context, depth + 1) : { properties: new Map(), unknown: true };
}

function literalFacts(node, entry, context, depth) {
  let unknown = false;
  const properties = new Map();
  for (const property of node.properties) {
    if (property.type === "SpreadElement") {
      const spread = objectFacts(property.argument, entry, context, depth + 1);
      if (spread.unknown) {
        properties.clear();
        unknown = true;
      }
      for (const [key, value] of spread.properties) properties.set(key, value);
      continue;
    }
    const { key } = property;
    const name = property.computed && key?.type === "StringLiteral" ? key.value : propertyName(property);
    if (name) properties.set(name, { node: property.value || property, source: entry });
    else {
      properties.clear();
      unknown = true;
    }
  }
  return { properties, unknown };
}

function tableFacts(element, entry, context) {
  const facts = { properties: new Map(), events: new Set(), unknown: false, source: entry };
  for (const prop of templateProps(element)) {
    if (prop.isAttribute) {
      facts.properties.set(normalizeTag(prop.key), { node: { type: "StringLiteral", value: prop.text ?? "" }, source: entry });
    } else if (prop.name === "on") {
      collectTableEvent(prop, context, facts);
    } else if (prop.name === "bind") {
      applyBoundProp(prop, entry, context, facts);
    }
  }
  return facts;
}

function collectTableEvent(prop, context, facts) {
  if (!prop.key) {
    facts.unknown = true;
    return;
  }
  const event = normalizeTag(prop.key);
  if (!["paginationchange", "update:page", "update:pagesize"].includes(event) || !prop.text?.trim()) return;
  const node = parseExpression(context, prop.text);
  const listener = resolveValue({ node, source: facts.source }, context);
  if (node && !validListener(listener)) return;
  facts.events.add(event);
  if (event === "paginationchange" && ["FunctionExpression", "ArrowFunctionExpression"].includes(listener?.type)) {
    facts.hasPageHandler = true;
  }
}

function applyBoundProp(prop, entry, context, facts) {
  const expression = parseExpression(context, prop.text);
  if (prop.key) {
    facts.properties.set(normalizeTag(prop.key), { node: expression, source: entry });
    return;
  }
  const binding = objectFacts(expression, entry, context);
  if (binding.unknown) {
    facts.properties.clear();
    facts.unknown = true;
  }
  for (const [key, value] of binding.properties) facts.properties.set(normalizeTag(key), value);
}

const CONSTANT_TYPES = new Set(["StringLiteral", "NumericLiteral", "BooleanLiteral", "NullLiteral", "BigIntLiteral", "RegExpLiteral"]);

function emptyValue(value) {
  const node = unwrapExpression(value);
  return !node || node.type === "NullLiteral" || node.type === "UnaryExpression" && node.operator === "void"
    || node.type === "Identifier" && ["undefined", "NaN", "Infinity"].includes(node.name);
}

function trivialReturn(fn) {
  if (fn.body.type !== "BlockStatement") return unwrapExpression(fn.body);
  const statements = fn.body.body;
  if (statements.length === 0) return null;
  if (statements.length === 1 && statements[0].type === "ReturnStatement") return unwrapExpression(statements[0].argument);
  return undefined;
}

function returnedConstant(node) {
  if (!["ArrowFunctionExpression", "FunctionExpression", "ObjectMethod"].includes(node.type)) return false;
  const result = trivialReturn(node);
  return result !== undefined && (emptyValue(result) || CONSTANT_TYPES.has(result.type));
}

function invalidRowKey(expression) {
  const key = unwrapExpression(expression);
  if (!key) return false;
  if (key.type === "StringLiteral") return !key.value.trim();
  return emptyValue(key) || CONSTANT_TYPES.has(key.type) || returnedConstant(key);
}

function validListener(expression) {
  const node = unwrapExpression(expression);
  if (emptyValue(node) || CONSTANT_TYPES.has(node.type) || returnedConstant(node)) return false;
  if (node.type === "ArrayExpression") return node.elements.some(validListener);
  return true;
}

function explicitBoolean(property, expected, context) {
  const node = resolveValue(property, context);
  return node?.type === "BooleanLiteral" && node.value === expected;
}

function remoteMode(property, context) {
  if (!property) return "inactive";
  const node = resolveValue(property, context);
  if (node?.type === "BooleanLiteral") return node.value ? "active" : "inactive";
  if (node?.type === "StringLiteral" && node.value === "") return "active";
  return "unknown";
}

function optionsProperty(property, context) {
  return property ? objectFacts(property.node, property.source, context) : { properties: new Map(), unknown: false };
}

function managedController(facts, context) {
  const { properties, events } = facts;
  if (events.has("paginationchange") || validListener(resolveValue(properties.get("onpaginationchange"), context))) return "present";
  const crud = properties.get("crud");
  if (!validListener(resolveValue(crud, context))) return "missing";
  const controller = optionsProperty(crud, context);
  if (validListener(resolveValue(controller.properties.get("handlePaginationChange"), context))) return "present";
  return controller.unknown ? "unknown" : "missing";
}

function nativeController(facts, pagination, context) {
  const pageListeners = ["onUpdatePage", "onUpdate:page", "onChange"];
  const sizeListeners = ["onUpdatePageSize", "onUpdate:pageSize", "onPageSizeChange"];
  const nativeEmits = (kind) => facts.events.has(`update:${kind.toLowerCase()}`);
  const hasBinding = (names, kind) => nativeEmits(kind) || names.some(name =>
    validListener(resolveValue(pagination.properties.get(name), context)) || validListener(resolveValue(facts.properties.get(normalizeTag(name)), context)));
  const hasPage = hasBinding(pageListeners, "page");
  const hasSize = !explicitBoolean(pagination.properties.get("showSizePicker"), true, context) || hasBinding(sizeListeners, "pageSize");
  if (hasPage && hasSize) return "present";
  return pagination.unknown ? "unknown" : "missing";
}

function localBranches({ node, source }, context) {
  return [node.consequent, node.alternate].every(branch => {
    if (branch.type === "BooleanLiteral") return true;
    if (branch.type !== "ObjectExpression") return false;
    const options = objectFacts(branch, source, context);
    return !options.unknown && remoteMode(options.properties.get("remote"), context) === "inactive";
  });
}

function managedPagination(config, context, hasPageHandler) {
  const binding = resolveProperty(config.properties.get("pagination"), context);
  const literal = binding?.node;
  if (literal?.type === "BooleanLiteral") return { properties: new Map(), unknown: false, disabled: !literal.value };
  if (literal?.type === "ConditionalExpression" && localBranches(binding, context)) return { properties: new Map(), unknown: false };
  // Reactive flags can change after setup. A proven managed handler covers either mode.
  const wired = hasPageHandler && literal && isVueCall(literal, "reactive", binding.source, context);
  const props = wired ? objectFacts(literal.arguments[0], binding.source, context) : optionsProperty(binding, context);
  return { ...props, disabled: explicitBoolean(props.properties.get("enabled"), false, context) };
}

function paginationMode(facts, context) {
  const { properties } = facts;
  const native = properties.get("pagination");
  if (explicitBoolean(native, false, context)) return { remote: false, unresolved: false };
  const config = optionsProperty(properties.get("config"), context);
  const managed = managedPagination(config, context, !native && facts.hasPageHandler);
  if (!native && managed.disabled) return { remote: false, unresolved: false };
  const nativeRemote = native && properties.get("remote");
  const remote = remoteMode(nativeRemote || managed.properties.get("remote"), context);
  return { native, remote: remote === "active", unresolved: remote === "unknown" || (!nativeRemote && (config.unknown || managed.unknown)) };
}

function checkRemotePage(facts, element, context) {
  const { native, remote, unresolved } = paginationMode(facts, context);
  if (!remote) return unresolved;
  const controller = native ? nativeController(facts, optionsProperty(native, context), context) : managedController(facts, context);
  if (controller === "missing" && !facts.unknown) {
    const action = native ? "请绑定原生分页的页码更新回调，开启每页条数选择时也要绑定条数更新回调。"
      : "请绑定有效的 pagination-change 或提供 handlePaginationChange 的受控 CRUD。";
    context.issue(RULES.pagination, `C_Table 已开启远程分页，${action}`, element.loc.start.line);
  }
  return controller === "unknown" || unresolved;
}

function machSelection(facts, context, report) {
  const selection = facts.properties.get("rowselection");
  if (!selection) return "inactive";
  const value = resolveValue(selection, context);
  const type = value?.type;
  if (type === "StringLiteral") {
    if (value.value === "none") return "inactive";
    if (["single", "multiple"].includes(value.value)) return "active";
  } else if (!CONSTANT_TYPES.has(type) && !["ArrayExpression", "ObjectExpression"].includes(type)) {
    return undefinedMachOption(value) ? "inactive" : "unknown";
  }
  report("MachTable 的 rowSelection 仅接受 none、single 或 multiple。请按实际选择模式传入字符串。");
  return "inactive";
}

function checkMachPagination(facts, context, report) {
  const { properties, events } = facts;
  if (events.has("paginationchange") || properties.has("onpaginationchange")) {
    report("MachTable 分页事件为 @pagination-changed，回调接收一个事件对象。请读取 event.page 和 event.pageSize，避免在 source 为 options 时重复请求。");
  }
  if (properties.has("config")) {
    report("MachTable 通过独立属性或 v-bind 接收配置，请核对 :config 中的属性并按实际 API 绑定。");
  }
  const pagination = optionsProperty(properties.get("pagination"), context);
  const mode = resolveValue(pagination.properties.get("mode"), context);
  if (properties.has("remote") || pagination.properties.has("remote")
    || mode?.type === "StringLiteral" && !["client", "server"].includes(mode.value)) {
    report("MachTable 的 pagination.mode 为 client 或 server。远程分页请核对 page、pageSize 和 total，remote 不能启用服务端分页。");
  }
}

function inheritedMachRowKey(facts, context) {
  const registration = globalMachRegistration(facts.source, context);
  if (!registration) return { state: facts.properties.has("preset") ? "unknown" : "missing" };
  trackMachRegistration(registration, context);
  if (mayOverrideAppRowKey(registration, facts.source, context)) return { state: "unknown" };
  const app = optionsProperty(registration.options && { node: registration.options, source: registration.source }, context);
  return effectiveMachRowKey(facts, app, context);
}

function effectiveMachRowKey(facts, app, context) {
  const defaults = optionsProperty(app.properties.get("defaults"), context);
  const presets = optionsProperty(app.properties.get("presets"), context);
  const selected = presetNames(facts, app, context);
  if (!selected) return { state: "unknown" };
  let result = machKeyInLayer(defaults, context);
  if (app.unknown && !app.properties.has("defaults")) result = { state: "unknown" };
  for (const name of selected) {
    const definition = presets.properties.get(name);
    const layer = definition ? machKeyInLayer(optionsProperty(definition, context), context)
      : unknownMachPreset(name, presets, app);
    if (layer.state !== "missing") result = layer;
  }
  return result;
}

function unknownMachPreset(name, presets, app) {
  const builtin = name === "list" || name === "detail";
  return { state: builtin && !presets.unknown && (!app.unknown || app.properties.has("presets")) ? "missing" : "unknown" };
}

function presetNames(facts, app, context) {
  const selection = facts.properties.get("preset");
  const explicit = resolveValue(selection, context);
  if (selection && !undefinedMachOption(explicit)) return literalPresetNames(explicit);
  const fallback = app.properties.get("defaultPreset");
  const value = resolveValue(fallback, context);
  if (fallback && !undefinedMachOption(value) && value?.type !== "NullLiteral") return literalPresetNames(value);
  return app.unknown && !fallback ? null : ["list"];
}

function literalPresetNames(node) {
  if (node?.type === "BooleanLiteral" && !node.value) return [];
  if (node?.type === "StringLiteral") return node.value.trim() ? [node.value] : [];
  if (node?.type !== "ArrayExpression" || !node.elements.every(item => unwrapExpression(item)?.type === "StringLiteral")) return null;
  return node.elements.map(item => unwrapExpression(item).value).filter(name => name.trim());
}

function undefinedMachOption(node) {
  return node?.type === "Identifier" && node.name === "undefined" || node?.type === "UnaryExpression" && node.operator === "void";
}

function machKeyInLayer(layer, context) {
  if (!layer.properties.has("rowKey")) return { state: layer.unknown ? "unknown" : "missing" };
  const key = resolveValue(layer.properties.get("rowKey"), context);
  if (undefinedMachOption(key)) return { state: "missing" };
  if (invalidRowKey(key)) return { state: "invalid" };
  const sourceKnown = ["StringLiteral", "ArrowFunctionExpression", "FunctionExpression", "ObjectMethod"].includes(key?.type);
  return { state: sourceKnown ? "valid" : "unknown" };
}

function mayOverrideAppRowKey({ main }, page, context) {
  if (mayProvideRowKey(page, context)) return true;
  const appBinding = importBinding(main, "App");
  if (appBinding?.source !== "./App.vue") return false;
  const appPath = path.join(context.root, "src/App.vue");
  if (!fs.existsSync(appPath)) return true;
  const app = context.read(assertProjectOwnership(context.root, appPath));
  context.track(app);
  return mayProvideRowKey(app, context);
}

function mayProvideRowKey(entry, context) {
  if (entry.external || entry.errors.length) return true;
  return !!findInvocation(staticProgramSources(entry), call => isMachProvider(call, entry) && providerMaySupplyRowKey(call, entry, context));
}

function providerMaySupplyRowKey(call, entry, context) {
  const source = unwrapExpression(call.arguments[0]);
  const config = ["ArrowFunctionExpression", "FunctionExpression"].includes(source?.type) ? trivialReturn(source) : source;
  const options = objectFacts(config, entry, context);
  const defaults = optionsProperty(options.properties.get("defaults"), context);
  return options.unknown || defaults.unknown || defaults.properties.has("rowKey")
    || ["presets", "defaultPreset"].some(key => options.properties.has(key));
}

function isMachProvider(call, entry) {
  if (call.callee.type !== "Identifier") return false;
  const binding = importBinding(entry, call.callee.name);
  return binding?.source === MACH_PACKAGE && binding.imported === "provideMachTableConfig";
}

function checkMachRowKey(facts, element, context) {
  const { properties, unknown } = facts;
  const report = reason => context.issue(RULES.tableApi, reason, element.loc.start.line);
  checkMachPagination(facts, context, report);
  const selection = machSelection(facts, context, report);
  if (unknown || selection === "inactive") return false;
  const key = resolveValue(properties.get("rowkey"), context);
  if (properties.has("rowkey") && !undefinedMachOption(key)) return false;
  const { state } = inheritedMachRowKey(facts, context);
  if (selection === "unknown") return state !== "valid";
  if (state === "missing" || state === "invalid") {
    const reason = state === "missing" ? "MachTable 已启用行选择，请为表格或实际启用的 MachTable 配置绑定稳定的业务 rowKey。"
      : "MachTable 实际启用的配置包含无效 rowKey，请使用稳定的业务主键。";
    context.issue(RULES.rowKey, reason, element.loc.start.line);
  }
  return state === "unknown";
}

function checkTableFields(table, facts, report) {
  if (facts.unknown) return;
  if (table === "C_Table" && facts.properties.has("actions")) {
    report("C_Table 的行操作使用 config.actions。顶层 :actions 不会创建操作列，请合并到原有 :config 并实测点击。");
  }
  const pairs = table === "MachTable" ? [["data", "rowData"], ["columns", "columnDefs"]] : [["rowData", "data"], ["columnDefs", "columns"]];
  for (const [wrong, expected] of pairs) {
    if (facts.properties.has(normalizeTag(wrong)) && !facts.properties.has(normalizeTag(expected))) {
      report(`${table} 请用 ${expected} 绑定${expected === "data" || expected === "rowData" ? "行数据" : "列定义"}，并核对 ${wrong} 的数据结构。`);
    }
  }
}

function inspectTable(element, entry, context) {
  const table = knownTable(element, entry, context);
  if (!table) return;
  const facts = tableFacts(element, entry, context);
  checkTableFields(table, facts, message => context.issue(RULES.tableApi, message, element.loc.start.line));
  context.summary.tables[table] = (context.summary.tables[table] || 0) + 1;
  const rowKey = resolveValue(facts.properties.get("rowkey"), context);
  if (invalidRowKey(rowKey) && (table !== "MachTable" || !undefinedMachOption(rowKey))) {
    context.issue(RULES.rowKey, `${table} 的行标识必须使用稳定的业务主键，不能使用空值或所有行共用的常量。`, element.loc.start.line);
  }
  const unresolved = table === "C_Table" ? checkRemotePage(facts, element, context) : checkMachRowKey(facts, element, context);
  if (facts.unknown || unresolved) {
    context.summary.unresolvedTableBindings++;
    context.summary.unresolvedTables.push({ file: entry.relative, line: element.loc.start.line, table,
      reason: tableCoverageReason(table, facts.unknown) });
  }
}

function tableCoverageReason(table, dynamicBinding) {
  if (dynamicBinding) return "有运行时 v-bind 或事件绑定，可能改写表格配置";
  return table === "MachTable" ? "实际 MachTable 选择模式、预设及其行标识需要运行时确认" : "分页模式或控制方需要运行时确认";
}

function isDensityProvider(root, entry) {
  const binding = componentBinding(entry, root.tag);
  if (binding) return isPackage(binding.source, ROBOT_COMPONENTS)
    && (binding.imported === "C_Density" || binding.source === `${ROBOT_COMPONENTS}/C_Density`);
  return normalizeTag(root.tag) === "cdensity" && !declarations(entry).some(node => node.id.name === root.tag);
}

function checkTransitionRoot(entry, context) {
  if (!/^src\/views\//u.test(entry.relative) || entry.relative.split("/").includes("components") || entry.external) return;
  const roots = entry.templateAst?.children.filter(node => node.type === 1) || [];
  for (const root of roots.filter(node => isDensityProvider(node, entry))) {
    context.issue(RULES.pageRoot, "路由页根节点不能直接使用不生成 DOM 的 C_Density。请把它放到页面根容器内，并通过标签页往返切换验证。", root.loc.start.line);
  }
}

function inspect(entry, context) {
  const { profileImportFindings } = require("../../lib/project/profile-boundary.cjs");
  const programs = entry.programs.map((program, index) => ({ program, offset: (entry.scriptStartLines?.[index] || 1) - 1 }));
  for (const { rule, text, line } of profileImportFindings("robot-admin", programs)) context.issue(rule, text, line);
  checkComponentName(entry, context);
  checkTransitionRoot(entry, context);
  for (const element of staticTemplateNodes(entry.templateAst)) inspectTable(element, entry, context);
}

function supplementalCoverage(staged) {
  const routes = [...(staged || [])].filter(file => file.startsWith("src/router/")
    || file === "src/utils/d_routeComponent.ts" || file === "src/assets/data/dynamicRouter.json");
  if (!routes.length) return [];
  return [`检测到路由或缓存入口变更（${routes.join("、")}）。静态页面检查未验证登录菜单、路由注册和标签页切换；请运行项目路由测试及标签往返用例。`];
}

function acceptsValidationFile(relative) {
  return relative === FIXTURE || isDeliveryFile(relative);
}

module.exports = { inspect, inspectRoutes, inspectDeliveryPolicy, acceptsValidationFile, supplementalCoverage, RULES };
