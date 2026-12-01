# 任务判定与执行回执

## 从判定到复验

在已接入 Kit 的 PC 前端项目根目录运行。先看判定，再执行与本次目标匹配的检查。

```bash
wl-skills route "修改页面文字" --target src/views/example --json
wl-skills task "修改页面文字" --target src/views/example --run-id review-01 --json
wl-skills validate src/views/example --run-id review-01 --json
wl-skills status --run-id review-01 --json
```

`route` 和 `explain` 只读。`task` 保存计划并返回 `runId`。把这个 ID 传给实际 CLI 或 MCP 操作，复验也沿用它。各适用包可以共享 ID，分别持有自己的记录。Kit 的记录位于 `.wl-skills/state/kit/runs/`。

| 判定 | 下一步 |
| --- | --- |
| `matched` | 按返回的路径阅读选定 Skill 和规范。 |
| `baseline` | 按返回的基础规范处理。 |
| `ambiguous`、`needs-context` | 补充意图、对象或目标路径，重新判定。 |
| `gap` | 查看 `missingInputs` 或显式能力缺口。修复缺少的资产或改用已证实适用的能力。 |
| `not-applicable` | 按目标项目实际适用的工具工作。 |

以“帮我生成”为例，只有动作，仍需补充对象。“生成管理列表页”带有页面对象，可表示页面生成意图。路由条件来自 `task-map.json`，公开目录的 `inventory.skills[].triggerCondition` 和 [Skill 注册表](../files/.wl-skills/skills/_registry.md) 可供核对。

## 每条证据说明什么

| 回执或操作 | 可核对的结论 |
| --- | --- |
| `doctor-host --host codex` | 静态检查本地入口。宿主是否发现 Skill 和模型是否读取需要宿主侧证据。 |
| `executionStatus` | 工具是否完成、失败或处于其他执行状态。 |
| `validationStatus` | 实际检查是否通过、失败、部分验证、未验证或过期。缺检查、缺范围和缺输入时按显示的待办补齐。 |
| `checkedFiles` | 实际执行器记录的文件覆盖。任务输入和目录快照用来描述范围。 |
| `backend-query`、`backend-preview`、`backend-apply`、`backend-postverify` | 分别对应查询、预览、写入和写后回查。审批流、菜单、字典等按实际工具可提供的证据记录。 |
| `stale` | 相关输入、规则、配置、资产或工具版本有变化，需按当前状态复验。 |

CLI JSON 和 MCP `structuredContent` 提供机器可读结果，MCP `_meta.wlExecution` 提供该次执行的回执索引。编排协议顶层 `ok` 表示请求处理结果，执行和验证各读对应的回执字段。汇报时说明实际工具、`runId`、检查范围、结果和待验证项。审批流回读覆盖配置字段，运行态审批和回调需要独立证据。[MCP 工具与确认条件](./mcp-tool-risk-matrix.md) · [页面结果分页](./result-reading.md)

若目标是页面入口 `src/views/example/index.vue`，可直接传给 `validate`。`requestedTarget` 保留输入，`scanPath` 显示实际所属页面，`checkedFiles` 单列。普通组件文件应明确提供页面目录。静态检查、Vite 插件 AST 检查与可选类型检查各有独立覆盖范围。

## 编排器接入

1. 用 `wl-skills protocol describe` 获取能力与执行器目录，再通过 `protocol request --input-file <request.json>` 发送 `task`。
2. 从任务或状态回执的 `integration.allowedExecutors` 选执行器。Kit 页面校验使用 `executorId: "validate"`、绝对 `projectRoot`、相同 `runId` 和 `parameters.targets`。请求受当前任务范围和参数 Schema 约束。
3. 查看 `result.execution` 和复查的 `result.integration`。审批流使用已公开的 `flow` CLI 或 `wls_flow_*` MCP 工具，与页面校验执行器共用任务 ID 的关联方式。
