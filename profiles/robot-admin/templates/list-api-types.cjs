"use strict";

const { posix: path } = require("node:path");
const { parseProgram } = require("../../../lib/adapters/vue-source.cjs");

const SCALARS = new Map([["TSStringKeyword", "string"], ["TSNumberKeyword", "number"], ["TSBooleanKeyword", "boolean"]]);
const DECLARATIONS = new Set(["TSInterfaceDeclaration", "TSTypeAliasDeclaration"]);
const MODULE_LIMIT = 20;
const EXPANSION_LIMIT = 32;
const TYPE_SEARCH_BUDGET = 2048;
const REFERENCES = new Map([["TSTypeReference", "typeName"], ["TSExpressionWithTypeArguments", "expression"], ["TSInterfaceHeritage", "expression"]]);

function recordImport(imports, node) {
  for (const item of node.specifiers) {
    if (item.type !== "ImportSpecifier") continue;
    imports.set(item.local.name, { source: node.source.value, name: item.imported.name || item.imported.value });
  }
}

function indexTypes(filename, body) {
  const scope = { filename, declarations: new Map(), imports: new Map(), parameters: new Map() };
  for (const statement of body) {
    const declaration = statement.declaration || statement;
    if (DECLARATIONS.has(declaration.type)) scope.declarations.set(declaration.id.name, { declaration, exported: statement.type === "ExportNamedDeclaration" });
    if (statement.type === "ImportDeclaration") recordImport(scope.imports, statement);
  }
  return scope;
}

function moduleCandidates(filename, imported) {
  if (!imported.startsWith("@/") && !imported.startsWith("./") && !imported.startsWith("../")) return [];
  const base = imported.startsWith("@/") ? path.normalize(`src/${imported.slice(2)}`) : path.join(path.dirname(filename), imported);
  if (!base.startsWith("src/")) return [];
  if (/\.[cm]?tsx?$/u.test(base)) return [base];
  return [`${base}.ts`, `${base}/index.ts`, `${base}.d.ts`];
}

function loadTypes(state, filename) {
  if (state.modules.has(filename)) return state.modules.get(filename);
  if (state.modules.size >= MODULE_LIMIT) return undefined;
  const source = state.readSource?.(filename);
  let scope;
  if (typeof source === "string") {
    scope = null;
    try { scope = indexTypes(filename, parseProgram(state.parser, source, "ts").body); } catch { /* Unsupported definitions stay unverified. */ }
  }
  state.modules.set(filename, scope);
  return scope;
}

function findDeclaration(scope, name, state) {
  const local = scope.declarations.get(name);
  if (local) return { scope, node: local.declaration };
  const imported = scope.imports.get(name);
  if (!imported) return null;
  for (const candidate of moduleCandidates(scope.filename, imported.source)) {
    const target = loadTypes(state, candidate);
    if (target === undefined) continue;
    if (!target) return null;
    const definition = target.declarations.get(imported.name);
    return definition?.exported ? { scope: target, node: definition.declaration } : null;
  }
  return null;
}

function withArguments(definition, args) {
  const names = definition.node.typeParameters?.params || [];
  const parameters = new Map(names.map(({ name, default: fallback }, index) => [name, args[index] || { node: fallback, scope: definition.scope }]));
  return { ...definition.scope, parameters };
}

function value(node, scope) {
  return { node, scope };
}

function scopeFields(node, scope) {
  const fields = new Map();
  for (const member of node) {
    if (member.type !== "TSPropertySignature" || member.computed) continue;
    fields.set(member.key.name || member.key.value, { ...value(member.typeAnnotation?.typeAnnotation, scope), optional: Boolean(member.optional) });
  }
  return fields;
}

function builtInReference(name, args) {
  if (args.length !== 1) return null;
  if (name === "Array" || name === "ReadonlyArray") return { kind: "array", element: args[0] };
  if (name === "Promise") return { kind: "promise", element: args[0] };
  if (name === "Partial" || name === "Readonly") return { kind: "wrapper", element: args[0], optional: name === "Partial" };
  return null;
}

