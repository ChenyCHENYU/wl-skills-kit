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

// Only a requested implementation constrains a generator. A comparison,
// screenshot or existing page may mention a different table as a reference.
function affirmed(text, matches) {
  return [...matches].filter(m => !/(?:不要|不|无需|禁止|别|避免|不用|不再|不想|不能|不必|不需要|不得)\s*$/u.test(text.slice(0, m.index)));
}

function wanted(text, components) {
  const verb = "(?:使用|用|采用|基于|选用|沿用|复用|保留|切换到|换成|改成|改为|替换为|接入|通过|切换为|换为)";
  const owner = "(?:我们(?:自己)?的|自己的|项目的|既有的?|当前的?|现有的?|原来的?)?";
  const matcher = new RegExp(verb + "\\s*" + owner + "\\s*(" + components + ")(?![\\w-])", "giu");
  return affirmed(text, text.matchAll(matcher));
}

function rejected(text, components) {
  const deny = "(?:不要|不用|不再|不能|不可|避免|禁止|去掉|移除|禁用|别用|不)(?:再|继续)?(?:使用|采用|用|引入|依赖|基于|接入|沿用|保留)?";
  return new RegExp(deny + "\\s*(?:" + components + ")(?![\\w-])", "iu").test(text);
}

function requestedTable(text, components) {
  const direct = new RegExp("(?:生成|创建|新建|新增|开发|实现|做)(?:一[个份套版]|个)?\\s*(" + components + ")(?![\\w-])(?=\\s*(?:的|[^，。；]{0,16}(?:列表|表格|页面)))"
    + "|(?:列表|表格|页面)\\s*\\(\\s*(" + components + ")\\s*\\)"
    + "|(?:^|[，。；]|按照?)\\s*(" + components + ")(?=\\s*(?:生成|创建|新建|开发|做|$))"
    + "|表格(?:组件)?\\s*(?:为|选|指定为|选用|[:：])\\s*(" + components + ")(?![\\w-])", "giu");
  return wanted(text, components)[0]?.[1] || affirmed(text, text.matchAll(direct))[0]?.slice(1).find(Boolean);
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

module.exports = { IMPORT_RULE, profileImportFindings, requestedForeignPreset, requestedTable, wanted, rejected };
