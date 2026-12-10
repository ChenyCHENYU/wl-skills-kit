---
name: page-codegen
description: 根据 RobotAdmin 的原生组件、请求和参考页生成普通列表。
---

# RobotAdmin 页面生成

1. 读取项目 `AGENTS.md`、同域参考页和任务回执列出的资料。用项目自带 MCP 或对应组件类型、API 源码核对这次实际使用的入口。
2. 确认模块、查询字段、结果字段、行主键与权限范围。优先沿用已有 `C_Table` 和项目请求封装。复杂工作台按实际组件和交互分别取证。
3. 用同一任务 `runId` 记录目标静态检查。根据实际改动运行项目的类型检查和组件测试，验证请求失败后的重试、分页以及旧响应清理。

## 普通查询列表

以 [场景示例](../../templates/list.scenario.example.json) 为参考，绑定项目内已有的 GET 函数。核对同一次请求转发了分页和 `AbortSignal`。从项目的 TypeScript 接口契约确认列表数组和数字总数的路径、必有的字符串或数字行键、显示列和文本查询字段。查询参数与返回列分别核对，例如用户列表用 `keyword` 查询、用 `username` 展示。

新列表使用示例中的修订 3。按项目约定填写 `createdOn`，格式为 `YYYY-MM-DD HH:mm:ss`。已有场景继续按声明的修订逐字节复验。生成器沿用项目的 `useLatestRequest`，使用 `C_Table` 管理服务端分页，查询、重置及重试按钮保留文字和语义图标。

`validate --json` 的 `ready` 表示生成前置证据齐备。按 `gaps` 补齐项目契约与自动导入声明后再预览和写入。场景 `verify` 核对生成文件，项目的类型检查、组件测试和页面验收分别确认编译、组件行为和实际交互。

```sh
wl-skills scenario validate --input list.scenario.json --json
wl-skills scenario render --input list.scenario.json
wl-skills scenario render --input list.scenario.json --confirm --run-id "$WL_TASK_RUN_ID"
wl-skills scenario verify --input list.scenario.json --page src/views/example/items --run-id "$WL_TASK_RUN_ID"
wl-skills validate-page src/views/example/items --strict --run-id "$WL_TASK_RUN_ID"
bun run typecheck
wl-skills status --run-id "$WL_TASK_RUN_ID"
```

生成器覆盖只读列表。编辑、主从表、权限变化和路由注册走项目已有流程。
