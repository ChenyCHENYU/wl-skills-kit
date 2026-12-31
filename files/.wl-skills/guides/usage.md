# wl-skills-kit 使用指南

面向目标自身已接入 Kit 的 PC Vue/Web 管理端。UniApp、小程序、App/PDA、移动 H5 和未接入的兄弟项目不套用本包规则；先读取实际项目的 AGENTS 与技术约定。

## 安装与入口

在实际项目根目录使用项目既有包管理器安装经评审的本地版本，再初始化。例如使用 pnpm：

```sh
pnpm add -D --save-exact @agile-team/wl-skills-kit
pnpm exec wl-skills init
pnpm exec wl-skills doctor-host --host codex --json
```

`init` 默认使用 compact，完整技能、规范和模板留在本地包内，按任务需要读取。只有 `--integration expanded` 才会复制参考资源。

新项目默认选择 Codex。多人协作可使用 `--hosts codex,gemini,claude`，所选客户端默认接入 MCP。已保存停用设置的项目可用 `update --mcp` 恢复。具体操作见 [MCP 接入](mcp-setup.md)。

已有项目更改过的 `.wl-skills/standards/index.md` 与 `.wl-skills/skills/_pipeline.md` 在升级时按项目文档保留。项目提供 `.wl-skills/standards/frontend-form-prompt.md` 时，命中表单与校验规范的任务会返回该文件及来源；compact 同样按需读取。

页面显式数据集的 K9 绑定使用项目交付 Profile，核对契约资源基址及完整分页路径。自定义网关或分页结构应在 Profile 中声明对应的 `basePathPattern` 或 `operations.page.path`，独立扩展操作仍按各页契约管理。修改项目交付 Profile 会触发提交前对当前扫描范围的页面复验。

`doctor-host` 只诊断静态入口、版本和配置，不能证明当前宿主已经加载、模型已读取 Skill 或 MCP 已连接。按工具返回的宿主提示核对技能列表与启用状态，再进行一次真实任务。

## 执行任务与验收

```sh
RUN_ID=example-audit
pnpm exec wl-skills task "审计指定页面" --target src/views/example --run-id "$RUN_ID" --json
# 按 notice 返回路径读取适用 Skill/规范，再执行任务。
pnpm exec wl-skills validate src/views/example --run-id "$RUN_ID" --json
pnpm exec wl-skills status --run-id "$RUN_ID" --json
```

`task` 只建立计划；`route`、`explain` 不写计划。自然语言触发取决于宿主发现、技能启用和任务匹配，不能承诺每次自动触发。模型的 Pre-flight 声明用于沟通，实际执行、检查结果、遗漏与过期证据以同 runId 的工具回执为准。

通过必须结合真实检查范围。静态 0 error 不证明类型检查已运行、功能正确或后端写入生效；`partial`、pending 和 stale 都需要继续处理。代码完成后按项目命令运行相关类型检查、构建与功能回归，缺少依赖或无法运行时明确未验证。

- 批量页面改动：核对共享组件和独立页，声明逐页预期与排除理由，再做静态覆盖和实际功能验证，见 [范围验收](change-scope.md)。
- 仅调整菜单顺序：定位菜单数据，保留页面目录、注册分组与路由结构；不能借排序重构页面。
- 菜单、字典、权限写入：查询事实 → 预览 planHash → 对具体计划明确确认 → 写前重查 → 写后回查，不能从一次工具响应推断全部业务已生效。

## 按任务使用能力

技能路由和命令清单由当前包提供：

```sh
pnpm exec wl-skills route "审计指定页面" --target src/views/example --json
pnpm exec wl-skills protocol describe --json
pnpm exec wl-skills --help
```

页面开发可按需组合原型/详设解析、API 契约、页面生成、规范审计和机械修复；成熟页面可提取 Blueprint 或场景契约复用。不存在必须执行全部技能的固定流水线，未使用的兄弟包也不自动安装。

- 生成前确认规格和接口事实，保留项目现有组件、目录和已声明表格技术；不能仅因任务触发就迁移 UI 技术。
- 确定性场景：先 `scenario validate`，再预览 `scenario render`，经评审后显式 `--confirm`，最后复扫与相关项目测试。模式是否已实现以当前模式注册表为准，不沿用旧版本支持数量。
- 机械修复：`fix --dry-run` 先看具体差异，自动修改限当前执行器支持项；业务语义和无法确定的项由人工处理，不按告警颜色猜自动修复权限。
- UI 风格需要时单独使用已安装且适用的 UI 包；各包独立工作，不能用安装清单代替实际执行。

## 升级与清理

升级本地依赖和锁文件后，用同一版本执行 `update --dry-run` 查看受管变化，再按项目授权执行更新并复验。`init/update` 不是本地 npm 依赖安装器，也不会自动执行业务迁移。旧版本的复制资源与宿主入口只在本包登记所有权且未被修改时安全退役，用户与其他包内容保留。

```sh
pnpm exec wl-skills update --dry-run
pnpm exec wl-skills check
pnpm exec wl-skills diff
pnpm exec wl-skills clean --dry-run
```

`clean` 清理本包拥有且可清理的开发资产，不回退已生成的业务源码，不删除本地凭据。不要把升级、清理或诊断命令当作线上发布验证。

## 进一步阅读

- [当前架构与维护边界](architecture.md)
- [MCP 接入与验收](mcp-setup.md)
- [审批流模板](../skills/sync/approval-flow/USAGE.md)
- [批量页面与菜单排序范围验收](change-scope.md)

使用问题和模板贡献联系 CHENY。历史演进查包根 `CHANGELOG.md` 和 `docs/version-history.md`，不把旧安装路径当作当前协议。

## 修复后自动复验

```sh
wl-skills task "修复订单页面表单偏差" --target src/views/orders --run-id orders-fix
wl-skills fix src/views/orders --dry-run --json --run-id orders-fix
# 确认预览，替换为本次输出的 planHash
wl-skills fix src/views/orders --plan-hash "$PLAN_HASH" --run-id orders-fix --strict --json
wl-skills status --run-id orders-fix --json
```

预览只读。带计划哈希应用时会核对预设、目标及改动前后内容。写入异常会撤回本轮仍可安全还原的内容。写入后重新读取文件，确认机械偏差消失，再按当前预设执行页面校验。再次运行即使没有可自动修复的内容，也会复查页面，保留仍需处理的语义错误。单文件修复只写该文件，必要时只读复查其所属页面。检查 `summary.repair.outsidePageChecks`、严格模式警告和未执行的类型检查。表单交互与接口回读需分别取证。

单页复验额外记录入口直接静态导入的项目内 JS/TS 文件，以及同目录 `data.ts` 直接导入的脚本。依赖改动后，原验证结果会过期。这些文件只参与内容比对，不增加改写范围和已检查页面数。每个入口最多查看前 64 个相对路径或 `@/` 导入，每个脚本限 512 KiB。动态导入、自定义别名、更深依赖或整库扫描不保证覆盖，请用项目构建和实际场景补验。
