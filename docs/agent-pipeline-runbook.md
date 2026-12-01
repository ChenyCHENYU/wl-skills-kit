# 页面交付工作流

先定位实际项目和目标，再选择本次用得上的能力。页面实现、平台配置和结果验证分别核对，因此一次任务可以只做其中一步。[项目适用范围](project-scope.md)

## 从目标选入口

| 当前任务 | 怎么做 | 验收结果 |
| --- | --- | --- |
| 有原型或截图 | 识别页面、字段和交互，核对接口事实，再生成或修改页面。 | 界面、字段和交互能追溯到原始需求。 |
| 有详细设计 | 先提取已明确的业务规则和验收条件，接口未知项与后端对齐后实现。 | `api.md` 与页面实际调用一致。 |
| 只有口述需求 | 先明确数据来源、交互和可验收目标。按项目约定使用 mock 或真实接口。 | 产物标明已接真实接口、mock 或待联调。 |
| 接手旧项目 | 用 `snapshot` 或代码扫描定位目标，先审计范围，再预览确定性机械修复。 | 扫描范围、改动文件、复扫结果和仍需判断的项可核对。 |
| 复用成熟页面 | 用 `template search` 找相似蓝图。对现有项目用 `template mirror` 提取证据，有确定性生成需求时显式选择 `scenario`。 | 领域资料、业务实现和可重放的场景输入可分别核对。 |
| 需要补齐平台配置 | 从实际环境查询。按各工具预览、确认、应用、回读。 | 有真实目标、计划和回读，同一 `runId` 可追踪。 |

输入格式分别见 [原型](input-spec-prototype.md)、[详设](input-spec-detailed-design.md)、[API 契约](input-spec-api.md) 与 [页面镜像和旧 page-spec](input-spec-page-spec.md)。菜单、字典、权限和审批流的独立操作见 [平台配置](business-closure-playbook.md)。

## 页面实现与复扫

1. **判定任务。** 用 `task` 记录项目、目标、Skill 和规则，按回执读取实际资源。场景不匹配时查看 `needs-context` 或 `gap` 的具体缺项。
2. **实现变更。** 沿用项目已有的表格技术、目录和组件。普通页面的业务定义维护在 `data.ts`；已接入场景生成的页面继续使用现有的场景输入与回放验证。
3. **跑实际检查。** 对页面目录运行 `validate`，按项目需要执行类型、构建或浏览器交互测试。批量改动先声明共享组件与独立页面的覆盖清单。[范围验收](../files/.wl-skills/guides/change-scope.md)
4. **汇总证据。** 同一 `runId` 查看实际工具、范围、未完成项和证据新鲜度。交付报告可引用原始回执，避免再复制一份可能过期的执行结果。[读懂结果](result-reading.md)

```sh
RUN_ID=order-delivery
pnpm exec wl-skills task "审查订单页面实现" --target src/views/orders --run-id "$RUN_ID" --json
pnpm exec wl-skills validate src/views/orders --run-id "$RUN_ID" --json
pnpm exec wl-skills status --run-id "$RUN_ID" --json
```

将 `src/views/orders` 换成项目实际目录。`--typecheck` 依赖项目配置的类型检查器。已接入 UI 包时可使用 `doctor-ui` 查接入完整性，样式与交互则按实际 UI 规则和组件运行结果验证。

## 专项任务

### 变更环境配置

`standard-env scan` 先识别现状。明确 Profile、模块名和联调地址后生成计划，审核受影响配置再执行 `apply --confirm`，最后运行 `verify`。项目支持真实构建时可追加 `--build`。环境文件受运维或其他团队管理时，先核对项目授权范围。[环境配置指南](../files/.wl-skills/skills/ops/standard-env-config/SKILL.md)

### 沉淀领域经验

先用 `snapshot` 和 `template search` 看项目与目录摘要。需要保留真实页面实现时先做 `template mirror` 预览，按归属确认落盘。共享蓝图先做 `template audit` 检查脱敏、依赖证据和复用条件，再按通用、领域或项目私有范围归档。复用时保留项目原规范，并用实际编译与交互测试补证。[模板与场景使用](../files/.wl-skills/guides/usage.md)

## 失败后从哪一步继续

| 观察到的结果 | 处理方式 |
| --- | --- |
| 计划缺输入或目标不清 | 补齐当前 Skill 所需事实，重新判定。 |
| 页面校验失败 | 按回执行号修复，再检查同一范围。项目依赖缺失时先处理环境。 |
| 证据过期 | 针对改动后的文件或配置复扫，保留旧记录供追溯。 |
| 写后回读不同或结果未知 | 先查询平台现状，根据实际差异重新预览。 |
| 环境变更验证失败 | 查看工具报告、备份与实际文件状态，修正或回退本次涉及的配置后复验。 |

涉及对外推送、远端业务写入、全量权限覆盖或发布时，核对相应确认点及实际执行结果。[风险与授权](mcp-tool-risk-matrix.md)