function typeReference(name, args, scope, state, depth) {
  const parameter = scope.parameters.get(name);
  if (parameter) return shapeOf(parameter, state, depth + 1);
  const definition = findDeclaration(scope, name, state);
  if (!definition) return scope.imports.has(name) ? null : builtInReference(name, args);
  return shapeOf(value(definition.node, withArguments(definition, args)), state, depth + 1);
}

const typeShapes = {
  TSInterfaceDeclaration: (node, scope) => ({ kind: "object", fields: scopeFields(node.body.body, scope), bases: node.extends?.map(base => value(base, scope)) || [] }),
  TSTypeLiteral: (node, scope) => ({ kind: "object", fields: scopeFields(node.members, scope), bases: [] }),
  TSTypeAliasDeclaration: (node, scope, state, depth) => shapeOf(value(node.typeAnnotation, scope), state, depth + 1),
  TSArrayType: (node, scope) => ({ kind: "array", element: value(node.elementType, scope) }),
  TSUnionType: (node, scope) => ({ kind: "union", members: node.types.map(member => value(member, scope)) }),
  TSLiteralType: node => ({ kind: "literal", scalar: { StringLiteral: "string", NumericLiteral: "number" }[node.literal.type] }),
};

function shapeOf(type, state, depth = 0) {
  const { node, scope } = type || {};
  if (!node || depth >= EXPANSION_LIMIT || state.remaining-- <= 0) return null;
  const scalar = SCALARS.get(node.type);
  if (scalar) return { kind: "scalar", scalar };
  if (REFERENCES.has(node.type)) return referenceShape(node, scope, state, depth);
  return typeShapes[node.type]?.(node, scope, state, depth) || null;
}

function referenceShape(node, scope, state, depth) {
  const reference = node[REFERENCES.get(node.type)];
  if (reference?.type !== "Identifier") return null;
  const args = (node.typeParameters?.params || []).map(argument => value(argument, scope));
  return typeReference(reference.name, args, scope, state, depth);
}

function field(shape, key, state, depth = 0) {
  if (!shape || depth >= EXPANSION_LIMIT || state.remaining-- <= 0) return null;
  if (shape.kind === "wrapper") return wrappedField(shape, key, state, depth);
  if (shape.kind !== "object") return null;
  if (shape.fields.has(key)) return shape.fields.get(key);
  for (const base of shape.bases) {
    const inherited = field(shapeOf(base, state), key, state, depth + 1);
    if (inherited) return inherited;
  }
  return null;
}

function wrappedField(shape, key, state, depth) {
  const found = field(shapeOf(shape.element, state), key, state, depth + 1);
  return found && { ...found, optional: found.optional || shape.optional };
}

function atPath(shape, segments, state) {
  for (const segment of segments) {
    const next = field(shape, segment, state);
    if (!next || next.optional) return null;
    shape = shapeOf(next, state);
  }
  return shape;
}

function scalarMatches(shape, allowed, state, depth = 0) {
  if (!shape || depth >= EXPANSION_LIMIT) return false;
  if (shape.kind === "union") return shape.members.every(member => scalarMatches(shapeOf(member, state), allowed, state, depth + 1));
  return (shape.kind === "scalar" || shape.kind === "literal") && allowed.has(shape.scalar);
}

function acceptsScalar(shape, scalar, state, depth = 0) {
  if (!shape || depth >= EXPANSION_LIMIT) return false;
  if (shape.kind === "union") return shape.members.some(member => acceptsScalar(shapeOf(member, state), scalar, state, depth + 1));
  return shape.kind === "scalar" && shape.scalar === scalar;
}

