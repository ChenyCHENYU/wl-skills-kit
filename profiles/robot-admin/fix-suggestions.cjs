"use strict";

const path = require("node:path");
const { RULES: pageRules } = require("./validate.cjs");
const { RULES: policyRules } = require("./delivery-policy.cjs");
const { RULES: routeRules } = require("./route-validation.cjs");

const frontend = path.join(__dirname, "standards", "frontend.md");

module.exports = {
  refPath: frontend,
  suggestions: {
    [pageRules.pageName]: "为页面或私有组件添加稳定且非空的名称，例如 defineOptions({ name: 'OrderList' })。",
    [pageRules.pageRoot]: "保留实际渲染 DOM 的单一页面根容器，将 C_Density 放到容器内部，再验证标签页离开与返回。",
    [pageRules.rowKey]: "使用每行稳定唯一的业务主键，核对表格行键与实际数据字段。",
    [pageRules.pagination]: "保留一个分页控制方，按表格当前模式绑定分页变更回调或受控 CRUD。",
    [policyRules.header]: "按项目 AGENTS.md 补齐文件头，校对项目相对路径、创建时间和最后编辑时间。",
    [policyRules.autoImport]: "对照 src/types/auto-imports.d.ts，只删除已自动导入的重复导入，保留业务模块与类型的显式导入。",
    [policyRules.buttonIcon]: "为 NButton 提供与操作含义一致的 #icon 或 renderIcon，并保留已有的文本标签。",
    [policyRules.accessibleName]: "为纯图标 NButton 设置非空的 aria-label，名称应说明按钮的实际操作。",
    [policyRules.decorativeIcon]: "给按钮中仅装饰的图标设置 aria-hidden=\"true\"，保留按钮本身的无障碍名称。",
    [routeRules.fixture]: "修正当前本地模拟路由 JSON 的结构和字段类型，从报告指出的节点开始检查。",
    [routeRules.name]: "为页面路由设置非空且唯一的 name，核对已有导航和缓存引用。",
    [routeRules.path]: "核对父子路由的 path 字符串，确保拼接和规范化后的页面路径唯一。",
    [routeRules.component]: "核对 component 对应的 src/views 实际页面入口，修复过时的文件名和路径。",
    [routeRules.cache]: "把 meta.keepAlive 改为与页面行为一致的布尔值，并验证标签往返后的状态。",
    [routeRules.redirect]: "修正 redirect 的路径及目标，在本地路由样本和对应环境中复核跳转。",
    AST: "从项目根核对 @vue/compiler-sfc 和 @babel/parser 的安装，再按项目命令准备依赖。",
    AST_PARSE: "从报告中的文件和行号开始修正 Vue 或脚本语法，再重新运行校验。",
    K14: "运行项目的 bun run typecheck，按 TypeScript 诊断核对并修正对应文件。",
    PAGE: "核对当前校验范围，指定包含 Vue 源码的项目文件或目录。",
    PROFILE_BINDING: "核对当前绑定与基线预设的差异，按团队流程修正或确认预设变更。",
    PROFILE_FOREIGN_IMPORT: "核对当前项目和运行时组件的来源。沿用本项目组件，或确认迁移范围后调整预设。",
    STAGED_PROFILE_INPUT: "核对报告中的依赖文件，使本次校验读取的内容与要提交的暂存快照一致。",
  },
};
