# wl-skills-kit 文档索引

安装命令和第一次任务见 [README](../README.md)。以下按你现在要做的事进入对应说明。

## 开发页面和复用模板

| 任务 | 文档 |
| --- | --- |
| 评审需求、生成页面、检查与复扫 | [页面交付工作流](agent-pipeline-runbook.md) |
| 准备输入资料 | [原型](input-spec-prototype.md) · [详细设计](input-spec-detailed-design.md) · [API 契约](input-spec-api.md) |
| 提取存量页面或维护确定性生成输入 | [页面镜像和旧 page-spec](input-spec-page-spec.md) · [场景模板](../files/.wl-skills/docs/scenario-template.md) |
| 批量修改、菜单排序或交付检查 | [变更范围验收](../files/.wl-skills/guides/change-scope.md) · [交付兼容](../files/.wl-skills/guides/delivery-compatibility.md) |

## 平台配置

| 任务 | 文档 |
| --- | --- |
| 连接编辑器和本地项目 | [MCP 接入与验收](../files/.wl-skills/guides/mcp-setup.md) |
| 查询和变更菜单、字典、角色、动作权限 | [业务配置与写入](business-closure-playbook.md) |
| 生成、检查、导入审批流并核对平台状态 | [审批流使用说明](../files/.wl-skills/skills/sync/approval-flow/USAGE.md) |
| 判断一个工具是否需要确认 | [MCP 风险与授权](mcp-tool-risk-matrix.md) |

## 排查和维护

| 问题 | 文档 |
| --- | --- |
| 项目适用吗，为什么没匹配到 Skill | [项目范围](project-scope.md) · [Skill 注册表](../files/.wl-skills/skills/_registry.md) |
| 工具有没有调用，为什么结果待核验 | [结果阅读](result-reading.md) · [回执协议](task-observability.md) |
| 如何升级、清理或回退接入 | [使用指南](../files/.wl-skills/guides/usage.md) |
| 如何给 Harness 或其他宿主接入 | [维护契约](maintenance-contract.md) · [架构](../files/.wl-skills/guides/architecture.md) |

历次版本行为查 [CHANGELOG](../CHANGELOG.md) 和 [版本历史](version-history.md)。[存量改造经验](legacy-migration-lessons.md) 与 [多智能体交流文档](AI工作流演进与多智能体协作交流文档.md) 可用于复盘，需要执行时以当前包的命令和回执为准。
