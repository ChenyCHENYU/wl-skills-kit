# Skills 注册表（单一数据源）

> 本表用于人工和编辑器阅读。运行时触发词事实源为 `../standards/task-map.json`，由 `scripts/sync-task-standards.cjs` 派生并校验；表格排版不参与运行时路由。

---

## 目录分级（v2.0+）

```
skills/
├── _registry.md         ← 本文件
├── _compat/             多 AI 编辑器适配（配置 + 注入逻辑）
│
├── core/                核心通用 Skill（任何前端业务项目通用）
│   ├── prototype-scan/
│   ├── spec-doc-parse/
│   ├── api-contract/
│   ├── page-codegen/
│   ├── convention-audit/
│   ├── business-doc-extract/
│   ├── status-column-audit/
│   └── template-extract/
│
├── sync/                数据同步类（与后端联动）
│   ├── menu-sync/
│   ├── dict-sync/
│   ├── approval-flow/
│   └── permission-sync/  ✅ v2.3.6 激活
│
├── ops/                 运维/构建类
│   ├── code-fix/
│   └── standard-env-config/
│
└── domain/              领域专属 Skill（按域扩展，初始为空）
```

> **扩展策略**：
>
> - Skill 数 ≤ 15 个：留在本仓库分子目录管理
> - Skill 数 > 15 或出现领域强相关 Skill 集群：拆为独立 npm 包（如 `@agile-team/wl-skills-produce`），主包仅保留 core/sync/ops

---

## 启用 Skill 路由表

| Skill 名         | 状态    | 路径                                    | MCP 工具依赖                                                                                                              | 触发关键词                                                                                                                              |
| ---------------- | ------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| prototype-scan   | ✅ 启用 | `skills/core/prototype-scan/SKILL.md`   | —                                                                                                                          | **扫描原型** / **解析原型** / **页面清单** / **口述需求** / **建个页面** / **解析需求文档** / **根据截图** / **根据原型** |
| spec-doc-parse   | ✅ 启用 | `skills/core/spec-doc-parse/SKILL.md`   | —                                                                                                                          | **解析说明书** / **解析标准需求说明书** / **规范文档转页面** / **根据说明书生成** / **IPO 转页面** / **功能编码** / **.wl-skills/docs/spec** |
| api-contract     | ✅ 启用 | `skills/core/api-contract/SKILL.md`     | —                                                                                                                          | **接口约定** / **api.md** / **字段定义** / **前后端对齐** / **接口设计** |
| page-codegen     | ✅ 启用 | `skills/core/page-codegen/SKILL.md`     | `wls_validate_page` / `wls_doctor_ui`                                                                                      | **写个页面** / **生成页面** / **创建页面** / **代码生成**（需 PC 页面对象或目标证据） / **vue页面** / **按原型生成** / **帮我生成**（需 PC 页面对象或目标证据） / **列表页** / **管理页** / **台账** / **mock**（需 PC 页面对象或目标证据） / **假数据**（需 PC 页面对象或目标证据） / **先能跑**（需 PC 页面对象或目标证据） / **AGGrid** / **skills-ui** |
| convention-audit | ✅ 启用 | `skills/core/convention-audit/SKILL.md` | `wls_code_scan` / `wls_audit_report_push`                                                                                  | **规范审计** / **代码审计** / **规范检查** / **对齐规范** / **规范偏差** / **接手新项目** / **存量代码分析** / **项目体检** |
| business-doc-extract | ✅ 启用 | `skills/core/business-doc-extract/SKILL.md` | —                                                                                                                          | **业务梳理** / **模块沉淀** / **字段字典维护** / **待确认事项整理** |
| status-column-audit | ✅ 启用 | `skills/core/status-column-audit/SKILL.md` | — | **状态列审计** / **字典列 Tag** / **状态 tag 补齐** / **列表彩色化** / **dict column audit** / **status tag scan** / **存量改造** |
| template-extract | ✅ 启用 | `skills/core/template-extract/SKILL.md` | —                                                                                                                          | **提取模板** / **抽取模板** / **沉淀模板** / **模板贡献** / **提取场景** |
| menu-sync        | ✅ 启用 | `skills/sync/menu-sync/SKILL.md`        | `wls_menu_sync_from_report` / `wls_menu_query` / `wls_menu_upsert`                                                         | **创建菜单** / **注册菜单** / **同步菜单** / **补菜单** / **页面点击进不来** / **菜单打不开** |
| dict-sync        | ✅ 启用 | `skills/sync/dict-sync/SKILL.md`        | `wls_dict_query` / `wls_dict_bootstrap` / `wls_dict_upsert`                                                                | **同步字典** / **全量字典发布** / **创建字典** / **缺少 dicts.ts** / **字典对比** / **字典审计** |
| permission-sync  | ✅ 启用 | `skills/sync/permission-sync/SKILL.md`  | `wls_role_query` / `wls_role_upsert` / `wls_assignable_menus_query` / `wls_role_assign_menus` / `wls_action_query` / `wls_action_upsert` | **创建角色** / **角色管理** / **角色授权** / **给角色分配菜单** / **挂动作** / **添加动作按钮** / **同步权限** / **权限码注册** |
| approval-flow | ✅ 启用 | `skills/sync/approval-flow/SKILL.md` | `wls_flow_generate` / `wls_flow_validate` / `wls_flow_diff` / `wls_flow_query` / `wls_flow_change` / `wls_flow_plan` | **审批流模板** / **审批流程模板** / **部署审批流** / **审批流接入** / **审批流回调注册** |
| code-fix         | ✅ 启用 | `skills/ops/code-fix/SKILL.md`          | —                                                                                                                          | **自动修复** / **整改偏差** / **修复报告** / **规范整改** / **修复偏差** / **code fix** |
| standard-env-config | ✅ 启用 | `skills/ops/standard-env-config/SKILL.md` | `wls_standard_env_scan` / `wls_standard_env_apply` / `wls_standard_env_verify`                                             | **标准环境配置** / **前端环境标准化** / **五套环境** / **本地联调** / **public联调** / **172迁移** / **9000迁移** / **华新环境** / **自定义环境 Profile** |

