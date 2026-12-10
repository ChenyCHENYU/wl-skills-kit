"use strict";

const IMPORT_RULE = "PROFILE-FOREIGN-IMPORT";
const VENDOR_PACKAGES = {
  "wl-jh": ["@jhlc/jh-ui", "@jhlc/common-core"],
  "robot-admin": ["@robot-admin/naive-ui-components"],
};
const REQUESTED_STACK = {
  "wl-jh": /(?:生成|创建|基于|采用|使用|接入|复用|沿用|用)\s*(?:华新(?:的)?\s*)?(?:BaseTable\b|@jhlc\/(?:jh-ui|common-core)\b)/giu,
  "robot-admin": /(?:生成|创建|基于|采用|使用|接入|复用|沿用|用)\s*(?:Robot\s*Admin\s*(?:的\s*)?C_Table\b|@robot-admin\/naive-ui-components\b)/giu,
};

function otherPreset(active) {
  if (active === "wl-jh") return "robot-admin";
  return active === "robot-admin" ? "wl-jh" : null;
}

function requestedForeignPreset(active, text) {
  const foreign = otherPreset(active);
  if (!foreign) return null;
  const requested = [...text.matchAll(REQUESTED_STACK[foreign])].some(match =>
    !/(?:不要|不用|不|不再|无需|不必|禁止|避免|别)\s*$/u.test(text.slice(0, match.index)));
  return requested ? foreign : null;
}

function runtimeModule(statement) {
  if (statement.type === "ImportDeclaration" && statement.importKind !== "type") {
    const { specifiers } = statement;
    if (!specifiers.length || specifiers.some(binding => binding.importKind !== "type")) return statement.source;
  }
  if (statement.type === "ExportAllDeclaration" && statement.exportKind !== "type") return statement.source;
  if (statement.type === "ExportNamedDeclaration" && statement.exportKind !== "type" &&
      statement.specifiers.some(binding => binding.exportKind !== "type")) return statement.source;
  return null;
}

function profileImportFindings(active, programs) {
  const foreign = otherPreset(active);
  if (!foreign) return [];
  const packages = VENDOR_PACKAGES[foreign];
  return programs.flatMap(({ program, offset = 0 }) => program.body.flatMap(statement => {
    const source = runtimeModule(statement);
    if (!source || !packages.some(name => source.value === name || source.value.startsWith(name + "/"))) return [];
    return [{ rule: IMPORT_RULE, line: (source.loc?.start.line || 1) + offset,
      text: `当前预设为 ${active}，${source.value} 来自 ${foreign} 的组件或页面运行时。请核对目标项目和组件来源，再决定使用哪套实现。` }];
  }));
}

module.exports = { IMPORT_RULE, profileImportFindings, requestedForeignPreset };
