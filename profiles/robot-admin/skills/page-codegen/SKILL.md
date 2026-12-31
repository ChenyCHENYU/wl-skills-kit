---
name: page-codegen
description: 用 RobotAdmin 项目组件和已有查询接口生成远程列表，按需提供只读行详情抽屉。
---

# RobotAdmin 页面生成

1. 读取项目 `AGENTS.md`、同域参考页和任务回执列出的资料。用项目自带 MCP 或对应组件类型、API 源码核对这次实际使用的入口。
2. 确认模块、查询字段、结果字段、行主键与权限范围。新建只读列表默认用 `C_Table`。明确指定 `MachTable` 时，按任务回执选择对应模板。修改已有页面时沿用原组件和预设。复杂工作台按实际组件和交互分别取证。
3. 用同一任务 `runId` 记录目标静态检查。根据实际改动运行项目的类型检查和组件测试，验证请求失败后的重试、分页以及旧响应清理。

## 普通查询列表

以 [场景示例](../../templates/list.scenario.example.json) 为参考，绑定项目内已有的 GET 函数。核对同一次请求转发了分页和 `AbortSignal`。从项目的 TypeScript 接口契约确认列表数组和数字总数的路径、必有的字符串或数字行键、显示列和文本查询字段。查询参数与返回列分别核对，例如用户列表用 `keyword` 查询、用 `username` 展示。

普通列表使用修订 4。按项目约定填写 `createdOn`，格式为 `YYYY-MM-DD HH:mm:ss`。两种表格都沿用项目的 `useLatestRequest`，保留真实 DOM 根节点和本地按钮图标。

| 场景顶层字段 | 生成前检查 | 交互复验 |
| --- | --- | --- |
| 省略或 `"tableComponent": "C_Table"` | 核对 C_Table 声明和自动导入来源 | 确认内置分页回调的两个参数 |
| `"tableComponent": "MachTable"` | 核对项目声明的 Vue 适配器、异步和样式入口、自动导入 | 确认服务端翻页只发一次请求，失败后重试原页，配置更新不触发重查 |

## 点行查看详情

“生成用户查询列表，点击查看详情”使用[修订 5 示例](../../templates/list-detail.scenario.example.json)。先确认详情来自当前行，按允许展示的内容填写 `detailFields`。只接收接口已声明的文本、数字、布尔字段。抽屉不额外发请求。若需要独立详情接口、跳转或编辑，先拆出独立任务。

若接口回传页码和页容量，成对设置 `robotApi.page` 与 `robotApi.pageSize` 的路径。错页应出现重试按钮，重试继续使用已提交的查询条件。没有回传这两个值时同时省略，并单独核对请求页码。直接构造 GET 参数时会检查明显遗漏或写死的筛选字段。别名、展开与转换逻辑要对照实际网络请求验收。

1. 筛选后输入未提交的草稿，翻至第 2 页，核对筛选值、实际页码和返回行。后端测试已接入 BD 时可用 `contract.validateHttpExchange` 对照已提交的参数和行键。
2. 打开两条不同记录，核对详情值与行键一致。切走再返回，抽屉应关闭，已缓存页面的筛选、草稿和页码应保留。使用 UI 包时，用 `checkInteraction` 验证抽屉、`checkJourney` 验证菜单往返。

## 生成和复验

用同一 `runId` 预览、生成和复验，按 `gaps` 补齐缺失证据。保留同名自有组件，避免直接改动自动生成的声明。绑定当前生成任务时，复验会再检查项目接口和组件。历史产物可不带任务编号逐字节复验。类型检查、组件测试和页面验收分别确认编译、组件行为和实际交互。

```sh
wl-skills scenario validate --input list.scenario.json --run-id "$WL_TASK_RUN_ID" --json
wl-skills scenario render --input list.scenario.json --run-id "$WL_TASK_RUN_ID"
wl-skills scenario render --input list.scenario.json --confirm --run-id "$WL_TASK_RUN_ID"
wl-skills scenario verify --input list.scenario.json --page src/views/example/items --run-id "$WL_TASK_RUN_ID"
wl-skills validate-page src/views/example/items --strict --run-id "$WL_TASK_RUN_ID"
bun run typecheck
wl-skills status --run-id "$WL_TASK_RUN_ID"
```

生成器覆盖只读列表。编辑、主从表、权限变化和路由注册走项目已有流程。
