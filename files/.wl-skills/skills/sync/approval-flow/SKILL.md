---
name: approval-flow
description: "生成、校验、比较或查询 jh4j 平台审批流模板。导入、参数更新、启停、画布和 RPC 变更先预览，经用户确认后执行并回查。"
---

# 审批流模板

用于已接入 Kit 的 PC 管理项目。处理平台流程模板及其参数、画布、监听和所在应用。审批页面样式和普通角色权限交给对应的 Skill。

## Pre-flight

1. 复用本次 `task` 的 `runId`，按目标打开 [使用说明](USAGE.md) 和 [共用护栏](../_mcp-guardrail.md)。
2. 生成、校验和对比直接使用 `wls_flow_generate`、`wls_flow_validate`、`wls_flow_diff`。平台查询使用 `wls_flow_query`，核对返回的环境、应用、模板 ID 和版本。审批人、接口及参数以项目契约为准。
3. 变更使用 `wls_flow_change` 预览，展示 `scope`、`target`、`diff` 和 `planHash`。用户确认具体变更后，提交相同操作与输入，并传 `confirmApply: true` 和同一哈希。参数全量覆盖先核对移除项，模板启用单独确认。严禁通过 curl 或直接请求绕过确认链。
4. 使用 `wls_flow_plan` 查询或取消计划。回读不符、写入结果不明或计划回执无法保存时，先只读回查再决定是否重新预览。提交、审批及业务回调的联动按测试单据另外取证。
