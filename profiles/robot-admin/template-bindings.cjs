"use strict";

const path = require("node:path");
const COMPONENTS = "@robot-admin/naive-ui-components";

function moduleId(file, specifier) {
  if (specifier.startsWith("@/")) return path.posix.join("src", specifier.slice(2)).replace(/\.[cm]?[jt]sx?$/u, "");
  if (specifier.startsWith(".")) return path.posix.join(path.posix.dirname(file), specifier).replace(/\.[cm]?[jt]sx?$/u, "");
  return specifier;
}

// The two declaration generators use typeof import("...").name and typeof import("...")["name"].
function importReference(query) {
  while (query?.type === "TSParenthesizedType") query = query.typeAnnotation;
  if (query?.type !== "TSTypeQuery" || query.exprName.type !== "TSImportType") return null;
  return query.exprName;
}

function bindingOf(annotation, file) {
  const indexed = annotation?.type === "TSIndexedAccessType";
  const ref = importReference(indexed ? annotation.objectType : annotation);
  if (!ref || indexed && ref.qualifier) return null;
  const imported = indexed ? annotation.indexType.literal?.value : ref.qualifier?.name;
  return imported ? { source: moduleId(file, ref.argument.value), imported } : null;
}

function members(statement, globals) {
  const node = statement.declaration || statement;
  if (globals) return node.type === "VariableDeclaration" ? node.declarations.map(item => item.id) : [];
  if (node.type !== "TSInterfaceDeclaration" || node.id.name !== "GlobalComponents") return [];
  return node.body.body.filter(item => item.type === "TSPropertySignature" && !item.computed);
}

function declarations(statements, globals) {
  return statements.filter(node => node.type === "TSModuleDeclaration" && (globals ? node.global : node.id.value === "vue"))
    .flatMap(node => node.body?.body || [])
    .flatMap(statement => members(statement, globals));
}

function templateBindings(statements, scope) {
  const globals = scope === "global";
  const file = globals ? "src/types/auto-imports.d.ts" : "src/types/components.d.ts";
  const found = new Map();
  for (const item of declarations(statements, globals)) {
    const name = globals ? item.name : item.key.name || item.key.value;
    const binding = bindingOf(item.typeAnnotation?.typeAnnotation, file);
    if (!found.has(name)) found.set(name, binding);
    else if (conflictingBindings(found.get(name), binding)) found.set(name, null);
  }
  return found;
}

function conflictingBindings(first, second) {
  return first?.source !== second?.source || first?.imported !== second?.imported;
}

function templateSources(name) {
  if (name === "useLatestRequest") return ["src/composables/useLatestRequest"];
  if (name.startsWith("C_")) return [COMPONENTS + "/" + name, COMPONENTS];
  return [name.startsWith("N") ? "naive-ui" : "vue"];
}

function matchesTemplateBinding(name, binding) {
  return binding?.imported === name && templateSources(name).includes(binding.source);
}

module.exports = { templateBindings, matchesTemplateBinding, templateSources, moduleId };