function inspectRows(rows, doc, state) {
  if (rows?.kind !== "array") return `无法从返回类型核实 robotApi.rows（${doc.robotApi.rows.join(".")}）为必有的数组`;
  const row = shapeOf(rows.element, state);
  const key = field(row, doc.rowKey, state);
  if (!key || key.optional || !scalarMatches(shapeOf(key, state), new Set(["string", "number"]), state)) {
    return `无法从返回类型核实 rowKey（${doc.rowKey}）为必有的字符串或数字`;
  }
  const missing = doc.columns.find(column => !field(row, column.name, state));
  if (missing) return `返回的列表行类型未声明列字段 ${missing.name}`;
  return inspectDetailFields(row, doc, state);
}

function inspectDetailFields(row, doc, state) {
  for (const item of doc.detailFields || []) {
    const entry = field(row, item.name, state);
    if (!entry || !scalarMatches(shapeOf(entry, state), new Set(SCALARS.values()), state)) {
      return `无法从列表行类型核实详情字段 ${item.name} 为可展示的文本、数字或布尔值`;
    }
  }
  return null;
}

function requiredRequestFields(shape, state, depth = 0) {
  if (!shape || depth >= EXPANSION_LIMIT || state.remaining-- <= 0) return null;
  if (shape.kind === "wrapper") return shape.optional ? [] : requiredRequestFields(shapeOf(shape.element, state), state, depth + 1);
  if (shape.kind !== "object") return null;
  const fields = [...shape.fields].filter(([, field]) => !field.optional).map(([name]) => name);
  for (const base of shape.bases) {
    const inherited = requiredRequestFields(shapeOf(base, state), state, depth + 1);
    if (!inherited) return null;
    fields.push(...inherited.filter(name => !shape.fields.has(name)));
  }
  return fields;
}

function inspectRequest(request, doc, state) {
  const canReceive = (name, kind) => acceptsScalar(shapeOf(field(request, name, state), state), kind, state);
  const pagination = ["page", "pageSize"];
  const invalidPage = pagination.find(name => !canReceive(name, "number"));
  if (invalidPage) return `接口首个参数未声明可接收数字的分页字段 ${invalidPage}`;
  const query = (doc.query || []).map(({ name }) => name);
  const invalid = query.find(name => !canReceive(name, "string"));
  if (invalid) return `接口首个参数未声明可接收普通文本的查询字段 ${invalid}`;
  const required = requiredRequestFields(request, state);
  if (!required) return "无法核实接口首个参数的必填字段，请使用项目明确声明的列表入参";
  const supplied = new Set([...pagination, ...query]);
  const missing = required.find(name => !supplied.has(name));
  return missing ? `列表生成器没有提供接口必填字段 ${missing}` : null;
}

function inspectListContract(parser, body, node, filename, doc, readSource) {
  const scope = indexTypes(filename, body);
  const state = { parser, readSource, modules: new Map([[filename, scope]]), remaining: TYPE_SEARCH_BUDGET };
  const declared = shapeOf(value(node.returnType?.typeAnnotation, scope), state);
  if (declared?.kind !== "promise") return "缺少可核实的 Promise 列表返回类型，请使用项目现有接口契约";
  const response = shapeOf(declared.element, state);
  const responseError = inspectRows(atPath(response, doc.robotApi.rows, state), doc, state) || inspectCounters(response, doc, state);
  if (responseError) return responseError;
  const parameter = node.params[0]?.left || node.params[0];
  return inspectRequest(shapeOf(value(parameter?.typeAnnotation?.typeAnnotation, scope), state), doc, state);
}

function inspectCounters(response, doc, state) {
  for (const key of doc.robotApi.page ? ["total", "page", "pageSize"] : ["total"]) {
    const path = doc.robotApi[key];
    if (!scalarMatches(atPath(response, path, state), new Set(["number"]), state)) return `无法从返回类型核实 robotApi.${key}（${path.join(".")}）为必有的数字`;
  }

  return null;
}

module.exports = { inspectListContract };
