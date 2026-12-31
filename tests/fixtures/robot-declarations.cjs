"use strict";

const globals = [
  ["vue", ["onMounted", "reactive", "ref", "shallowRef", "onDeactivated", "h"]],
  ["../composables/useLatestRequest", ["useLatestRequest"]],
  ["naive-ui", ["NAlert", "NButton", "NCard", "NSpace", "NInput", "NIcon"]],
].flatMap(([source, names]) => names.map(name => `  const ${name}: typeof import('${source}').${name}`));

const autoImportDeclaration = ["export {}", "declare global {", ...globals, "}"].join("\n");
const componentDeclaration = `export {}
declare module 'vue' {
  export interface GlobalComponents {
    NDrawer: typeof import('naive-ui')['NDrawer']
    NDrawerContent: typeof import('naive-ui')['NDrawerContent']
    NDescriptions: typeof import('naive-ui')['NDescriptions']
    NDescriptionsItem: typeof import('naive-ui')['NDescriptionsItem']
    C_Icon: typeof import('@robot-admin/naive-ui-components/C_Icon')['C_Icon']
    C_Table: typeof import('@robot-admin/naive-ui-components/C_Table')['C_Table']
  }
}`;

module.exports = { autoImportDeclaration, componentDeclaration };
