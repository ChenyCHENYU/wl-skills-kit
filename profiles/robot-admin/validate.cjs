"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { assertProjectOwnership } = require("../../lib/project/target-scope.cjs");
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
  pagination: "ROBOT-TABLE-REMOTE-PAGE",
};

function normalizeTag(tag) {
  return tag.replace(/[-_]/g, "").toLowerCase();
}

function isPackage(source, names) {
  return source === names || source.startsWith(`${names}/`);
}

function importedTable(binding) {
  if (isPackage(binding.source, MACH_PACKAGE)) {
    return binding.imported === "MachTable" ? "MachTable" : null;
  }
  if (isPackage(binding.source, ROBOT_COMPONENTS)) {
    return binding.imported === "C_Table" || binding.source === `${ROBOT_COMPONENTS}/C_Table` ? "C_Table" : null;
  }
  return null;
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

function componentBinding(entry, tag) {
  const direct = importBinding(entry, tag);
  if (direct || !tag.includes("-")) return direct;
  const pascal = tag.split("-").map(part => part[0]?.toUpperCase() + part.slice(1)).join("");
  return importBinding(entry, pascal) || importBinding(entry, pascal.replace(/^C(?=[A-Z])/u, "C_"));
}

function knownTable(tag, entry, context) {
  const binding = componentBinding(entry, tag);
  if (binding) return importedTable(binding);
  if (declarations(entry).some((declaration) => declaration.id.name === tag)) return null;
  const name = normalizeTag(tag);
  if (name === "ctable") return "C_Table";
  if (name === "machtable") {
    const registration = globalMachRegistration(entry, context);
    if (registration) {
      trackMachRegistration(registration, context);
      return "MachTable";
    }
  }
  return null;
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

function optionsSource(node, entry, context) {
  if (node.type !== "Identifier") return null;
  const declaration = declarations(entry).find((candidate) => candidate.id.name === node.name);
  if (declaration) return { node: declaration.init, entry };
  const binding = importBinding(entry, node.name);
  if (!binding) return null;
  const file = projectModule(context.root, entry.file, binding.source);
  if (!file) return null;
  const source = context.read(file);
  context.track(source);
  const imported = exportedConst(source, binding.imported);
  return imported ? { node: imported, entry: source } : null;
}

function vueComputedDeclaration(declaration) {
  if (declaration.type !== "VariableDeclaration") return false;
  const computed = declaration.declarations.find(item => item.id.name === "computed");
  const query = computed?.id.typeAnnotation?.typeAnnotation?.exprName;
  return query?.type === "TSImportType" && query.argument?.value === "vue" && query.qualifier?.name === "computed";
}

function declaresComputedFromVue(program) {
  return program.some(statement => statement.type === "TSModuleDeclaration" && statement.global
    && statement.body.body.some(vueComputedDeclaration));
}

function isAutoImportedComputed(entry, context) {
  const file = projectModule(context.root, entry.file, "@/types/auto-imports.d.ts");
  if (!file) return false;
  const source = context.read(file);
  if (!declaresComputedFromVue(staticProgramSources(source))) return false;
  context.track(source);
  return true;
}

function computedReturn(node, entry, context) {
  if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return null;
  const { name } = node.callee;
  const binding = importBinding(entry, name);
  const autoImported = name === "computed" && !hasLocalBinding(entry, name);
  const vueComputed = binding ? binding.source === "vue" && binding.imported === "computed"
    : autoImported && isAutoImportedComputed(entry, context);
  if (!vueComputed || !["ArrowFunctionExpression", "FunctionExpression"].includes(node.arguments[0]?.type)) return null;
  return trivialReturn(node.arguments[0]);
}

function hasLocalBinding(entry, name) {
  return staticProgramSources(entry).some(statement => {
    const declaration = statement.declaration || statement;
    if (declaration.type === "VariableDeclaration") return declaration.declarations.some(item => item.id.name === name);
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

function staticMember(node, entry, context, depth) {
  if (node.type !== "MemberExpression") return null;
  const { property } = node;
  const name = node.computed ? property.value : property.name;
  if (typeof name !== "string") return null;
  if (name === "value") {
    const computed = computedMember(node.object, entry, context);
    if (computed) return computed;
  }
  const object = objectFacts(node.object, entry, context, depth + 1);
  const found = object.properties.get(name);
  return found ? { node: found.node, entry: found.source } : null;
}

function resolveValue(property, context, depth = 0) {
  const node = unwrapExpression(property?.node);
  if (!node || depth >= 8) return node;
  const next = optionsSource(node, property.source, context) || staticMember(node, property.source, context, depth);
  return next ? resolveValue({ node: next.node, source: next.entry }, context, depth + 1) : node;
}

function tableOptionsCall(node, entry) {
  if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return false;
  const binding = importBinding(entry, node.callee.name);
  if (!binding) return false;
  return (binding.imported === "defineVueTableConfig" && isPackage(binding.source, MACH_PACKAGE))
    || (binding.imported === "defineTableConfig" && isPackage(binding.source, ROBOT_COMPONENTS));
}

function objectFacts(expression, entry, context, depth = 0) {
  const node = unwrapExpression(expression);
  if (!node || depth > 8) return { properties: new Map(), unknown: true };
  if (node.type === "ObjectExpression") return literalFacts(node, entry, context, depth);
  if (tableOptionsCall(node, entry)) return objectFacts(node.arguments[0], entry, context, depth + 1);
  const computed = computedReturn(node, entry, context);
  if (computed) return objectFacts(computed, entry, context, depth + 1);
  const source = optionsSource(node, entry, context) || staticMember(node, entry, context, depth);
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
  if (!prop.text?.trim()) return;
  const node = parseExpression(context, prop.text);
  if (!node || validListener(resolveValue({ node, source: facts.source }, context))) facts.events.add(normalizeTag(prop.key));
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

function managedPagination(config, context) {
  const binding = config.properties.get("pagination");
  const literal = resolveValue(binding, context);
  if (literal?.type === "BooleanLiteral") return { properties: new Map(), unknown: false, disabled: !literal.value };
  const props = optionsProperty(binding, context);
  return { ...props, disabled: explicitBoolean(props.properties.get("enabled"), false, context) };
}

function paginationMode(facts, context) {
  const { properties } = facts;
  const native = properties.get("pagination");
  if (explicitBoolean(native, false, context)) return { remote: false, unresolved: false };
  const config = optionsProperty(properties.get("config"), context);
  const managed = managedPagination(config, context);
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

function activeSelection(node) {
  const selection = unwrapExpression(node);
  if (selection?.type === "BooleanLiteral") return selection.value;
  if (selection?.type === "StringLiteral") return !["none", "false"].includes(selection.value);
  return selection?.type === "ObjectExpression";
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
  if (unknown || !activeSelection(resolveValue(properties.get("rowselection"), context))) return false;
  const key = resolveValue(properties.get("rowkey"), context);
  if (properties.has("rowkey") && !undefinedMachOption(key)) return false;
  const { state } = inheritedMachRowKey(facts, context);
  if (state === "missing" || state === "invalid") {
    const reason = state === "missing" ? "MachTable 已启用行选择，请为表格或实际启用的 MachTable 配置绑定稳定的业务 rowKey。"
      : "MachTable 实际启用的配置包含无效 rowKey，请使用稳定的业务主键。";
    context.issue(RULES.rowKey, reason, element.loc.start.line);
  }
  return state === "unknown";
}

function inspectTable(element, entry, context) {
  const table = knownTable(element.tag, entry, context);
  if (!table) return;
  const facts = tableFacts(element, entry, context);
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
  return table === "MachTable" ? "实际 MachTable 预设及其行标识需要运行时确认" : "分页模式或控制方需要运行时确认";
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
