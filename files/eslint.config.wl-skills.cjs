/**
 * ESLint Flat Config 模板 — wl-skills-kit 生成
 *
 * 项目没有既有 ESLint 配置时才使用此兼容模板。
 * 优先由 Git Standards 生成单一入口，并按项目批准版本核对实际生效规则。
 * 适用于 Vue 3 + TypeScript 项目，与 wl-skills validate 的规则互补：
 *   - validate 负责"架构级"约束（页面结构、组件使用、AST 语义）
 *   - ESLint 负责"代码级"约束（语法质量、安全、未使用变量、属性顺序）
 *
 * 对齐 wl-skills-kit 14 条 standards：
 *   04 编码基础: eslint:recommended → no-var / prefer-const / no-redeclare / curly / no-restricted-syntax
 *   05 日志:     no-console (warn)
 *   06 安全:     vue/no-v-html (warn), no-eval, no-new-func
 *   09 TS 质量:   @typescript-eslint/recommended
 *   13 组件:     vue/attributes-order, vue/no-unused-components
 *
 * 依赖（业务项目需安装）：
 *   pnpm add -D eslint eslint-plugin-vue @typescript-eslint/parser @typescript-eslint/eslint-plugin vue-eslint-parser
 */

const pluginVue = require("eslint-plugin-vue");
const vueParser = require("vue-eslint-parser");
const tsParser = require("@typescript-eslint/parser");
const tsPlugin = require("@typescript-eslint/eslint-plugin");

// 仅当项目安装了提供页面规则的 Git Standards，才加载同一份检查。
// 独立使用 Kit 时保留基础检查，验收时需明确这项差异。
function projectPageChecks() {
  let entry;
  try {
    entry = require.resolve("@robot-admin/git-standards");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
  }
  const create = entry && require(entry).createVuePageChecks;
  if (typeof create === "function") return create();
  console.warn("[Kit] 未找到 Git Standards 的 createVuePageChecks，当前仅加载 Kit 基础规则。");
  return [];
}

module.exports = [
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/coverage/**",
      "**/*.d.ts",
      "src/auto-imports.d.ts",
      "src/components.d.ts",
      "src/env.d.ts",
      "vite/**/*",
      "scripts/**/*",
      "mock/**/*",
      "demo/**/*",
      ".github/**/*",
    ],
  },

  // ── JS 基础规则（standard 04: no-var / prefer-const / no-redeclare / curly 等）
  // eslint:recommended 提供 no-var, prefer-const, no-redeclare, no-cond-assign, no-debugger, no-dupe-keys 等
  {
    rules: {
      "no-var": "error",
      "prefer-const": "error",
      "no-redeclare": "error",
      "no-cond-assign": "error",
      "no-debugger": "error",
      "no-dupe-keys": "error",
      "no-duplicate-case": "error",
      "no-empty": "warn",
      "no-irregular-whitespace": "warn",
      "no-sparse-arrays": "warn",
      "no-unreachable": "error",
      "use-isnan": "error",
      "valid-typeof": "error",
      "no-fallthrough": "error",
      "curly": ["warn", "multi-line"],
    },
  },

  // ── 安全规则（standard 06: eval / new Function / v-html）
  {
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
    },
  },

  // Vue 3 essential rules
  ...pluginVue.configs["flat/essential"],

  // TypeScript: parser + recommended rules
  {
    files: ["**/*.{ts,tsx,mts,cts,vue}"],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tsParser,
        ecmaVersion: 2020,
        sourceType: "module",
        extraFileExtensions: [".vue"],
      },
    },
    plugins: {
      "@typescript-eslint": tsPlugin,
    },
    rules: {
      ...tsPlugin.configs.recommended.rules,
    },
  },

  // ── 项目基础规则。页面补充检查从后面的 Git Standards 配置加载。
  {
    files: ["**/*.{ts,tsx,mts,cts,vue}"],
    rules: {
      // 允许存量边界类型；未使用变量和组件属于无效代码，必须清理。
      "no-undef": "off",
      "no-unused-vars": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { args: "all", argsIgnorePattern: "^_" },
      ],
    },
  },
  {
    rules: {
      // 05 日志: console.log 残留（允许 warn/error）
      "no-console": ["warn", { allow: ["warn", "error"] }],

      // 06 安全: v-html 必须有注释说明（warn 级，让开发者留意）
      "vue/no-v-html": "warn",

      // Vue 组件质量
      "vue/multi-word-component-names": ["error", { ignores: ["index"] }],
      "vue/require-default-prop": "off",
      "vue/attributes-order": "warn",
      "vue/no-unused-components": "error",
    },
  },
  ...projectPageChecks(),
];