> sync 类业务动作使用宿主已列出的 Kit MCP 工具。工具不可用或返回错误时，按 `skills/sync/_mcp-guardrail.md` §2 显示缺口。凭据由 MCP 读取，禁止绕过 MCP 直接请求业务接口。

---

## 调度规则

0. **优先级 0（最高）— 双线隔离**：若用户输入路径含 `.wl-skills/docs/spec/`，或文档含功能编码 `/[A-Z]{2,6}[0-9]{3}/` / IPO 表「处理逻辑」/ 流程五要素，**强制路由 `spec-doc-parse`（规范线）**，跳过 `prototype-scan` 的所有模式匹配。反之，Axure HTML / 截图 / 口述 / 非规范零散详设走 `prototype-scan`（原型线）。两线最终汇聚到同一份 page-spec JSON。
1. **首先加载** `_best-practices.md`（场景索引，语义级路由依据），结合用户意图判断属于哪个场景
2. 从真实任务回执提供的物理路径读取所需 SKILL.md
3. SKILL.md 中标注的 `必读 standards` 按 `standards/index.md` 任务类型映射加载
4. sync 类（菜单/字典/权限）任务必须额外加载 `skills/sync/_mcp-guardrail.md`
5. 如用户表达连续交付/智能体/全流程意图，同时读取 `_pipeline.md` 获取 Skill I/O 与 `next_suggest`
6. 展示真实任务回执。执行前核对适用的 Pre-flight 条件，无法验证的条件保持待确认
7. 页面生成任务必须额外读取 `standards/12-base-table.md`，并执行 `BaseTable + render-type="agGrid" + cid + defineColumns + renderOps` 硬约束
8. 若消息包含“风格 / skills-ui / 状态标签 / 操作列 / AGGrid”，同时建议运行 `wl-skills doctor-ui`
9. `business-doc-extract` 不依赖关键词匹配，AI 必须按 `资料源 + 意图 + 范围` 三因素自行判断；缺资料时先询问用户提供原型/详设/字段资料路径，不要凭推断写入 `.wl-skills/docs/business`
10. **闭环强制约定**：code-fix 完成后必须自动执行 `wl-skills validate` 复扫，不等待用户确认
11. **高风险 Skill 确认机制**：用户尚未明确授权具体写入范围时，以下 Skill 写入前必须确认；
    当前请求已经明确要求生成/修复及范围时，不重复询问本地写入。后端写入仍必须执行 query → planHash 预览 → 用户确认 → 写入：
    - `page-codegen`（会创建/覆盖文件；明确要求生成目标页面即视为已授权该范围）
    - `menu-sync` / `dict-sync` / `permission-sync` / `approval-flow`（后端写入始终需要计划确认）
    - `code-fix`（会修改源码；明确要求修复具体范围即视为已授权该范围）
    - `standard-env-config`（会迁移前端环境与 Vite 配置；必须先扫描和计划，显式选择 Profile，确认后才能写入）
12. **误触发防护**：当用户消息同时匹配 2+ Skill 且非明确流水线意图时，必须先输出“检测到多个可能的 Skill，您的意图是？”并列出候选，而不是自行决定

---

## 多触发词时的优先级

当用户消息同时匹配多个 Skill 时（如"扫描原型并生成页面"）：

1. 优先识别**完整流水线意图**：读取 `_pipeline.md`，按 `prototype-scan`（原型线）或 `spec-doc-parse`（规范线）→ `api-contract` → `page-codegen` → `convention-audit` → sync/ops 的顺序建议下一步
2. 否则按**最具体的触发词**匹配单个 Skill
3. 用户明确指定时（如"只扫描，不生成"），按用户指示

---

## 配套人读文档

每个启用 Skill 同目录下都有 `USAGE.md`：

| 文件            | 读者                      | 用途                                                     |
| --------------- | ------------------------- | -------------------------------------------------------- |
| `SKILL.md`      | AI 编辑器/模型            | 触发规则、流程步骤、Pre-flight 声明                      |
| `USAGE.md`      | 团队成员                  | 示例对话、踩坑、FAQ、快速上手                            |
| `_pipeline.md`  | AI 编辑器/模型 + 团队成员 | Skill 间 I/O 契约、next_suggest、Agent Pipeline 调度协议 |
| `*.MAINTAIN.md` | kit 维护者                | 维护要点（在 `kit-internal/skills/` 目录）               |
