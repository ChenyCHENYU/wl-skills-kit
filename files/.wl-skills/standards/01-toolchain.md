# 01 — 工具链前置检测

在已接入 Git Standards 页面规则的可信 PC 项目中，页面、组件和公共脚本均按真实目标路径检查。逐个执行 `npx --no-install wl-page-check <相对路径>`，从标准输入传入草稿。通过后复核标准错误中的警告，采用标准输出正文。禁止直接重定向覆盖原文件。遇到错误先修复再复验，保存后照常运行项目校验。其他项目沿用自己的工具链。

> **强制度**　🔴 阻断。必检缺失、配置冲突或检查失败时暂停该项生成，修复后再验。

## 工程准备

1. 在目标工程根目录查验 package.json、项目锁文件和已安装的 ESLint、Prettier。按项目约定安装依赖，不覆盖现有配置。
2. 项目登记了 `robotStandards.vuePage` 时，按 `vuePageConfig` 或约定默认值核对两份配置与 Prettier 版本。PC 模板可采用 `eslint.config.js` 和 `.prettierrc`。以真实文件路径得到的配置为准，不要求改名。
3. 项目采用提交钩子时核对 pre-commit、commit-msg 和实际调用的命令。确认钩子能够拦截违规提交，单看目录是否存在无法判断实际效果。

## 草稿验证

```sh
npx --no-install wl-page-check src/views/orders/list/data.ts < draft-page.ts
npx --no-install wl-page-check src/shared/utility.ts < draft-shared.ts
```

使用工程 `src` 内的 Vue、JavaScript、TypeScript 文件实际路径。页面和公共脚本允许存在不同排版规则。工具按文件匹配配置，格式化后执行 ESLint，不写入文件。未登记、未采纳的规则不作通过承诺。组织要求的强制项由项目和流水线共同核验。

## 如何判断

- 退出 0 才能使用正文。警告需复核，不能将其当成未执行。
- 非零退出时保留目标路径与诊断。未加载配置、版本不符、目标被忽略或命中强制错误时先修复。缺少配置时先核对工程接入方式，不重复初始化。
- 首次采用或升级，向页面和公共脚本分别传入含 `eval(input)` 的草稿，确认两处均命中 `no-eval`。改为直接返回文本后应通过。仅能证明该路径和样例的检查结果。
