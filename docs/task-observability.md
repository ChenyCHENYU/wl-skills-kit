# 任务判定与执行回执

## 从判定到复验

在已接入 Kit 的 PC 前端项目根目录运行。先看判定，再执行与本次目标匹配的检查。

```bash
wl-skills route "修改页面文字" --target src/views/example --json --detail summary
wl-skills task "修改页面文字" --target src/views/example --run-id review-01 --json --detail summary
wl-skills validate src/views/example --run-id review-01 --json
wl-skills status --run-id review-01 --json --detail summary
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

## 先读摘要，需要时再取证

`wls_task`、`wls_route` 和 `wls_explain` 默认返回一条可读提示，机器从 `structuredContent` 读取 `selectedSkills`、`requiredFiles`、`requiredChecks`、`action` 和 `notice.nextActions`。批量范围只展示前 10 项。看到对应字段的 `Count` 和 `Truncated` 时，按总数核对清单，不能只处理样例。

- **查一条原始证据**。把计划摘要的 `fullEvidence.arguments` 传给 `wls_status`。也可以执行 `wl-skills status --run-id review-01 --event-id <事件编号> --json`。计划用 `eventId` 或步骤的 `planEventId`，工具执行用 `tools[].eventId`。历史结果含 `historyOnly: true` 和原始的 `records[0]`，包括未截断的页面基线。它不会新增记录或证明当前代码通过。
- **查当前状态**。只传 `runId` 会复查证据是否过期。需要整次任务时传 `{"runId":"review-01","detail":"full"}`。超过 200 页的原始清单可按事件查询，也可读项目内的 `recordPath`。重复调用 `wls_task` 会新建计划。
- **只读查询、尚未建单的组合建议**按 `fullEvidence.tool` 传原参数并加 `detail: "full"`，读取当前判定。没有历史记录时不能追溯旧状态。
- **旧客户端**依赖第二条 JSON 文本时，首次请求指定 `detail: "full"`。CLI 的 `--json` 沿用原格式，传 `--detail summary` 才切换摘要。

## 依据项目选择检查

- **关联测试**。对 1 到 3 个明确的页面或源码目标，允许检查且需要 `validate` 时，Kit 在相邻的 `__tests__`、项目的 `tests`、`test`、`scripts/tests` 中按静态引用查找，最多推荐 3 份。查看 `notice.nextActions` 的 `review-related-tests`，按项目约定核对断言和执行。引用不代表业务覆盖。动态引用、别名、无法解析或超出检索预算时可能不提示。建议不修改检查清单，也不执行脚本。
- **批量页面**。公司预设将证据明确的私有组件列在 `linkedComponents`，随父页核对。直接指定目标或提供 `--page-scope` 可明确独立验收项。详见[页面范围说明](../files/.wl-skills/guides/change-scope.md)。RobotAdmin 使用自己的路由和项目检查，定制脚本按原命令运行。
- **版本不一致**。按 `align-runtime` 提示区分声明、安装依赖、项目入口和本次执行器。只有执行器与项目不同，优先切回项目已选版本。不要用一次诊断替项目改依赖。

## 业务任务如何判断完成

在已绑定公司预设的项目中，优先看 `notice.backendProgress` 的当前阶段和下一步。业务回执只覆盖所调用的工具，页面源码、线上可用性和真实权限仍需分别验证。

| 你的目标 | 工具如何处理 | 何时完成 |
| --- | --- | --- |
| 查一下角色 | 只读调用 `wls_role_query`。编辑器附带的 Vue 文件记为上下文。 | 返回有效列表，空列表也有明确结果。 |
| 只预览创建菜单 | 调用 `wls_menu_upsert` 生成预览。 | 预览后停止。即使带确认值，这个计划也不能写入。 |
| 创建菜单，先预览 | 核对目标与差异。用户确认后，使用该步骤的 `runId`、`planHash` 和确认字段提交。 | 写入成功后仍需回查。缺回查时保留待核验，先核对目标系统，避免重复提交。 |
| 查询角色和菜单 | 先返回 `suggestedSteps`，本次不保存计划，也不执行工具。 | 确认顺序后，用同一 `runId` 分别建立并执行两个单一目标。 |

`wls_status` 的摘要最多展示 10 个步骤和 5 条工具回执，超出时优先保留失败、过期或待处理的步骤。要查看全部证据，传入同一 `runId` 并指定 `detail: "full"`。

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
