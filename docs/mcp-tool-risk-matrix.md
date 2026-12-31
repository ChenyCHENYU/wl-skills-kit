# MCP 工具与确认条件

用 `wl-skills protocol describe` 查看当前安装版本的 `inventory.mcpTools`。MCP 客户端可以直接调用 `tools/list`，查看各工具的 `inputSchema`、`annotations` 和 `_meta.wl`。本页按用途列出工具及人工确认条件。

## 按操作选工具

| 操作 | 工具 | 执行边界 |
| --- | --- | --- |
| 任务判定、解释、诊断 | `wls_route` · `wls_explain` · `wls_doctor_host` | 本地只读。宿主诊断只检查静态入口。 |
| 保存任务、读取回执 | `wls_task` · `wls_status` | `wls_task` 保存任务计划。多项业务的分步建议先只读返回。`wls_status` 只读。 |
| 项目盘点 | `wls_code_scan` · `wls_route_check` · `wls_git_log_extract` · `wls_project_snapshot` · `wls_doctor_ui` | 读取项目信息并记录本包执行。 |
| 页面校验 | `wls_validate_page` | 静态检查并记录本包执行。按任务显式开启 `typecheck` 或项目脚本 `pageVerifier`。 |
| 蓝图查询与检查 | `wls_template_validate` · `wls_template_search` · `wls_template_diff` · `wls_template_audit` | 本地读取、检查或比较蓝图。 |
| 提取蓝图或镜像 | `wls_template_extract` | 默认预览。审阅输出类型和路径后传 `confirmWrite: true` 落盘。 |
| 环境扫描与复验 | `wls_standard_env_scan` · `wls_standard_env_verify` | 静态识别或校验项目环境。`runBuild: true` 需项目依赖已准备，并会执行构建验证。 |
| 环境迁移 | `wls_standard_env_apply` | 明确选择 Profile，审阅模块名、目标地址和待修改文件，再传 `confirmApply: true`。只调整本地配置。 |
| 菜单、权限与字典查询 | `wls_domain_query` · `wls_menu_query` · `wls_dict_query` · `wls_role_query` · `wls_assignable_menus_query` · `wls_action_query` | 使用项目配置的目标和凭据，只查询。菜单管理树与当前用户可见树分别核对。 |
| 菜单写入 | `wls_menu_upsert` · `wls_menu_sync_from_report` | 同一预览的 `planHash` 和 `confirmApply: true`。写入后分别核对应用域菜单字段与当前用户权限树可见性。 |
| 菜单删除 | `wls_menu_delete` | 先核对精确菜单 ID 和全部递归影响，再传 `planHash` 和 `confirmApply: true`。 |
| 本地字典引导 | `wls_dict_bootstrap` | 旧项目缺少 `dicts.ts` 时可用。确认 `planHash` 和 `confirmWrite: true` 后创建文件，保留已有文件。 |
| 字典发布 | `wls_dict_upsert` | 审阅项目级增量协调计划，再传 `planHash` 和 `confirmApply: true`，查看写后回查。 |
| 角色、动作写入 | `wls_role_upsert` · `wls_action_upsert` | 同一预览的 `planHash` 和 `confirmApply: true`。创建后按角色编码或动作权限码回查名称与指定属性，已有记录一致时无需写入。 |
| 角色授权 | `wls_role_assign_menus` | 全量覆盖。审阅完整 `menuIds` 后传 `planHash` 和 `confirmFullReplace: true`。写入返回后请在平台核对实际授权集合。 |
| 审批流离线操作 | `wls_flow_generate` · `wls_flow_validate` · `wls_flow_diff` | 生成候选 JSON、校验或比较，结果直接返回并记录本包执行。 |
| 审批流平台查询 | `wls_flow_query` | 查询已配置的应用。接口探测仅走固定只读入口。 |
| 审批流平台变更 | `wls_flow_change` | 默认预览。允许写入的连接上，使用相同输入、`planHash` 和 `confirmApply: true`。删除、RPC 登记和参数全量覆盖各有额外条件。生产环境走平台发布流程。 |
| 审批流计划 | `wls_flow_plan` | 列出、查询或取消本地待确认计划。取消只改变计划状态。 |
| 外部报告通知 | `wls_audit_report_push` | 审阅报告和目标后传 `confirmPush: true`。无 HTTPS webhook 时跳过，生产环境外发要求已配置 `allowProductionWrites: true`。 |

业务只读且会记录回执的工具仍可能在 MCP `annotations.readOnlyHint` 中显示为 `false`。业务读写以 `_meta.wl.businessReadOnly` 或公开协议对应字段为准，结合工具自身的确认条件判断。

## 审阅写入计划

业务写入请沿用预览回执中的 `runId`。MCP 省略该值时仅尝试匹配本项目最近一次任务记录中的有效预览，工具、计划或目标不符时停止。只预览任务不接受写入确认。需要变更时，请重新说明写入目标，审阅新预览。

1. 确认环境、应用和精确目标，再核对计划中的输入来源、实际差异、覆盖或删除范围。
2. 明确用户确认的操作和计划。要求 `planHash` 的工具须使用该次预览返回的值。输入、目标或远端基线有变化时重新预览。
3. 执行后核对同一 `runId` 的写入、回查及未验证项。审批流出现 `partial`、`write-unknown` 或 `receipt-unavailable` 时，先查询平台实际状态。`receipt-unavailable` 表示平台已接受写入，本地计划终态未能归档，响应保留本次回读证据。

[审批流使用说明](../files/.wl-skills/skills/sync/approval-flow/USAGE.md) · [业务配置交付步骤](./business-closure-playbook.md#业务配置交付) · [任务回执](./task-observability.md)
