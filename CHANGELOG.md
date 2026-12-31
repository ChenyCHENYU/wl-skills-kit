# Changelog

## [2.36.2] — 2026-12-31

- 生成前检查覆盖工程 src 内的页面、组件和公共脚本。按实际文件位置使用项目的 ESLint 和 Prettier，继续拒绝忽略项和越界路径。
- 工具链说明、生成和审计指引改为核对实际配置及提交钩子，避免按固定文件名误判。

## [2.36.1] — 2026-12-31

- 精简独立技能入口，按项目和任务选择能力。支持 WorkBuddy、TRAE 和通用技能目录。
- 单包切换宿主不修改其他包的选择。诊断区分技能可发现、工具配置、实际调用与验证结果。
- 保留 `wl-page-check`、六类页面模板和华新修订 2 的历史编译入口。按 Git Standards 登记的 `vuePageConfig` 核对页面配置和 Prettier 版本。

## [2.36.0] — 2026-12-29

- 新增 wl-page-check，按目标工程配置检查页面草稿。同步六类模板、工具识别与提交规范。

- 分离华新与 RobotAdmin 的生成模板、配置和检查，按项目预设选择列表、主从明细及表单能力。
- RobotAdmin 窄构建支持核验项目已启用的 Naive UI 官方组件声明。同名自定义绑定和缺失导出仍须核对。
- 表单在校验阶段锁定提交，防止重复发送和旧请求覆盖新草稿。保存结果不明时保留输入并引导回查。
- 精简 MCP 规划结果，保留完整取证入口。修复后复验关联文件，区分命中技能、实际执行与验证结果。

## [2.35.0] — 2026-12-10

- 按项目绑定华新或 RobotAdmin 预设，分别提供场景生成、检查和 MCP 工具目录。
- RobotAdmin 补齐项目规范、改动范围和交付回执。普通远程列表沿用项目组件、取消请求与分页契约。
- RobotAdmin 支持将选定的 Bun 检查关联到同一任务，显示命令、退出码和输入变化后的证据状态。补齐暂存检查指导与口语批量范围判定。
- 切换预设时迁出旧 Kit 管理的配置与钩子，保留项目自维护内容。当前任务只汇总同一预设和计划的执行回执。
- 页面检查报告另一预设的专用组件导入。自动场景复验遵循项目或 CI 批准的预设，拒绝跨工程读取，同时保留显式复验历史产物的入口。
- 发布验收对同一候选包验证两套预设的发现、场景复验、错误拦截和双向切换。

## [2.34.0] — 2026-12-01

- 新增审批流模板 Skill、`wl-skills flow` 和 MCP 入口，支持本地生成、校验、差异对比及受控平台变更。
- 变更计划绑定环境、应用、模板版本和原始状态，确认后执行并逐项回读。写入、回读和本地回执状态分别反馈。
- 整理 README 和文档索引，保留深浅 Logo、标语、徽章和顶部导航。审批流手册提供可运行示例与故障恢复指引。

## [2.33.6] — 2026-11-30

- 批量页面验收支持按页声明浏览器检查 ID。声明后，`validate` 要求当前源码和范围有对应的逐项结果，否则阻断；原有范围清单和适配脚本继续兼容。
- 分页查询在提交时复制日期区间和多选数组，使异步校验与请求使用同一组条件。
- 补充表格空列、列宽偏好、滚动与冻结区、分页、选取弹窗、按需字典和日期区间的验收说明。
- 将生产依赖 `fast-uri` 更新到 3.1.9，修复依赖审计发现的问题。
- 分页接口契约绑定按项目交付 Profile 核对完整路径。暂存 Profile 的变更触发相关页面复验，文件选择器和页外 Scenario 源纳入回执范围。
- 统一 `validate` 与 `validate-page` 的当前回执，保留原始历史。批量验收核对逐页范围、浏览器结果和实际验证输入过期。
- 菜单排序回查覆盖排序值及同父级非目标菜单，单独记录写入和回查状态。升级保留项目自有的规范导航、流程和表单说明。
- 场景生成保留旧版逐字验证，支持显式升级到新版查询生命周期。分页异步响应仅更新仍有效的查询。

## [2.33.5] — 2026-11-06

- 默认采用紧凑接入，按宿主生成原生 Skill 与 MCP 入口。更新仅迁移归属可验证的内容，保留自定义配置，并为项目搬迁后的受管旧路径提供修复预览。
- 统一任务范围、路由与执行回执，区分技能匹配、真实工具调用和校验结果。菜单顺序调整仅改排序字段，提交前核对同一任务的预览与确认哈希。
- 补齐表单、状态列、变更范围等规则的隔离回归，并以同一发布候选包验证全新安装、原版本升级和五包组合。

## [2.33.4] — 2026-11-05

- 编辑器配置在实际生成入口统一按需加载，修复独立 `diff` 进程遗漏加载而误报原生发现入口为旧版残留的问题。
- 配置生成失败时明确终止差异与更新流程，避免以空配置集合继续规划清理；补齐真实正常更新、原生发现入口及本地内容保留回归。

## [2.33.3] — 2026-11-05

- 预提交字典检查按暂存源码及实际本地静态导入、重导出收敛到相关模块，修复普通页面和依赖升级误扫未修改模块的问题。
- 共享文件中的明确字典引用独立校验，保留普通共享文件跳过页面检查的约定。字典或来源契约删除后存在注册、来源或引用时阻断，完整移除模块可正常提交。
- 校验读取的相关字典、来源和导入文件纳入暂存一致性检查，并补齐增量误报、真实缺陷阻断及全量检查回归。
## [2.33.2] — 2026-10-21

- 四个 MCP 包统一原生配置规划器，按所选宿主生成 TOML/JSONC；更新、关闭与卸载复用服务项归属和原有事务回滚。
- 精确保留 JSONC/TOML 外来服务、用户注释与未改动字节；兼容旧哈希序列化，阻止损坏或伪造归属误删。
- protocol 公开同源 mcpIntegration 身份与布局；doctor-host 实际检查启动目标、启用字段及本地执行器，连接仍需真实握手。

- 任务按能力目录声明的 domain、baselinePolicy 和 checks 决定规则，补齐数字量词的批量菜单/字典/权限触发；纯后端操作不再混入页面校验。
- MCP 记录真实 query/preview/apply/postverify 阶段；预览、同 runId 原哈希确认应用及回查分别提供事实，未知响应不冒充完成。
- MCP 输入校验复用共享 Ajv 边界；查询与业务写入锁按实际副作用分开，写回执不会串行化所有业务读取。
- 宿主安装与诊断复用同一份定义；诊断验证 gateway 元数据及归属哈希，单独报告 MCP 请求、文件和连接状态。

- 默认 compact：规范、技能、模板留在包内，按统一 wlSkills.hosts 选择最小入口；Codex/ZCode/Kilo 复用 .agents，不再为所有编辑器复制正文。
- 新清单、运行记录与缓存统一 .wl-skills/state/kit；兼容旧清单和旧任务记录，只清理拥有且未修改的贡献，支持安装失败字节回滚。
- 包内资源解析保持项目覆盖优先，任务返回实际路径、版本与哈希；新增覆盖或执行器缓存位置变化会使旧证据过期，状态读取不会越界访问旧缓存。
- 更新缓存安装策略，消除逐文件重复解析整份清单的平方级文件系统调用；默认不改写项目 Hook/ESLint，不自动启用 MCP。

- 为 Codex、Claude Code、Cline、Roo、Kilo、ZCode、Kiro 和 Cursor 提供同一任务 gateway 薄入口；业务 Skill 仍按需读取 canonical 来源，不复制整套流程。
- ZCode 兼容版复用通用 `.agents/skills` 入口，不再额外生成 `.zcode` 副本，避免重复技能元数据与同名调用歧义；诊断仍识别已有原生入口。
- 原生技能描述改为中文能力前置，补充显式调用、真实项目路径与首次工具回执提示；明确组合步骤可复用 runId 分阶段处理，只询问上下文无法确定的实质选择。
- task/status 增加可读的 notice.summary、usageChain 和 nextActions，区分路由、宿主发现、内容读取、实际执行和校验；没有宿主或模型读取事件时继续标为未验证。
- doctor-host 按实际宿主及插件别名诊断入口、MCP 配置与版本；GPT、GLM 或笼统 VS Code 名称返回需要指定宿主，不再回退猜测已就绪；静态文件不冒充加载或连接证据。
- 修复同版本 update 在缺少受管宿主 gateway 时直接跳过的问题；补齐入口仍核对文件归属并保留用户改动、外来技能和其他包的贡献。

## [2.33.1] — 2026-10-15

- 重写 README：按实际能力梳理定位、接入步骤、使用场景与验证入口，完整细节保留在对应手册。
- 统一 World Leading 精密工业系列 Logo，提供深浅色版本并纳入 npm 发布内容。

## [2.33.0] — 2026-10-13

- MCP 调度前统一校验 JSON-RPC 2.0 请求信封，拒绝畸形值/版本/方法/ID/params 且不生成执行回执；区分无 ID 通知与显式 null ID 请求，修正 JSON null 被消息循环吞掉的问题。
- MCP 公开注解区分业务读写与本包记录：除 route/explain/status/doctor-host 外，工具仍会写任务或执行回执；业务幂等属性在 _meta.wl.businessIdempotent 保留，追加记录不冒称纯只读或整体幂等。

- 公开 CLI 能力目录与真实命令准入单源，补齐 24 个命令/兼容别名，MCP 参数与注解从实际 registry 派生；纠正 snapshot 只读副作用。
- 公共范围层识别纯工具聚合 workspace 的上下文缺口，保留真实 Vue monorepo、显式平台与移动端/未接入项目边界。

- canonical Skill/规范就绪检查要求可读文件；目录占位返回 asset gap，route 保持只读。MCP 不再把 null/false 等畸形 arguments 当默认空参数执行。
- AST 检查保留 SFC、脚本和 data.ts 的实际解析错误，返回独立 AST_PARSE 失败；Vite 构建据此中止，缓存和回执不再将未能解析的页面记成通过。
- MCP 增加 resultCursor 原扫描快照续取和 UTF-8 读取预算；分页不重新扫描、不新增检查回执，保留完整检查事实与原判定。
- 快照绑定项目与原 runId，固定有效期和内存总量限制；越界/过期游标明确失败。历史阅读标记 displayOnly，修复复验须重新检查。
- 同步 README 与结果阅读文档；本次发版不自动升级业务项目。

## [2.32.0] — 2026-10-11

- 协议参数校验运行依赖固定升级 Ajv 8.20.0，消除 GHSA-2g4f-4pwh-qvx6 已知版本风险；保留共享 Schema 与未受影响的依赖版本。
- 定向修复 fast-uri、可选编译器链及已知传递依赖公告；Vitest 迁移到修复版本 4.1.11，保留原业务检查器与共享 Schema，主 CI 增加运行依赖审计门禁。
- 增加 executor-invoke-v1 结构化检查入口，复用本包原执行器并保留旧五操作。
- 完整参数 Schema、任务准入和路径边界校验；共享快照来源及离线防漂移门禁。
- 更新独立维护、Harness 兼容与持续验收说明。

- 公开协议新增 `executor-invoke-v1` 与结构化 `execute`；Kit 在包内维护 validate 参数映射，复用原 CLI 和同 runId 回执，无兄弟包或 Harness 运行时依赖。
- 执行前核对当前项目有效计划、动作许可、目标范围和参数 Schema；解释、缺口、过期、禁用与越界请求不启动检查。业务检查失败保留真实非零退出与验证状态，`ok=true` 不代表通过。
- 协议入口异步等待原检查器，复用公共输出预算与进程树取消；增加真实 CLI 成功/违规、状态回查和拒绝零记录回归。

## [2.31.1] - 2026-10-11

- 修复 task 在版本漂移后旧顶层 status/ready 与嵌套 decision、notice、公开协议准入不一致；从校正后的记录生成旧字段，gap 始终 ready=false。
- task/route/explain/status 的旧顶层 ready 复用公开结果核心判定，并核对当前适用 scope；缺资产、歧义、未接入/移动项目、缺上下文或计划过期均不准入。
- 增加真实 CLI 和协议版本漂移、恢复后重判、缺口/范围/新鲜度回归；ready 不证明宿主读取、代码执行或业务验证通过。

## [2.31.0] - 2026-10-11

- 页面生成泛词必须具备 PC 页面对象或目标证据；诗歌、图片与纯后端请求不触发页面生成。
- validate 支持页面 index.vue 精确归属，保留请求目标与扫描目录；任意组件文件拒绝且失败回执如实。
- 解释、方案/步骤、背景引用与禁止检查的动作判定收敛；任务意图仍不授予业务写入权限。
- notice 与 result.integration 暴露实际版本对齐，漂移返回 gap/ready=false；只读任务输入变化需重新判定，修改任务允许同 runId 复扫。
- 本包外部依赖的只读证据核实身份与真实边界，累计快照预算和 Schema 同步，保持零兄弟包/Harness 运行时依赖。


## [2.30.0] - 2026-10-11

- 区分当前请求、否定动作与历史引用，增加动作模式；解释/规划不自动检查，意图不作为业务写入授权。
- 公开协议保持 v1 和原有字段，增加带 Schema 的 result.integration、规则身份与包自有只读执行器目录。
- 编辑器 gateway 展示真实动作与规则回执；补充独立包语料、统一契约和执行边界回归，无兄弟包/Harness 依赖。
- validate/validate-page 显式目标与命令参数校验；触发词迁至机器事实并同步人读注册表。


## [2.29.0] - 2026-10-11

- 任务路由前校验目标项目自身接入与平台；未接入/移动端零规则零任务写入，不继承父安装。
- 最近项目边界与跨项目拆分、独立包禁用、严格范围Schema、notice/doctor/status范围与过期证据。
- 原生及编辑器入口收窄适用描述；补充单包、移动端、开源未接入、工作区、异常配置和Maven模块回归。

## [2.28.0] - 2026-10-09

- 统一可见 notice（包版本/判定/技能或基础约束/规则/目标/runId/待检查项）、开始与收尾提示、规范与执行器版本漂移诊断；保持单包使用与宿主证据未验证口径。
- 任务规范映射改为 task-map 单源，按 Skill/表单/状态管理精确加载；Git 和同步操作约束独立。

## [2.27.0] - 2026-10-09

- 前端注释职责由 kit 独立提供，03-comments 与 page-codegen/code-fix/convention-audit 引用闭环。
- K22 文件头结构检查兼容插件头和简短说明，识别空值/占位，覆盖页面 Vue/TS/SCSS，避免字符串与普通业务措辞误报。
- scenario codegen/runtime 全轨生成基于事实的职责头；不猜测菜单或业务联动，不伪造作者与日期。
- 保留已有安装所有权/迁移护栏，不自动升级项目；UI 不新增注释规则。

## [2.26.0] - 2026-10-08

### 公开集成协议

- 新增 describe/request 统一信封的公开集成协议：外部宿主与适配器通过稳定信封获取能力清单、路由语料与判定结果，只依赖公开入口，不耦合包内部实现。
- 修复复验发现的协议缺陷，补齐能力清单、路由语料与混合版本（新旧包共存）验证。

### 安装迁移事务化

- 迁移改为事务化执行：字节级备份、失败自动回滚；project 参数区分缺值与未传参并完成边界收口。
- 第三轮 Schema 对齐存量迁移并重建执行闭环。

### 一致性

- conformance 升级矩阵固化 npm 基线（kit 2.25.0 起）为桥接升级起点；bd 闭环断言接受 stale 真实语义。

## [2.25.0] - 2026-10-07

### 任务可观测与宿主入口

- 新增 task/route/explain/status/doctor-host CLI 与 5 个 MCP 工具，确定性区分匹配、基础规范、歧义、能力/资产缺口、不适用和缺上下文。route/explain 只读，task 只登记计划，不把模型声明作为执行证据。
- 真实 CLI/MCP/Vite 调用记录独立执行/验证状态、实际检查文件、规则/配置快照、未运行检查与过期证据；同一任务跨已安装适用包复用 runId，仍可独立使用。
- 安装本包独有 `.agents/skills/wl-skills-kit/SKILL.md` 原生薄入口，按需读取 canonical Skill，保留既有贡献归属及用户修改规则。宿主发现/读取静态诊断始终未验证。
- 修复 Vite `apply: all` 导致 serve/build 未运行的问题；实际 Vite 回归覆盖启动、构建、AST 不可用、零页面与热更新去抖。插件只证明 AST 范围，完整 validate 与类型检查另行执行。

## [2.24.2] - 2026-10-07

### 单一 BaseForm 与公开校验适配

- 新增可按需落盘一次的 useBaseForm：通过平台字段的公开挂载钩子连接 Element Plus 原生表单上下文，补齐整表、单字段、清除和重置校验接口，继续使用现有 BaseForm。
- 独立表单模板取消页面外层 el-form 和组件引用胶水；验证库提供规则，原生表单负责错误展示、触发时机及必填标记，不读取私有 $refs。
- 保留既有字段回调、全局布局尺寸、多实例隔离；动态字段与页面卸载释放上下文，缺失原生容器时明确报告契约错误。
- 规则明确适配器的实际宿主前提，继续兼容有效历史写法，不增加风格门禁；新增真实 Vue 3.2 生命周期测试，并对照实际 Vue 3.2.47 宿主的 13 字段、三档尺寸和 105 组校验结果。

## [2.24.1] - 2026-10-07

### 扁平页面范式与升级指引

- 补齐已合入的表单复用规则发布说明：三文件分工保持不变，独立表单优先使用现有 BaseForm，页面声明字段和业务流程，共用能力按需落到 composables 一次。
- 明确 Vue 3.2 宿主引用兼容和历史校验兼容模板的使用范围；新表单直接使用验证库标准规则，推荐经过验证的 3.4.2，继续兼容 3.4.1。
- 归纳必须生成中文注释的入口职责、关键动作、字段联动、特殊校验及兼容边界；有效存量写法不因注释格式或架构风格新增硬门禁。
- 同步 README、版本历史及全部版本标识，保留 2.24.0 的独立能力、公共契约和安装贡献保护；本补丁不变更 CLI 或 MCP 运行行为。

## [2.24.0] - 2026-10-07

### 独立能力与公共契约

- 新增机读能力边界 `lib/capabilities.json`，明确 CLI、安装器与 MCP 独立使用；页面产物继续遵循项目显式声明的 UI runtime 与业务组件依赖。
- 同步公共 API 契约 Schema，明确需求规格、实际实现镜像与交接契约的职责；显式未知协议版本拒绝处理，契约省略版本时仍兼容 `1.0`。

### 安装贡献保护

- AGENTS、CLAUDE、Copilot 及单文件编辑器入口只维护本包 marker 区块，更新与清理保留区块外的原始字节、其他包贡献和预存空文件；旧整文件仅按 manifest 哈希证明迁移。
- 编辑器规则使用 `wl-skills-kit` 独有文件名，兼容 `.clinerules` 文件/目录迁移；预存相同内容仅引用，`--force` 不抢占外来文件或同名配置项。
- 共享 MCP/JSONC 按具体键与已安装内容维护，保留外来键、注释和本地修改；Kilo 指令数组精确增删本包字符串，保留用户指令、重复值与排版。
- 安装前统一检查全部目标路径形态；共享文件和清单以同目录临时文件原子替换，写入失败保留原文件字节与权限。此保证限于单文件，不承诺跨文件安装回滚。
- 增加真实 CLI 组合、旧版本迁移、字节保持、原子写入故障与未知协议回归。

## [2.23.0] - 2026-10-06

### 实现驱动的领域镜像

- 新增 `template mirror`：从实际实现保留定义、模板绑定、源码证据及依赖，可用 `--bundle` 导出本地源码闭包。提取不执行业务模块。
- 自动导入组件通过 `GlobalComponents` 声明递归留存实际使用的源码与样式；显式导入优先，保留声明编译证据，未使用组件不展开。声明冲突或源码缺失明确记录为未解析引用。
- `role: mirror` 仅作领域知识留存；M1 对过期镜像给出重新提取提示，不执行 S1~S7 或 W1 反向门禁。旧需求规格和显式 scenario 生成链保持兼容。
- 新页面规范以 data.ts 为业务定义事实源，取消普通页面强制 JSON/scenario 化。真实代码的类型、冗余、复杂度与接口验证继续保留。
- 约定项目、kit 与独立领域镜像库的职责，以及稳定身份、协议/包版本、来源证据和隔离还原入库验证；无页面定义时，接口标题的文档后缀不混入镜像页面名。

### 模板与兼容规则

### 模板复用

- 新列表推荐字段数组与平铺业务函数，按需复用模板中的 `usePageQuery` 和 `useBaseTable`；保留 BaseTable 与已有类式查询，公共层不绑定炼钢业务。
- 普通页面无需为了模板强制维护 scenario JSON；显式 scenario 和带 scenarioRef 的页面保留原有确定性编译、提取与漂移验证。

### 兼容性与质量门禁

- 接受本页定义、组合函数和有效的存量组件写法；架构、放置及风格差异只建议改进，静态解析不确定性不再当作业务缺失。
- 列预设追踪项目内静态导入，支持 composables 间接调用；保留稳定 CID，不强制重生成。
- 无用变量/组件、空动作、超标复杂度和明确字段/字典/API 契约错误继续阻断，类型检查增加未使用局部变量与参数检查。
- 三文件、扁平业务、必要复用及中文注释/提交约定同步到规范和技能；校验缓存版本更新以清理旧结论。


## [2.22.2] - 2026-10-01

### Fixed

- 提交前校验在 Git 状态不可读取时阻断；纳入暂存的 JSON 契约和文件删除，区分完整删除页面与只删 `index.vue`，并拒绝读取相关未暂存或未跟踪的页面、场景、样式及 mock 输入。无法解析的 `page-spec.json` 改为 S0 error。
- MCP 页面校验复用 CLI 规则与结果，支持问题列表分页；`validate --json` 输出机器可读摘要，避免两套规则漂移。
- Mock 端点按完整路径匹配，忽略注释和动态模板；`mockPolicy=disabled` 不读取 mock 文件。
- 场景渲染先预检和暂存全部文件，写入失败时回滚；Blueprint、项目快照和 W1 场景读取拒绝符号链接越界。
- 快照复用已读取的页面文件，MCP 默认最多返回 40 页；发布工作流只跑一次完整门禁，手工 `npm publish` 仍执行发布前门禁。
- 版本同步脚本按本地日期更新架构文档，避免中国时区发版时写成前一天。

## [2.22.1] - 2026-09-30

### Fixed

- 限制 `mock-clean`、`clean` 与 `scenario` 的文件操作在项目内，拒绝路径穿越和指向项目外的符号链接；清理时保留被本地修改的受管文件及其清单记录。
- `scenario render` 对已有且内容不同的文件要求显式 `--force`，覆盖前备份；`extract` 和 `from-spec` 也要求显式确认覆盖。
- 提交前校验拒绝同一文件同时存在暂存与未暂存修改，避免工作区内容代替待提交内容通过校验；严格校验中 AST 或类型检查不可用时直接报错。
- 长任务持有的写锁不会因超过陈旧时限而被其他进程移除；MCP 写工具串行执行，数值参数按声明上下界校验，网关响应大小受限。
- AST 缓存加入规则依赖和包版本指纹；页面目录只扫描一次；命令行选项值不再被误当成位置参数。

## [2.22.0] - 2026-09-24

### Added

- `page-spec.features.acceptance` 新增业务验收契约：查询上下键、默认日期、长文本完整显示、业务去重、selected-only 批量操作及鉴权/查询/写后回查验证矩阵。
- 新增 `docs/business-closure-playbook.md`，归纳字段长度、软删除与分页 Profile、直观错误提示、测试身份、受控数据清理和冻结制品哈希等跨层闭环。
- 新增业务验收回归测试，锁定不存在字段、通用唯一键提示、whole-group 批量范围、缺少别名来源和查询三态不完整等失败路径。

### Changed

- `prototype-scan`、`spec-doc-parse`、`business-doc-extract`、`api-contract` 与 `page-codegen` 统一消费 acceptance；截图、IPO 和口述中的业务规则必须先结构化，再进入生成与验收。
- 去重校验必须覆盖新增和修改、当前有效数据及更新排除自身；合并/统合只能校验请求选中的记录。

### Fixed

- 防止生成页面遗漏炉号上下键、默认日期、完整文本显示或检索条件，避免只改标签却未打通请求参数和服务端查询。
- 防止技术化“业务唯一键”提示、前后端分页上限不一致和无租户测试账号造成的伪缺陷进入验收结论。

## [2.21.0] - 2026-09-16

### Added

- `version:verify` 新增 MCP Tool 数量一致性门禁（README / package.json description ↔ `mcp/registry.js` TOOLS）与编码规范条数门禁（↔ `standards/*.md` 实际数量），计数漂移在发版前拦截；`sync-version` 移除陈旧回落值 19，registry 加载失败改为硬失败。
- MCP `wls_audit_report_push` 纳入生产环境闸门：检测到生产环境（含 `prd` 变体）且未显式 `allowProductionWrites: true` 时阻断审计内容外发，与后端写工具共用 write-guard 语义。
- write-guard 生产识别扩充：环境名 `prd`/`PRD` 与网关 URL `prd` 变体（如 `api-prd.internal`）不再漏判。

### Changed

- **CLI 重引擎按命令懒加载**：`validate` / `fix` / `contract` / `standard-env` / `component` / `template` / `snapshot` / `scenario` / `init` / `update` 进入对应命令时才装载 AST、page-spec、scenario、Blueprint 等引擎链；`--version` / `--help` / `check` / `clean` / `diff` / `export` / `mock-clean` / `doctor-ui` 等轻命令零引擎加载成本。
- `lib/api-contract` 默认 Delivery Profile 改为首次使用时读取（保持 `DEFAULT_PROFILE` 导出兼容），require 本模块不再伴随同步磁盘 IO。
- lint-staged 补覆盖 `mcp/**/*.js`（此前 MCP 层不进 pre-commit 检查）。

### Fixed

- **K18 逐页重复读盘**：表单校验依赖探测（项目 package.json + 安装版本）按项目根 memoize，N 页项目每轮 validate 少约 2N 次同步读盘。
- **validate 每页 page-spec.json 双读**：`alignPage` 返回已读取的 spec（新增 `spec` 字段，增量兼容），W1 漂移核对直接复用，单页少一次读盘。
- `ast-rules#walkDir` 改用 `readdirSync(withFileTypes)`，消除逐条目 `statSync` 系统调用；symlink 跟随语义与旧实现保持一致。
- 扫描目标目录不存在时不再写 validate 缓存，修复 `tests/nonexistent-dir-xyz/.wl-skills-cache/` 残留目录（测试补充断言锁定）。

## [2.19.1 ~ 2.20.4] - 2026-08-24 ~ 2026-09-16（补录定版）

> 此前这些条目沉淀在 Unreleased 区未定版归档，随 2.21.0 一并补录；内容均已随 2.19.1 ~ 2.20.4 发布。

### Fixed

- 新增 K21 Tabs 分栏表格高度链门禁：`el-tabs + jh-drag-row/col + AG Grid` 页面缺少任一级 `height/min-height/flex` 传递时直接阻断，避免接口有数据但表格因零高度空白。
- AST 样式分析补齐 Vue SFC `<style>` 及其递归 `@import/@use`；`validate --pre-commit` 可从 SFC 引入的共享 SCSS 反查受影响页面。
- 修复项目交付 Profile 只在首次 `update --force` 保留、后续更新又被通用模板覆盖的状态丢失问题；现有项目 Profile 始终作为项目事实源保留，`diff` 也单独列入“本地保留”而不再误称“update 会覆盖”。
- 新增 K20 长工作台滚动所有权门禁：当 `app-page-container` 内存在多个固定高度 `BaseTable` 且未使用 `jh-drag-row/col` 分栏时，根容器缺少 `overflow:auto/scroll` 将阻断，防止工作区裁切后页面下部不可达。
- K20 会递归解析 `index.scss` 的相对路径与 `@/` 本地共享 SCSS；validate 缓存纳入样式内容，`validate --pre-commit` 纳入 `.scss` 并可从仅暂存的共享样式反查受影响页面。
- 菜单同步不再自动生成页面 `permission`，写入后自动回查当前用户权限树并报告不可见项；菜单更新改用 `PUT /system/menu/update`，避免误走新增接口。
- 角色菜单授权自动解析并提交必填 `domainId`；可授权菜单接口异常时回退完整域菜单树。菜单计划哈希仅采集稳定结构字段，避免用户态字段和树顺序变化造成误报过期。

- **scenario 渲染页面查询区单列堆叠修复**：编译器此前省略 `BaseQuery :columns`（忠实复刻 TPL），部分项目 BaseQuery 缺省时按单列渲染，导致查询字段垂直堆叠。现在所有 codegen 轨 pattern 的 BaseQuery 均显式发射 `:columns`（scenario 新增可选 `queryColumns` 字段，4~9，缺省 4；超出枚举校验阻断），提取器同步从 index.vue 的 BaseQuery 块回捞该字段保证往返定点；record-form 的 `:columns="3"`（超出文档枚举）同步修正。

### Added

- **wl-scenario 场景模板体系（JSON 事实源 + 双轨确定性渲染）**：领域场景的"结构 + 展示方式"以 `wl-scenario` JSON 呈现，实现由 kit 编译器确定性生成，AI 零自由度。新增 `contracts/wl-scenario-template.schema.json`（契约）、`templates/patterns.json`（模式注册表，9 种 pattern 双轨登记）、场景库 `templates/scenarios/`（universal/list + produce/workstation-record 种子）。runtime 轨（workstation）产出 definition.ts + 10 行薄壳，`features.definitionSource` 走既有委托链校验，渲染器由项目提供（`requires.renderer` 前置检查，缺失阻断并建议降级）。
- **codegen 轨 pattern 全量实现（6 个）**：`list`、`master-detail`（jh-drag-row 上下分栏 + createBottomPage + 双击主行加载从表，v1 限单从表）、`tree-list`（jh-drag-col + C_Tree + loadTree + 树节点过滤，需 treeResource）、`record-form`（composable 无分页实绩页：主键查询回填 + c_spliterTitle 分区表单 + 明细表，需显式 getByKey/saveOrUpdate + features.responseMapping）、`form-route`（平铺分区变体 FLAT_DETAIL：路由 query.id 编辑 + 保存/取消 + 字段 ≥10 混合必填时自动发射 useFormRequiredOnly 只看必填切换）、`change-history`（双栏时间线 + useChangeHistory composable + loadDiffData 差异比对，需 requires.components[0] 业务 Tabs 组件，产物不依赖 cid）。发射器集中在 `lib/scenario-compiler.js` 与 `lib/scenario-emitters-extra.js`，与 v2.18.3 更新后的 universal TPL canonical 形态对齐（`.list-page__pager` 分页容器、操作列 width 140、`size="small"`）；非列表分页页面（record-form/form-route/change-history）的 page-spec 投影不含 query/columns（S1~S5 列表比对不适用，结构真值由 W1 字节级防漂移兜底）；分区表单经 `@wl-scenario-section` 标记、从表经 `@wl-scenario-subtable` 标记字节级往返。
- **CLI `wl-skills scenario validate/render/extract/verify/from-spec`**：validate 结构校验（handler/extensions 禁 import/export 含动态、runtime 轨限标准动作防 eval、pattern 前置校验）；render 默认预览 `--confirm` 落盘并自动写入 `scenarioRef`；extract 从存量页面确定性提取（旧形态 `operations:` 写法 / 无 cid 页面兼容，产物 canonical 升级）；verify 重编译逐字节比对防漂移；from-spec 把 page-spec 零手写引导为 scenario JSON（业务 onClick 不猜测，TODO stub + notes 提示；未登记 mode 显式报错）。
- **validate 内置 W1 防漂移**：遇带 scenarioRef 的 page-spec 自动重编译并逐字节核对——手改产物在提交/CI 阶段即被拦截；与 v2.18.4 的 validate 缓存共存（scenarioRef 页面不缓存跳过）。
- **性能/算力量化基准（可复现）**：`scripts/benchmark-scenario.js`——单页 render 0.4~1ms（p95 < 2ms）、批量 20 页 ≈ 8ms、模型 token 恒为 0（对比 AI 主流程每页输入上下文 ≈ 1.9~2.0 万 token【SKILL+TPL+standards+references 仓库实测】+ 输出 ≈ 3.4~3.7 千 token）；Token 估算方法 disclosed（ASCII/4 + CJK×1.2）；`tests/scenario-benchmark.test.js` 锁定量级阈值。
- **往返等价性机器证明**（`tests/scenario-roundtrip.test.js` 49 用例 + CLI/from-spec/benchmark 26 用例）：全部已实现 pattern `extract(render(doc))` 定点，`data.ts / index.vue / index.scss / page-spec.json` 字节级一致；extensions 逐字回捞；真实存量样例（sale/demo 内贸订单）提取保真 + 编译产物对同一 spec S1~S5+D3 零偏差。
- `page-codegen` 新增确定性渲染前置层参考 `references/scenario-templates.md` 并注册进场景化规则表；`docs/scenario-template.md` 契约速览、`docs/page-spec-schema.md` 补 scenario 超集关系说明。

### Changed

- **template-extract 两阶段流水线口径**：与 v2.19.0 的 Page Blueprint 检索体系融合——检索发现阶段用 `wl-skills snapshot` / `template search`（低 token 蓝图），沉淀落盘阶段用 `wl-skills scenario extract`（wl-scenario JSON，唯一落盘产物口径）。文档链路同步：`copilot-instructions-full.md` 调度规则新增"确定性渲染优先 + 产物禁手改"强制约定；`_pipeline.md` 加确定性捷径分支；`templates/_index.md` 新增"确定性渲染状态"章节（含 TPL 退役判据）；`kit-internal/architecture.md` 新增 ADR-011；`kit-internal/rule-coverage.md` 登记 scenario 契约/W1 防漂移/往返/性能四行执行器；`guides/usage.md` 新增"确定性页面生成"章节；`_registry.md` template-extract 触发词补"提取场景"。

## [2.19.0] - 2026-08-24

### Added

- 增量 validate 缓存、`wls_project_snapshot` 项目快照和 Page Blueprint JSON 提取/校验能力，优先让 AI 消费页面结构事实，减少逐页源码上下文和 token 消耗。
- 快照按页面隔离异常，单页结构损坏时返回 `failedCount/errors`，不阻断其他页面；蓝图默认脱敏真实字段、接口地址和字典编码，并用 fingerprint 防止内容漂移。
- `page-codegen` 新增按钮尺寸生成契约与全模板回归测试：直接 `el-button` / `ElButton` 与 `BaseToolbar` 默认显式生成 `size="small"`；显式其他或动态尺寸保持原意。

### Changed

- MCP 工具总数更新为 29；`wls_template_extract` 只有显式 `confirmWrite=true` 才生成本地文件，新增 Blueprint 检索、差异比较和脱敏门禁，风险矩阵与安装流程同步登记缓存目录。
- 版本同步自动化接线：`package.json` 补上缺失的 `npm version` 生命周期钩子（`"version": "node scripts/sync-version.js"`）。此后 `npm version patch|minor|major` 会同步 README、架构文档、CLI 和发布描述。

### Fixed

- 修复 `scripts/sync-version.js` 被误覆盖的事故（b9bbda7 曾以简化重写替换既有实现，丢失 headers 同步与 Skill/MCP 数量统计逻辑）；已从 0de303b 完整恢复原实现。

## [2.18.4] - 2026-08-24

### Added

- CLI 新增 `--version` / `-v` 纯版本查询，并禁止与其他命令混用。
- Skill 注册表与编辑器原生适配器统一为单一事实源；新增注册表、规则覆盖和版本漂移门禁。
- MCP HTTP 客户端复用有界 keep-alive 连接，并遵守后端 `Retry-After`。

### Fixed

- `validate` 缓存页面 `data.ts` 内容并按定义校验脚本去重，减少重复 I/O 与进程启动。
- 修复 K12 硬编码 URL 检测因清理字符串导致的漏检；现在忽略注释示例、检测真实字符串字面量。
- 修正 K19、Skill 数量及规则范围在文档、注册表和发布描述中的漂移。

## [2.18.3] - 2026-08-22

### Added

- `page-codegen` 增加 wl-skills-ui 生成闭环：输入控件间距与 placeholder、数字框 controls、分页器容器、操作列固定/宽度/图标语义及状态 Tag 规范。
- 列表和表单模板同步生成 `.list-page__pager`、合理操作列宽度、`size="small"` 与标准 placeholder，并新增闭环回归测试。

## [2.18.2] - 2026-08-15

### Fixed

- **pre-commit 共享模块误报根治**：`validate --pre-commit` 遇到仅 staged `src/views` 下无 `index.vue` 目录（共享模块/definitions/运行时工具）的提交时，此前误报"未发现包含 index.vue 的页面目录"并以 exit 1 阻断（只能 `--no-verify` 绕过）。根因是"staged 相关性判定"（宽口径：位于 src/views 即相关）与"页面选择"（窄口径：仅页面目录内文件）不对称——相关性判定现与可选范围严格对齐（页面目录 / 页面契约 / definitionValidators 登记目录三者为可校验），不可校验的 staged 变更跳过页面检测并提示登记方式；全量 validate（pre-push/CI）语义不变。附 3 个端到端回归测试（仅共享跳过 / 混合 staged 正常校验页面 / 全量无页面仍报错）。
- `docs/validate-exempt.md` 新增"共享模块 / 非页面代码"章节：默认跳过行为与 `definitionValidators` 深度校验登记两种方式的适用说明。

## [2.18.1] - 2026-08-15

### Fixed

- 文档债务清偿：README 版本亮点历史条目标号修正（v2.16.7/2.16.8 内容此前被误挂在更高版本标签下），补齐 v2.17.0 / v2.18.0 真实亮点条目。
- `guides/architecture.md` 版本表补齐 2.16.7–2.18.0 演进记录；`当前版本` 行同步真实版本与日期（此前停留在 2026-08-12）。

## [2.18.0] - 2026-08-15

### Changed

- **规则编号命名空间与 wl-skills-ui 解耦**：kit 全部规则编号由 `R1~R19` 改为 `K1~K19`（K=Kit），与 wl-skills-ui scanner 的 `R001~R040` 编号空间彻底区分，混合报告/跨包沟通不再歧义。涉及 `lib/ast-rules.js`、`lib/page-spec.js`、`bin/wl-skills.js`、4 个测试文件与 standards/skills 文档（34 处）。
- **存量项目零改动兼容**：`wl-skills:ignore` 行内标记与 `.wl-skills-validate.json` 配置豁免**同时接受旧 R 前缀与新 K 前缀**（同号等价，旧 `R3` ≡ 新 `K3`，大小写不敏感），已有豁免配置无需任何修改。

### Added

- K/R 别名兼容回归测试（3 用例）：行内标记双向命中、旧 R 前缀配置豁免新 K 编号、源码防回流守门（字符串字面量不得再出现旧 R 前缀）。
- `docs/legacy-migration-lessons.md` 交叉引用 wl-skills-ui 的存量改造十条沉淀（两包规范互相索引）。

### Fixed

- 仓库卫生：删除 Windows 重定向残留文件 `nul`；`AI工作流演进与多智能体协作交流文档.md` 从根目录移入 `docs/`。

## [2.17.0] - 2026-08-15

- 新增 **status-column-audit 技能**（`.wl-skills/skills/core/status-column-audit/`）：存量列表页「字典列纯文本 → 文案语义自动判色 Tag」全流程固化，来源 wl-ui-ep 存量改造实战验证。
  - 审计：扫描 `formatter: (row) => xDict.fmt(row.x)` 与别名写法，按列 label 语义分级（P1 状态/类型类 / P2 中性 / P5 `logicType:"dict"` 配置列）输出报告。
  - `--fix` 自动转换 P1（可 `--all` 全转）：转换目标 `dictAutoTag(dictRef, value, fieldName)`，自动补 import、清理无引用 formatter、括号平衡 sanity；dict/字段取自 const 定义（无歧义源），误转换最多"没变化"（中性纯文本兜底），零风险。
  - `--init-bridge` 一键生成本地桥接 `src/utils/dict-auto-tag.ts`（桥接 `@agile-team/wl-skills-ui >= 1.10.0` 的 `renderAutoTagByLabel`，适配各项目 dictRef 体系）。
  - 参数：`--dir` 扫描目录 / `--call` 目标调用名 / `--import` 桥接路径。

## [2.16.9] - 2026-08-12

- 新增 **K19 质量门禁**（时称 R19）：弹窗内 AG Grid 必须用 `v-if` 延迟挂载，防止 AG Grid 在弹窗动画期间初始化导致零高度渲染（有数据但不显示行）。
- AST 自动检测：`jh-dialog`/`el-dialog` 内含 `render-type="agGrid"` 但无 `v-if` 包裹时报 error。
- AGGrid/README.md 追加"弹窗内使用 AG Grid"完整规范（根因分析 + 正确/错误写法 + 最佳实践）。
- standards/12-base-table.md 追加该标准章节。
- convention-audit/SKILL.md 审计清单新增弹窗 AG Grid v-if 检测项。

## [2.16.8] - 2026-08-12

- 修复 `validate --pre-commit` 对纯文档、规则快照和依赖升级提交的误拦截：无 staged 页面、页面契约或集中定义时明确跳过成功。
- 新增真实 Git staged 回归测试，业务页面变更仍由原门禁检查。

## [2.16.7] - 2026-08-12

- 修复 `update --force` 覆盖项目定制 delivery profile 的问题；显式项目口径现在始终优先于通用基线。
- 增加 CLI 回归测试，覆盖 `deleteById` query 参数等项目级运输契约。

## [2.16.6] - 2026-08-12

### Added

- 新增 `features.lookupFlows` 可选交互契约，显式描述进阶查询的触发动作、机器 API 操作、打开刷新、取消隔离、单/多选及来源字段到目标字段的回填锁定。
- 新增 S7 确定性门禁：查询操作必须唯一存在，响应模型字段必须覆盖回填来源，新增/更新模型必须覆盖回填目标。

### Changed

- 未声明 `lookupFlows` 的存量页面保持原行为；不按按钮文字、页面名、业务字段名或接口方法猜测交互语义。

## [2.16.5] - 2026-08-10

### Added

- 新增 D3 字典字段绑定门禁：当 `page-spec.json` 显式声明 `dict/dictCode` 时，逐字段核对 `queryDef/columnsDef` 中的 `dict/dictCode/logicValue`，缺失或错绑均给出确定性错误。
- 集中定义页面缺少 `definitionValidators` 时统一给出 D3 语义未闭合提示，`--strict` 模式阻断发布。

### Changed

- 字典校验坚持契约驱动，不按字段名、标签或业务状态猜测字典，不把业务状态自动归入通用是否字典。
- 更新字典契约、page-spec、项目豁免与架构文档，明确共享 definitions 的校验职责和低误报边界。

## [2.16.4] - 2026-08-09

### Changed

- “仅必填”能力从 `c_formModal` 扩展为统一表单能力：页面 `BaseForm`、`c_formSections`、多 Tab 子表单共享 `useFormRequiredOnly`，仅混合必填/非必填的大表单显示切换，隐藏字段同步清理校验且不丢数据。
- R17 扩展到弹窗、独立页面和分区表单，并按每个实际绑定逐项判断；F6 继续只处理可安全机械补齐的弹窗 prop，不自动改写页面结构。
- R18 增加 `@robot-admin/form-validate` 3.4.1+ 版本范围检查；非标准范围明确提示人工确认，kit 自身仍不依赖该校验库。

### Fixed

- 修正独立页面模板只有切换状态、缺少子表单过滤与校验清理实现的问题。
- 修正全必填表单仍显示无效开关，以及单个已开启弹窗掩盖同页其他大表单检查的问题。

## [2.16.3] - 2026-08-09

### Added

- 新增 Kilo Code 原生适配：生成 `.kilo/skills/<skill>/SKILL.md` 薄入口和项目规则，确保 GLM 等模型能稳定发现 12 个 Skill。
- 新增 R18 表单校验库检查：识别缺失依赖、废弃拆包、Naive API 误用及通用规则重复手写。
- 新增 `@robot-admin/form-validate` 3.4.1+ 生成规范、场景参考、模板和组件示例，支持 Element 实时校验与 RuleSpec 提交/批量校验共用。

### Changed

- Kilo 项目配置支持根目录 `kilo.jsonc` / `kilo.json` 与 `.kilo/kilo.jsonc`，无损保留注释、provider、团队指令和既有 MCP。
- MCP 23 个 Tool 改为逐项唯一风险画像，并强化协议版本协商、根参数校验和结构化输出。
- 抽离编辑器适配、表单字段分析、校验库检测和共享 JSONC 配置模块，保持复杂度门禁为 10、ESLint 零 warning。
- 统一本地写入授权与后端 `query → planHash → confirm → recheck` 写入边界，移除重复确认和冲突说明。

### Fixed

- 修正查询钩子响应式参数、表单必填切换识别与安全修复幂等边界。
- 移除 CLI-only 包的默认 `main` 入口，补齐 Kilo/GLM 配置合并和 MCP 非法参数防崩溃回归。
- 升级存在安全公告的 `nanoid`、`postcss` 传递依赖，并补充 `jsonc-parser` 以安全编辑注释配置。

## [2.16.2] - 2026-08-08

### Added

- R17 规则：扫描表单字段 ≥10 且混合必填 → 提示开启 `show-required-toggle`（`wl-skills validate` 自动检测）。
- F6 安全修复：`wl-skills fix` 幂等补 `show-required-toggle`（确认后执行，重复运行不叠加）。
- `TPL-DETAIL-TABS` 模板默认加 `show-required-toggle`。
- `form-ui.md` 更新为 composable 推荐方案（旧 CSS `:has()` 方案标注废弃）。
- 8 个测试覆盖 R17 检测 + F6 修复 + 幂等 + 字段数判断。

### Changed

- `safe-fix.js` 支持 `enableFormToggle` 选项，按 data.ts 字段数智能判断是否触发 F6。
- 版本号同步 v2.16.2。

## [2.16.1] - 2026-08-08

### Added

- 新增 `useFormRequiredOnly` composable（`src/hooks/useFormRequiredOnly.ts`）：表单"仅必填"切换通用能力。纯 Vue 3 零平台依赖，过滤 items 控制渲染，切换不丢数据，隐藏非必填项时同步 clearValidate。12 个单元测试覆盖。
- `c_formModal` 新增 `showRequiredToggle` prop（默认 false，opt-in）：开启后表单上方显示"仅显示必填项"开关，适合大量表单场景快速填写提交。

### Changed

- `standards/11-form-validation.md` 补"仅必填切换"规范段。
- `c_formModal` README 补充 `showRequiredToggle` prop 说明和独立 composable 用法。

## [2.16.0] - 2026-08-05

### Added

- `.wl-skills-validate.json` 新增 `mockPolicy=disabled|optional|required`；默认 optional，无 Mock 项目静默通过，required 才对缺文件/缺端点执行阻断。
- `init/update --force` 对冲突文件逐项备份到 `.wl-skills/.state/backups/<timestamp>/`。

### Changed

- Mock 生成、依赖检查、共享工具安装和 validate 统一服从项目策略；团队禁止 Mock 时不生成、不安装、不检查。
- 页面模板移除“缺少主键即自动进入本地 Mock”的隐式分支；空白表单、变更履历、导入和详情占位均按项目策略生成，禁止 Mock 的项目直接走真实契约或显式报告阻断。
- GET/POST、载荷位置、默认页大小和上限的活动文档统一读取生效 Delivery Profile，包内 POST + 1/10/200 仅作无配置基线。

### Fixed

- `init/update` 改为全量预检后再写入；未显式 `--force` 的本地改动冲突保证零写入。
- 退役文件只在旧 manifest 证明本包拥有且内容未修改时清理，不再递归删除所有权不明的 `.github/skills|standards|guides|reports` 内容。
- reports 与其他生成器拥有的入口继续保留，manifest 记录实际保留内容，避免假漂移。

## [2.15.0] - 2026-08-04

### Added

- 项目 Delivery Profile 成为查询方法、载荷位置和分页口径的生效事实源；包内 `POST + current=1,size=10,maxSize=200` 仅作为无项目配置时的基线。
- page-spec 新增客户端/服务端上下文来源、列表生命周期和跨字段时间顺序声明，并与 API 契约做精确集合比较。
- R15 按生效 Profile 检查分页初值和上限；项目明确采用 GET、默认 20 或其他合理口径时仅报告覆盖，不再误判为失败。

### Fixed

- 查询字段不再机械继承数据库存储长度或数值约束；只有显式 `queryConstraints` 才进入查询控件校验。
- 标准列表模板关闭普通输入失焦自动查询，补齐首次加载、搜索/重置回第一页、保存刷新和删除末页回退。
- 约束来源不足时保持待补契约，不按字段名、客户、模块或业务域猜测规则。
- Windows 全量测试改用单 thread 顺序执行，避免大量同步 CLI 黑盒子进程触发 Vitest worker RPC 假失败。

## [2.14.3] - 2026-08-03

### 跨包组合安全

- `update --force` 识别并保留明确由 `@agile-team/wl-skills-ui` 生成的
  `.clinerules`、`AGENTS.md`、`CLAUDE.md` 等编辑器入口，不再互相覆盖。
- `.mcp.json`、Cursor、Kiro、VS Code 的共享 MCP 配置改为按 `mcpServers`
  合并；更新 kit 时保留 UI 包和项目自定义 server。
- `clean` 对共享 MCP 配置和外包生成的编辑器入口采取保护策略，避免误删
  其他工具仍在使用的配置。

## [2.14.2] - 2026-08-03

### 接入自检闭环

- `wl-skills check` 兼容包生成的
  `node node_modules/@agile-team/wl-skills-kit/bin/wl-skills.js validate --pre-commit`
  调用形式，不再把有效 Husky hook 误报为缺失。
- hook 检测忽略纯注释行，避免仅写说明但未真正执行校验时被误判为已接入。

## [2.14.1] - 2026-08-03

### 集中定义门禁精度

- 集中式页面通过 `features.definitionSource` 显式声明真实定义源，不再把
  “旧解析器无法读取薄适配器”误报为列、工具栏或操作列不一致。
- `.wl-skills-validate.json` 新增 `definitionValidators`，按共享定义源绑定
  项目 `package.json` 校验脚本；同一来源只执行一次，失败即阻断，且禁止递归调用
  `wl-skills validate`。
- 新增 `excludePagePaths`，显式排除微前端样式入口等位于 `src/views`、但不属于
  业务页面的入口文件；只接受安全的项目相对路径。
- 修正普通 `validate` 的退出语义：error 阻断，warn 仅提示；`--strict` 继续保持
  error/warn 全部阻断，与帮助文档和 pre-commit 行为一致。
- R14 优先保留业务源码类型错误并继续阻断；`node_modules` 依赖源码错误去重汇总为
  warning，避免第三方噪声占满 50 条上限、遮住真实项目问题。
- 错误信息明确区分“实现不一致”“集中定义仅验证委托链”“语义校验脚本失败”，
  不再用无法解析冒充真实业务偏差。

## [2.14.0] - 2026-08-01

### 高精度页面校验

- `page-spec` 识别显式 `features.definitionSource` 配置驱动页面，并静态验证
  `data.ts` 的 `pageDefinition` 导入/导出委托链，避免误报缺少
  `queryDef/columnsDef/toolbarDef/renderOps`。
- 新增共享字段边界契约校验：支持字符串长度/正则及数值范围/精度，严格模式
  要求 `constraintSource`，不根据字段名或标签猜测。
- API contract 与 page-spec 复用同一约束校验器，防止前后端规则漂移。
- 新增 S6：存在机器 API 契约时，确定性核对 page-spec 查询/展示/表单字段白名单、
  create 必填字段、固定上下文 query/create/update 闭环与多资源绑定；纯展示字段仅允许用
  `contractField:false` 精确豁免。
- 新增 R15：分页状态初值统一为 `current=1,size=10`，所有显式分页请求校验
  `current>=1`、`1<=size<=200`；后续页请求不会被误判，同时阻断 `size=1000` 伪装全量读取。
- 新增 R16：提示 Vue 页面直接 `structuredClone` 与向用户透出
  `error.message` 的运行时/可理解性风险。
- 统一交付 profile 固化分页默认值 1/10 与最大值 200，并写入机器 API 契约。

### 字典闭环

- D1 改为精确比对页面 `api.md` 与模块 `dicts.ts`，额外字典、明细或 sources
  漂移均阻断。
- 新增 D2，确定性校验 `dictCode/logicValue/useDictOpts/jh-select dict` 字面量
  引用均已登记；不按 `status/type/flag` 等名称推断字典，避免误判。

## [2.13.9] - 2026-07-28

### 页面生成与验证

- 修正标准列表页模板中“新增”按钮误带 `plain: true` 的问题，创建类主按钮统一输出为客户主题 `primary` 填充样式。
- page-spec S3 同时校验工具栏按钮的颜色与 `plain` 填充形态；新增/新建/添加/创建类主按钮若不是 `primary` 填充样式，按 error 阻断。
- 列表、主从和树形列表模板为普通文本列补齐 `showOverflowTooltip: true`，列宽不足时显示省略号并在悬停时展示完整内容。
- page-codegen 规范明确排除 selection/index/操作列、自定义 Tag 渲染列以及换行列，避免长文本规则机械影响业务交互。

## [2.13.8] - 2026-07-25

### 字典同步兼容性

- `wls_dict_query` 联合查询字典树、空业务模块与全局业务模块，支持按模块编码过滤、系统模块冲突诊断，并返回脱敏目标网关与 `sysAppNo`。
- 模块、字典和明细父 ID 增加强校验，禁止 `moduleId/dictId` 为空时继续写入。
- 新增 `DICT_MODULE_SYSTEM_CONFLICT`、`DICT_MODULE_HIDDEN_CONFLICT` 等结构化失败码；后端报告已存在但查询不可见时，不再让模型盲重试或猜测历史 ID。
- 业务模块与系统模块列表支持安全分页读取，避免超过单页上限后误判不存在。
- MCP 后端客户端支持可配置业务页面上下文头、中文头值自动编码，并防止覆盖鉴权、应用和追踪头。
- 支持通过 `WL_SKILLS_TOKEN` 临时注入 token，避免自动化发布或同步场景把凭据写入本地配置。

### 文档与验证

- 补充网关显式端口/环境前缀、`dict.headers`、隐藏历史记录冲突和弱模型处理剧本。
- 新增空模块复用、缺失 ID、系统模块占用、不可见历史冲突与自定义请求头回归测试。
- README 的 MCP Tool 数量修正为实际的 23 个。

## [2.13.7] - 2026-07-23

### 变更

- 标准列表页模板固化“查询区 → 工具栏 → 列表标题 → 表格 → 分页器”顺序；按钮组必须在列表标题上方独占一行并左对齐。

## [2.13.3] - 2026-07-21

### 新增

- 标准业务组件目录扩展为 7 个有效 `local/global` 组件，支持 `component ensure --all` 一次预览并落盘全部组件。
- 新增 C4 项目实现提醒：页面生成前读取项目组件的真实 Props、Events 与 Expose。

### 变更

- 组件治理改为项目真实实现优先：已有同名有效组件或落盘后继续打磨均直接复用；已有目录缺入口时仅补齐缺失文件，任何项目文件都不覆盖。
- 组件目录标记为过渡期快照；平台能力优先，项目成熟实现经评审后人工反馈，规模稳定后可提取独立业务组件库。
- `c_formSections`、`c_spliterTitle`、`C_Tree` 等组件补齐真实运行依赖声明，全量落盘继续受 `planHash` 与跨进程锁保护。

### 移除

- `C_RightToolbar` 因引用缺失的 `old-version`、无有效项目使用且与平台工具栏能力重叠，退出目录与发布包；统一使用 `BaseToolbar` 或项目平台等价组件。
- `C_SvgIcon` 因会引入额外 `@jhlc/common-resource` 依赖退出分发；保留各项目已有 SVG 能力，有明确复用需求时再独立封装。

## [2.13.2] - 2026-07-21

### 新增

- 新增标准业务组件目录与 `component list/check/ensure`，按页面实际引用或指定清单落盘到项目 `src/components`。
- 新增预览 `planHash`、跨进程写锁和 `.wl-skills/components.lock.json`，保证并发、状态漂移和本地修改场景下零覆盖。
- `validate`、`validate-page` 与 MCP 页面校验接入 C1~C3，确定性识别组件缺失、契约冲突和可评估更新。

### 变更

- 页面生成 Skill、模板与文档统一采用“kit 模板源、项目运行时”模型，禁止 Vite alias 或业务代码直连 `.wl-skills`。
- 组件落盘仅复制目录声明的运行文件，不复制 README；补齐目录合法性、依赖、Vue SFC 编译及发布包完整性校验。
- 清理 `c_formModal` 调试输出并补齐显式 Vue API import。
- 固定开发工具链中 `brace-expansion` 与 `js-yaml` 的安全版本，清零 high 级依赖审计项。

## [2.13.1] - 2026-07-20

### 变更

- **彻底移除废弃组件 C_Splitter 及全部相关引用**：物理组件早在前序版本已删除，本次清理残留的检测逻辑、守门规则和废弃说明文档，避免误导新接入团队。
  - 删除 `bin/wl-skills.js` 中 validate 的 `<C_Splitter>` / `import C_Splitter` 检测项、doctor-ui 的残留扫描块、修复建议映射
  - 删除 `scripts/lint-skills.js` 中 C_Splitter 守门规则（保留 `walkAll` 工具函数供其他检查使用）
  - 删除 `lib/safe-fix.js` 中 F3 C_Splitter 修复说明
  - 重写 `standards/14-layout-containers.md` 为纯 `jh-drag-col` / `jh-drag-row` 正面用法规范（移除全部废弃根因解析和迁移对照表）
  - 清理 `standards/13`、`standards/index`、`TPL-DETAIL-TABS`、`TPL-TREE-LIST`、`page-codegen/SKILL`、`convention-audit/SKILL`、`guides/architecture`、`rule-coverage`、`ARCHITECTURE-PLAN`、`README` 共 11 个文档中的 C_Splitter 引用
  - 清理 CHANGELOG 中 v2.9.0/v2.9.1/v2.9.2/v2.9.3 共 4 个版本的历史条目
  - 重写 `tests/doctor-ui.test.js` 为 wl-skills-ui 接入检查测试（原 C_Splitter 残留扫描测试已无意义）
  - 全仓零残留，204 个测试全部通过

## [2.13.0] - 2026-07-18

### 新增

- 新增独立 `wl-api-contract` 协议、schema、`jh4j3-openapi3@1.0` profile 和 `contract init/validate/compare/render/profile` CLI；无需 design/bd 也能从已评审需求闭环。
- R9 支持解析机器契约块，严格模式校验 method/path/model/permission/revision 与确认状态。
- compare 覆盖资源核心字段、transport、全部标准/扩展操作、models、API_CONFIG、path 参数语义与 completion；可选 design `externalId` 缺失不阻断独立闭环，双方值冲突时阻断。
- page-spec 完整校验 formSections、subTables、features、稳定 pageId、profile、协议、API 契约和 openQuestions，并兼容旧 pageName/pattern/field 别名。

### 变更与修复

- 标准 CRUD 与 bd 统一为 `POST queryPage`、`GET getById/{id}`、`POST save`、`PUT updateById`、`DELETE deleteById/{id}`。
- 未知页面类型、dictCode 和交互不再静默降级或生成提示占位，统一进入 openQuestions 并在严格模式阻断。
- Mock 从强制默认改为 Contract First 下的可选并行开发能力。
- Vitest 全局测试超时提高到 20 秒；CLI 黑盒用例固定单 worker 顺序执行，消除 Windows Node 24 下断言全通过后仍出现 `onTaskUpdate` RPC 超时的假失败。

---

## [2.12.6] - 2026-07-13

### Added

- **MCP 运行时契约**：所有 Tool 根参数启用闭合 JSON Schema 校验，非法类型和未声明参数在读取凭据、执行 Handler 前阻断；字典结构化输出同步校验。
- **可靠性底座**：字典 `planHash` 改为递归规范化 JSON，并加入跨进程文件锁；网络 GET 支持有界退避重试，POST/PUT 等写请求永不自动重试。
- **工程门禁**：运行时最低版本提升到仍受支持的 Node.js 22；新增 Linux Node 22/24、Windows Node 24 CI 和 GitHub Release → npm Trusted Publisher 发布流程。

### Changed

- **写操作一致性**：菜单、角色、动作与角色授权统一采用“读取线上 → 预览 `planHash` → 确认 → 重读校验 → 写入”；状态漂移零写入，生产环境默认阻断后端写入。
- **Skill 渐进披露**：`page-codegen` 主文件由千行级收敛为约 250 行，`prototype-scan` 收敛到 500 行内，场景化实现移至一级 references 并加入静态存在性与行数门禁。
- **复杂度清零**：拆分 CLI、页面校验、AST、标准环境和 MCP 同步职责，ESLint 固定 `0 error / 0 warning`，后续不允许新增告警。

### Fixed

- **默认全量字典参数**：修正 `wls_dict_upsert` 无参项目级预览与此前 inputSchema 冲突的问题。
- **路径与外部请求边界**：菜单报告拒绝项目外路径和符号链接越界；审计 webhook 仅接受合法 HTTPS 地址并增加超时。

## [2.12.5] - 2026-07-12

### Added

- **字典项目级协调**：`wls_dict_upsert` 支持自动发现当前项目全部模块 `dicts.ts`，一次建立线上索引并生成 `safe-additive` 计划；保留单模块范围，二者共用差异、执行和回查引擎。
- **旧项目标准化引导**：新增 `wls_dict_bootstrap`，可从页面 `api.md dict-contract` 预览并创建缺失的本地 `dicts.ts`；资料不足时只列 `logicValue/useDictOpts` 候选，不猜枚举、不访问线上。
- **字典契约门禁**：新增静态字典契约引擎和 D1 校验，覆盖页面契约聚合、唯一归属、显式排序、静态 AST 解析及项目内真实路径边界。

### Changed

- **发布确认升级**：正式字典写入必须携带预览 `planHash`；执行前重读本地与线上，状态变化时零写入并要求重新预览。
- **安全增量语义**：完全一致的跳过，只新增缺失模块、字典和明细；名称、排序、value/label、扩展字段或大小写归属漂移全局阻断；线上额外项不覆盖、不删除。
- **MCP 与凭据治理**：MCP Tool 增至 21 个，补齐协议协商、结构化输出、风险标注和业务错误处理；本地 token 改由 `env.example.json` 初始化，update/clean 保留且 npm 包不再携带 `env.local.json`。

### Fixed

- **字典顺序稳定性**：新字典使用明确的 `orderField/orderRule` 和确定性明细顺序，不再依赖创建先后；写入后完整分页回查。
- **并发与恢复**：同一应用和项目的发布串行化；多请求中断返回已完成项，重新预览后可幂等补齐，不执行危险回滚删除。

## [2.12.4] - 2026-07-11

### Fixed

- **存量项目升级清理**：`update` 自动移除已退役的 `skills/ops/env-config/` 文件，避免编辑器同时发现新旧两个环境 Skill。
- **使用入口补齐**：README 与 `standard-env-config/USAGE.md` 新增存量项目升级命令、最短自然语言提示词和自定义 Profile 表达。

## [2.12.3] - 2026-07-11

### Added

- **标准环境配置独立能力**：新增 `standard-env-config` Skill、`standard-env` CLI，以及 `wls_standard_env_scan` / `apply` / `verify` 三个 MCP Tool，覆盖扫描、计划、事务迁移、静态验证、五环境构建和幂等检查。
- **通用环境 Profile**：华新环境必须显式选择；其他域名、内网 IP、端口场景使用完整自定义五环境 Profile，避免静默混用客户地址。

### Changed

- **存量子应用统一结构**：将旧网关或 `172 + 9000` 项目迁移为单 `.env`、`dev/sit/uat/pre/prd` 五环境、三种开发模式和模块化 Vite 配置，同时保留可识别的 alias、插件与扩展代理。
- **旧入口退役**：停止 `wl-skills env` 写入能力和 `wls_env_*` 公共注册，并移除旧实现，防止过时规则继续改造项目。
- **真实项目验收**：使用 `wl-ui-safe` 完成迁移实验，五环境配置解析、静态验证、`dev/sit/uat/pre/prd` 全量构建与二次 no-op 均通过。

## [2.12.2] - 2026-07-04

### Changed

- **env-config 补齐 Vite 硬编码迁移**：扫描和 apply 计划新增 `configChanges`，可识别并迁移 `vite.config.*` 中的 `webMap` / `webApiMap` / `[baseApi]` 代理 target，以及 `public/env-dev.json` 的本地运行时地址。
- **客户环境 Profile 增强**：`profileData` / `profileFile` 支持 `{ appName, baseUrls, proxyPrefixes }` 简写，适配 172、华新、客户环境之间互切；服务前缀继续按 `sit-api`、`uat-api`、`pre-api`、`prod-api` / `prd-api` 规范沉淀。
- **安全开关与文档同步**：CLI 新增 `--no-migrate-vite`，MCP 新增 `migrateViteConfig: false`，特殊项目可只处理 env 文件；README、Skill、Pipeline 和风险矩阵同步更新边界说明。

## [2.12.1] - 2026-07-04

### Changed

- **补齐 env-config 使用文档**：README 新增“前端环境配置怎么用”，明确 scan、dry-run、apply、MCP 调用、自定义客户 Profile、报告与备份位置。
- **完善团队落地手册**：`env-config/USAGE.md` 补充新项目初始化、172/旧客户迁移、生产前缀差异、硬编码 URL 处理边界和人工确认流程，方便团队按统一闭环使用。
- **README 索引补齐**：Skill 概览和进一步阅读新增 `env-config` 入口，避免能力已发布但文档入口分散。

## [2.12.0] - 2026-07-04

### Added

- **前端环境配置标准化能力**：新增 `env-config` Skill，覆盖 4/5 套环境、客户迁移、172 地址迁移、baseURL 与 `/api` / `sit-api` / `uat-api` / `prod-api` / `prd-api` 梳理。能力边界限定为前端项目，不处理后端、Nginx、Docker、Java 或配置中心。
- **`wl-skills env` CLI**：`env scan` 只读扫描，`env apply` 默认 dry-run，`env apply --apply` 才正式写入前端 env 文件；写入前自动备份到 `.wl-skills/reports/env-backups/`，并输出 `ENV_CONFIG_*.md` 报告。
- **`wls_env_scan` / `wls_env_apply` MCP Tool**：纯本地工具，不需要 token；`wls_env_apply` 未传 `confirmApply: true` 时永远只预览，防止 Agent 误写环境文件。
- **文档与路由更新**：`_registry.md`、`_best-practices.md`、`_pipeline.md`、README 与风险矩阵同步新增环境配置场景，Skill 数量更新为 12，MCP Tool 数量更新为 19。

## [2.11.11] - 2026-07-04

### Changed

- **统一 `.wl-skills` 优先路径**：MCP 菜单同步、项目审计报告和 `wl-skills check` 均优先读取 `.wl-skills/reports` 与 `.wl-skills/skills/sync/env.local.json`，旧 `.github` 路径仅作向下兼容。
- **角色授权安全护栏**：`wls_role_assign_menus` 新增 `confirmFullReplace: true` 显式确认要求，避免把全量覆盖接口误当增量接口使用。
- **文档与模板收敛**：清理当前文档中的旧 `.github` 口径、13 条规范旧计数和 token 示例，补齐字典/授权同步的最新闭环说明。

### Security

- **依赖安全加固**：升级 `vitest` 并通过 pnpm overrides 固定 `vite`、`esbuild`、`tmp` 的安全版本，`pnpm audit --audit-level moderate` 无已知漏洞。

## [2.11.10] - 2026-07-04

### Fixed

- **业务字典 MCP 三层同步闭环**：`wls_dict_upsert` 改为业务模块 → 字典 → 字典明细的真实结构，补齐 `sysAppNo` 请求头、创建前查询、冲突保护、明细增量追加和 `value/label` 到 `strKey/strValue` 的稳定映射，避免把字典明细误建成模块污染左侧树

### Changed

- **字典规范前置统一**：原型、详设、page-spec、api.md 与 dict-sync 文档统一使用 `dictCode + dictName + items[{ value, label }]`，字典编码以线上/后端确认为准，不再强制命名风格；`strValueCode` 由 MCP 自动生成安全后缀

## [2.11.9] - 2026-07-03

### Added

- **菜单同步自动反推 domainId**：新增 `getPermissionMenuTree` 接口链路（`queryPermissionMenuTree` + `resolveDomainId` + `locateAppDomain`），仅需 `token` + `sysAppNo`（或应用域名称关键词）即可自动倒推 `domainId` / `parentMenuId` / `sysAppNo`，不再依赖用户手动从 Network 面板抄取。`handleMenuQuery` 与 `handleMenuSyncFromReport` 在 `domainId` 缺失或为占位符时自动反推，链路不再卡死。已用主数据管理（mdata）应用域真实接口验证通过

## [2.11.8] - 2026-07-02

### Changed

- **权威属性源标注升级**：在线索引（`component-online-index.md`）与 `copilot-instructions-full.md` 标注 **props.ts 为最权威属性源**（优于 `lib/*.d.ts`）。原因：`lib/*.d.ts` 的 `ExtractPropTypes` 只推断 `defineComponent` 显式声明 props，大量属性通过运行时注入（如 user-picker 26 个属性在 .d.ts 里是空 `{}`），而 `schema-component/{group}/{name}/props.ts` 是设计器全量属性清单，无遗漏。三级优先级：① props.ts ② lib/*.d.ts ③ 在线文档

## [2.11.7] - 2026-07-02

### Added

- **组件 API 在线查询机制（健壮性提升）**：新增 `files/.wl-skills/docs/component-online-index.md`，提供 **35 个组件**（Base×5 + jh-×25 + C_/c_×5）的名称→在线路径映射表。三层保障：kit 精简参考（11 个）→ webfetch 在线完整文档（35 个）→ common-core/lib 声明最终仲裁。双通道查询（Vercel 站点优先 + GitHub Raw 兜底）。当 AI 遇到 kit 未收录组件（jh-input/jh-dialog/jh-drawer/jh-cascader 等）或 API 不确定时，主动查在线文档，不再靠猜
- `copilot-instructions-full.md` 与 `standards/13-platform-components.md` 增补在线查询指引入口

### Changed

- `jh-user-picker.md`：标注声明层 props 为空（`UserPickerComponent.d.ts` 的 `ExtractPropTypes<{}>`），仅 `Record<string, any>` 透传；`disabled`/`clearable` → `status`（统一控件状态控制）

## [2.11.6] - 2026-07-01

### Fixed

- **全仓库 `wk-skills-ui` 旧名漂移清零（17 文件）**：真实配套包已改名 `@agile-team/wl-skills-ui`，但本仓大量残留旧名 `wk-skills-ui`，导致两个硬故障：
  - **6 个页面生成模板**（`TPL-LIST`/`TPL-TREE-LIST`/`TPL-MASTER-DETAIL`/`TPL-RECORD-FORM`/`TPL-FORM-ROUTE`/`TPL-DETAIL-TABS`）的 `import ... from "@agile-team/wk-skills-ui/runtime"` 直接生成无法 import 的业务代码 → 改为 `wl-skills-ui`
  - **doctor-ui / MCP `wls_doctor_ui` 接入检测**（`bin/wl-skills.js` + `mcp/tools/projectTools.js`）原查 `deps["@agile-team/wk-skills-ui"]`，对真实包**永远检测不到**（接入检查恒为失败）→ 改为兼容新旧名（`wl-skills-ui || wk-skills-ui`），正则放宽 `w[lk]-skills-ui`，迁移期老项目仍能命中；CLI 命令 `wk-ui`→`wl-ui`
- **jh-* 组件归属错误（4 处硬伤）**：`jh-drag-row`/`jh-drag-col` 实际来自 `@jhlc/common-core`（`@jhlc/jh-ui` 是纯 SCSS 包，零组件），修正 `standards/14-layout-containers.md`、`templates/sale/demo/metallurgical-spec`、`templates/sale/demo/add-demo`、`TPL-DETAIL-TABS` 中"@jhlc/jh-ui 全局注册组件"的错误表述
- **平台包职责澄清**：`copilot-instructions-full.md` 与 `guides/architecture.md` 增补 `@jhlc/common-core`（全部 `jh-*`/`Base*`/`C_*` 组件 + 运行时）与 `@jhlc/jh-ui`（纯 SCSS 设计令牌 + Element Plus/Vant 主题覆盖，零组件）的职责边界，消除"@jhlc/jh-ui 含组件"的误读

### Changed

- **jh-* 组件文档逐属性勘误（7 篇）**：基于 `@jhlc/common-core/lib/*Component.d.ts` 真实声明逐一核对，修正虚构/错误 API：
  - `jh-select.md`：`BusLogicDataType.enums → SelectComponent` **虚构**（源码实际落 `InputComponent`）；`disabled` → `status`；补全 `select`/`blur`/`visibleChange` 事件
  - `jh-picker.md`：`pickerType`/`multiple`/`disabled`/`clearable` **均不在声明**；`multiple` → `:single="false"`；`valueAttr`/`labelAttr`/`dataAttr` 默认值 `["id"]`/`["name"]`/`["data","records"]` 虚构（实为 `[""]`）
  - `jh-date-range.md`：**`placeholder` 属性不存在**（仅 `startPlaceholder`/`endPlaceholder`），基本示例原用不存在的属性；补 `DateTimeRangeComponent` 关联说明
  - `jh-date.md`：`change` 事件虚构（实为 `blur`）；`disabled` → `status`
  - `jh-textarea.md`：`change` 虚构（实为 `input`/`focus`/`blur`）；删 `disabled`/`clearable`
  - `jh-pagination.md`：**`background` 属性不存在**（动摇其"内置默认 layout/background"卖点）；补 `small`/`showTotal`/`showPageSize`/`showJumper`
  - `jh-dept-picker.md`：`checkStrictly`/`clearable` 虚构删除
  - `jh-file-upload.md`：`readonly` 不存在 → `:disabled="true"`；`relativeId` 类型修正为 `string`

## [2.11.5] - 2026-06-21

### Fixed

- **全仓库文档滞后清零**：v2.11.0 目录从 `.github/` 迁移到 `.wl-skills/`、v2.11.2 规则从 R1~R12/R1~R7 扩展到 R1~R14、Skill 从 10→11、规范从 13→14 后，多处当前生效文档/代码注释未同步：
  - `files/.wl-skills/guides/usage.md` 项目结构树整体仍用 `.github/` + 13 条/10 个 → 改为 `.wl-skills/` + 14 条/11 个
  - 代码注释滞后：`lib/ast-rules.js`/`bin/wl-skills.js`/`mcp/tools/projectTools.js` 仍写"R1~R7"/"7 条语义规则" → R1~R14
  - `files/.wl-skills/copilot-instructions-full.md`/`page-codegen SKILL.md` 豁免说明"R1~R12" → R1~R14
  - `kit-internal/README.md`/`convention-audit USAGE.md`/`docs/全盘分析`/`docs/ai全景分析`/`AI工作流演进` 中"13 条规范"/"10 个 Skill" → 14 条/11 个
  - CHANGELOG 历史条目与 `kit-internal/history/` 归档文件保留原样（记录当时状态）

## [2.11.4] - 2026-06-21

### Added

- **R14 类型检查自动接线（pre-push hook）**：`init`/`update` 自动创建 `.husky/pre-push`，推送前跑 `validate --typecheck`（R14 vue-tsc 类型检查）。补齐"pre-commit 跑 R1~R13、pre-push 跑 R14、CI 跑 R1~R14"三层确定性兜底，R14 不再是 opt-in 空规则
- **validate 端到端集成测试（tests/validate.test.js）**：通过真实 CLI 二进制跑完整 validate 流程，覆盖正则级（agGrid/cid/defineColumns）+ AST 级（R3/R13）+ 合规页 + 豁免配置。补齐 runValidate 主体的零覆盖缺口（"自吃狗粮"）
- **convention-audit 豁免项复核**：审计步骤新增"读取 .wl-skills-validate.json 列出所有豁免条目"，供人工逐条确认豁免是否仍需保留（豁免审计闭环）

### Changed

- **kit 自身代码质量门禁修复**：修复 13 个 eslint error（8 处未用变量 + 4 处嵌套过深 + 1 处死代码），`lint-staged` 匹配范围从无效的 `src/**` 改为 `bin/lib/scripts/**`，`pnpm lint` 纳入 `verify`/`prepublishOnly`。kit 自身代码不再绕开规范
- **runAstRules 重构降复杂度**：抽出 `checkR8FileSeparation`/`checkR13Complexity` 独立 helper，降低主函数圈复杂度（84→更低），消除 R9 死代码（hasInterfaceTable/hasEntityDef）

### Fixed

- **jenkins-pipeline.md 滞后**：3 处 `.github/` → `.wl-skills/`（v2.11.0 目录迁移遗留未同步）；Typecheck 独立 stage 合并进 `validate --strict --typecheck`（R14 不再割裂）
- **R14 配置错误误报**：`vue-tsc` 退出码非 0 但无标准 TS error 行时，区分 tsconfig 配置问题（warn，非类型错误）与未知失败（error），避免误导用户改类型
- **lint-skills printFixSuggestions 残留**：`.github/standards/` 引用修正为 `.wl-skills/`

## [2.11.3] - 2026-06-21

### Added

- **validate 项目级豁免配置（零功能影响）**：业务项目根可放 `.wl-skills-validate.json`，对表单设计器/行内编辑明细表等 BaseTable 受限场景批量豁免 `R3`/`R10`，kit 不主动创建、不存在时行为完全不变。新增 `lib/ast-rules.js` 的 `loadExemptions`，`runAstRules` 内部加载（CLI/MCP 自动一致）；与单文件注释豁免（`wl-skills:ignore R3`）互补。配置 schema 详见 `.wl-skills/docs/validate-exempt.md`
- **standards/12 豁免规则重写**：明确"标准列表强制 BaseTable+AGGrid / BaseTable 可胜任仍优先 BaseTable / BaseTable 受限特殊场景可降级 el-table"三层优先级，两层豁免机制（单文件注释 + 项目级配置），不再一棍子拍死

### Fixed

- **README/脚本系统性滞后修正**：v2.11.0 目录从 `.github/` 迁移到 `.wl-skills/` 后，README 大量路径残留未同步；`sync-version.js`/`verify-version.js` 仍硬编码"13 条"（规范已升 14 条），导致 verify-version 的 headers 校验**静默失效**、`npm version` 触发 sync-version 会把"14 条"**回写成 13 条**。全部修正为 14 条 + `.wl-skills/` 路径，校验链路恢复
- `_compat/headers/{cursor-mdc,trae,kiro}.txt` 源文件注释 `.github/copilot-instructions.md` → `.wl-skills/copilot-instructions-full.md`

## [2.11.2] - 2026-06-21

### Added

- **R13 圈复杂度执行器（standard 04，阻断级）**：新增 `lib/ast-rules.js` 的 R13，对 `index.vue`/`data.ts` 的每个函数计算 McCabe 圈复杂度（与 ESLint `complexity` 规则定义一致），`> 10` 报 error 阻断提交。补齐 standard 04 第 14 条核心约定 + 降复杂度手法示例（提前 return / 查表驱动 / 抽子函数）
- **R14 类型错误零容忍执行器（standard 09，阻断级）**：新增 `runTypeCheck`，委托 `vue-tsc --noEmit`（回退 `tsc`）解析 TS error；无 `tsconfig`/checker 时优雅降级 warn。CLI 新增 `--typecheck`、MCP `wls_validate_page` 新增 `typecheck` 入参双通道一致。CI 应固定 `validate --typecheck --strict`

### Changed

- **standard 09 由 🟡建议 升级为 🔴必遵 + 阻断**：`vue-tsc --noEmit` 必须 0 error，职责分离——ESLint 管风格，R14 管类型正确性
- `rule-coverage.md` 执行器图例 R1~R12 → R1~R14，登记 R13/R14 两条阻断约定；`convention-audit` 维度 09 改为 R14 委托
- `eslint.config.ts` 复杂度 `warn 60` 修正为 `warn 10`（项目级硬阻断由 R13 兜底，此处仅作 kit 自身开发提示）

## [2.11.1] - 2026-06-15

### Added

- **page-spec 落盘 + spec-align 确定性比对（S1~S5）**：新增 `lib/page-spec.js` 引擎，把"按原型精准实现"从 AI 自觉升级为代码卡控。page-codegen 生成时落盘 `page-spec.json`（单一真值），`validate` 自动比对 `data.ts` 实际实现：
  - S1 查询字段顺序（warn）/ S2 表格列顺序与集合（error）/ S3 工具栏按钮顺序·集合·颜色（error）/ S4 操作列按钮严格对应（error）/ S5 按钮·列 label 文字保真（warn）
  - 同步接入 MCP `wls_validate_page`，CLI 与 MCP 双通道一致
  - 新增 `.wl-skills/docs/page-spec-schema.md` 字段规范
- **`wl-skills fix` 确定性机械修复（F1~F5）**：新增 `lib/safe-fix.js`，对幂等零语义偏差自动修复——BaseTable 补 `render-type="agGrid"`、`::v-deep`/`/deep/` → `:deep()`、行尾空白、文件末尾换行；支持 `--dry-run` 预览。语义级偏差仍交 AI/人工
- **规则覆盖矩阵治理**：新增 `kit-internal/rule-coverage.md`，登记每条约定的执行器（R*/S*/regex/AI）；`lint-skills.js` 校验标记「阻断」的规则必须有确定性执行器，防止"文档约定"退化

### Changed

- page-codegen SKILL.md 新增"生成时落盘 page-spec.json + 自检跑 spec-align"硬约束
- **维护链路统一 pnpm-first**：新增 `packageManager: pnpm@11.5.3`、`pnpm-lock.yaml`、`pnpm verify` / `pnpm ci`，删除 `package-lock.json`；npm 仅保留在 `npm pack` / `npm publish` 发版环节
- **导出依赖安全替换**：`wl-skills export` 从存在高危漏洞的 `xlsx@0.18.5` 迁移到 `write-excel-file`，并将运行时 Node 基线提升到 `>=18`

### Fixed

- 修复 `scripts/verify-version.js` / `scripts/sync-version.js` / `scripts/lint-skills.js` 仍指向旧版 `.github/` 路径导致 v2.11 后完全失效的问题（统一迁移到 `.wl-skills/`）
- 清理仓库根残留的旧版 `.wl-skills-manifest.json`（v2.6.0）
- 移除仓库 `.npmrc` 中误提交的 npm token，仅保留 registry 配置；本地私密 npmrc 已加入 ignore
- 修复 `export` 仍读取旧 `.github/reports` 的迁移漏点，现优先读取 `.wl-skills/reports` 并兼容旧目录

## [2.11.0] - 2026-06-14

### Changed

- **目录架构重构：.github/ 散落 → .wl-skills/ 统一隔离**：所有 Skill、规范、指南、报告、文档、模板统一收纳到 `.wl-skills/` 目录，项目根目录仅保留 7 个编辑器入口薄壳文件，一步清理、一步还原
- **入口文件薄壳化**：`copilot-instructions.md` 从 19KB 完整指令瘦身为 ~1KB 入口指引 + 内容目录，完整指令迁移到 `.wl-skills/copilot-instructions-full.md`（完整地图架构）
- **完整地图架构**：入口文件包含完整 Skill 路由表（11 个 Skill + 触发词 + 读取路径）、14 条规范清单、10 个场景速查、5 条护栏，AI 读完入口即知全貌，无需追链
- **_compat 适配层迁移**：`_compat/editors.json` + `headers/` 从 `.github/skills/_compat/` 移至 `.wl-skills/skills/_compat/`
- **init/update 自动迁移**：`wl-skills update` 自动检测并清理旧版 `.github/skills|standards|guides|reports/` 目录，迁移到新结构
- **clean 命令适配**：`--keep-reports` 同时兼容旧版 `.github/reports/` 和新版 `.wl-skills/reports/` 路径
- **保护路径扩展**：`.wl-skills/src/components/` 和 `.wl-skills/src/types/` 纳入 clean 保护

### Migration

- 已安装 v2.10.x 的项目执行 `pnpm dlx @agile-team/wl-skills-kit@latest update` 即可自动迁移
- 旧版 `.github/skills/`、`.github/standards/`、`.github/guides/`、`.github/reports/` 目录将被自动清理
- `.github/copilot-instructions.md` 自动替换为薄壳入口

## [2.10.1] - 2026-06-14

### Added

- **pre-commit 阻断修复建议输出**：`wl-skills validate` 阻断时自动输出格式化修复建议框，含 AST R1~R12 规则映射和正则检查建议，标注可自动修复项，引导触发 `规范审计 → 自动修复 → 复扫验证` 流程
- **code-fix 强制复扫验证**：新增步骤[6]闭环关键步骤，修复完成后必须自动执行 `wl-skills validate` 复扫，用户不可跳过
- **convention-audit --quick 复扫模式**：仅复查上次报告中的 🔴🟡 项，token 消耗约全量 10%，适用于 code-fix 后轻量级闭环验证
- **_pipeline.md 闭环强化**：code-fix→validate 从"建议"升级为"强制"约定，新增强制执行 vs 建议执行对照表
- **_registry.md 加固调度规则 10-12**：闭环强制约定、高风险 Skill 确认机制（page-codegen/sync 类/code-fix）、误触发防护
- **_best-practices.md 场景 5 闭环补全**：完整闭环流程含强制复扫步骤和触发话术
- **copilot-instructions.md AI 执行护栏**：新增 5 条强制约定（闭环强制、确认机制、误触发防护、Pre-flight 声明、修复建议输出规范）

### Fixed

- 修复 `printFixSuggestions` 对未知规则静默跳过的问题，新增兜底输出
- 修复 copilot-instructions.md 高风险 Skill 列表与 _registry.md 不一致的问题

## [2.10.0] - 2026-05-31

### Added

- **新增 `spec-doc-parse` Skill（规范线）**：专门解构 wl-skills-design 产出的标准《需求设计说明书》（IPO 表 / 功能编码 / 流程五要素），输出与 `prototype-scan` 完全相同格式的 page-spec JSON，自带 Pre-flight 校验 + Parse Validation 五项检查 + 自动修复纠偏 + 解析报告（`SPEC_PARSE_*.md`）
- **`convention-audit` 新增 `--mode spec-align`（GAP 报告）**：比对 spec 定义字段 vs 代码实际字段，输出 `SPEC_GAP_*.md`，完成「说明书 → 代码」零损耗闭环验证

### Changed

- **双线隔离（原型线 / 规范线）**：`_registry.md` 调度规则新增「优先级 0」——输入命中 `docs/spec/` / 功能编码 `/[A-Z]{2,6}[0-9]{3}/` / IPO 表特征时强制路由 `spec-doc-parse`，禁止 `prototype-scan` 接管；两线最终汇聚同一份 page-spec JSON，下游无感知
- **`prototype-scan` 模式 B 收敛**：由「详设文档」收敛为「非规范零散详设」，加入排除声明，避免与标准说明书混淆
- 同步更新 `_pipeline.md`（规范线分支 + I/O 契约）、`copilot-instructions.md`（Intent Router）、`kit-internal/architecture.md`（ADR-009）、`lint-skills.js`（spec-doc-parse 纳入写操作 Skill 校验）
- 启用 Skill 数 10 → 11

## [2.9.4] - 2026-05-18

### Fixed

- **规范条数 13→14 全面对齐**：`standards/index.md` 已升级至 14 条（新增 `14-layout-containers.md`），同步修复以下 7 个文件中残留的"13 条"引用：
  - `copilot-instructions.md`、`convention-audit/SKILL.md`、`_best-practices.md`、`guides/usage.md`、`page-codegen/USAGE.md`
- **`copilot-instructions.md` 任务类型映射去重**：移除与 `standards/index.md` 重复且过期的映射副本，改为唯一指针引用
- **`copilot-instructions.md` 导入路径纠正**：代码示例中 `@jhlc/common-core/src/...` 深路径改为 `@/types/page` 桶文件导入，与 `page-codegen` 模板及 `standards/09` 规范一致
- **`prototype-scan` 交互模式枚举对齐**：`FORM_TAB` → `DETAIL_TABS`，补齐 `FORM_ROUTE / CHANGE_HISTORY / RECORD_FORM / OPERATION_STATION / TEMPLATE_DRIVEN` 5 种模式，与 `page-codegen` 模板完全一致
- **`page-codegen` Pre-flight 补齐 `standards/14`**：任务类型 A 必读规范已含 14，Pre-flight 声明同步补齐
- **`convention-audit` 审计维度表补齐 14 行**：审计维度表和覆盖矩阵模板各补一行 `14 布局容器`

## [2.9.2] - 2026-05-17

### Added

- **`standards/14-layout-containers.md` 扩充**：
  - §6 lint/codegen 强制项追加 `validate` / `doctor-ui` 命令矩阵
  - 新增 §7 FAQ（旧页面是否要改、阈值配置、嵌套性能、过渡期保留）
### Notes

- 测试矩阵：cli + lint-skills + doctor-ui + registry + version-tools 合计 **53 测试通过**
- 升级路径：`pnpm dlx @agile-team/wl-skills-kit@latest update` 同步 standards/14；CI 增挂 `wl-skills doctor-ui` 即可

## [2.9.0] - 2026-05-17

### Added

- **`files/.github/standards/14-layout-containers.md`**（新规范，🔴 必遵 + 阻断）：布局容器规范。明确左右分割用 `jh-drag-col`（`#left`/`#right`），上下分栏用 `jh-drag-row`（`#top`/`#bottom`）。

### Changed

- **`standards/index.md`**：13 条 → 14 条；任务 A（生成新页面）/ B（修改重构）必读集合纳入 `14`。
- **TPL-TREE-LIST.md**：模板示例改为 `<jh-drag-col :leftWidth="220">` + `#left`/`#right` 显式插槽；顶部加「布局约束」段。
- **TPL-DETAIL-TABS.md**：示例改为 `<jh-drag-row :topHeight="380">` + `#top`/`#bottom`。
- **`page-codegen/SKILL.md`** 与 `templates/_index.md`：TREE_LIST 描述同步至 jh-drag-col；上下分栈描述同步至 jh-drag-row。
- **`prototype-scan/SKILL.md`**：原型扫描产出物示例与说明同步至 jh-drag-col。

### Notes

## [2.8.0] - 2026-05-16

### Added

- **`files/docs/mock-architecture.md`**（新文档）：Mock 架构规范，涵盖目录约定（按业务域分目录 `mock/[域]/[模块].ts`）、`_utils.ts` 共享工具、`ENV_MOCK` 开关机制、STORE 可变数组持久化模式、端点覆盖检查、一键清理流程。
- **`files/mock/_utils.ts`**（种子文件）：`init`/`update` 自动写入目标项目 `mock/_utils.ts`，提供 `pageResult`/`ok`/`paginate`/`nowStr`/`pick` 五个共享工具，消除各 mock 模块重复定义。
- **CLI `mock-clean` 命令**：`--domain <name>` 按域清理（如 `mock-clean --domain mdata`）、`--all` 全量清理（保留 `_utils.ts`）、支持 `--dry-run` 预览。清理后提示修改 `ENV_MOCK` 并运行 `validate`。

### Changed

- **`copilot-instructions.md`** 新增 Mock 架构节：目录结构约定、开关机制、URL 对齐、STORE 模式、模块自治原则、`mock-clean` CLI 用法。
- **`page-codegen/SKILL.md`** 规则修正：规则 9 → `mock/[业务域]/[模块].ts` 按域分目录 + 强制 `import ../_utils`；规则 20 → 自检 `mock/_utils.ts` 存在；规则 21 → 路径格式对齐；禁止 14 → 引用 `docs/mock-architecture.md`。
- **`validate` 增强**：新增 3 项 mock 架构质量检查 —— `_utils.ts` 存在性（warn）、mock 文件是否按域分目录（info）、是否引用共享工具（info）。输出新增 `ℹ` info 级别图标。
- **`_best-practices.md`** 场景 6 扩展：从一句话描述 → 完整 mock 架构速览 + 目录树 + 开关/清理说明。
- **`--domain` / `--all` 加入 `KNOWN_FLAGS`**；flag 校验兼容 `--domain=xxx` 等号格式。

### Notes

- Mock 架构为前端最佳实践固化，已在 wl-mdata 项目验证。新项目 `init` 后即获得 `mock/_utils.ts`；已有项目 `update` 后自动补充。

## [2.7.3] - 2026-05-13

### Added

- **`tests/mcp-tools.test.js`**（30 个测试）：覆盖 `menuSync` 8 个纯函数（cleanCell / splitMarkdownRow / isDividerRow / parseBoolean / normalizeTree / flattenMenus / findExisting / parseReport）、`dictSync.extractModules`、`handleDictUpsert` 参数校验、`handleRoleUpsert` / `handleRoleAssignMenus` 参数校验，填补最易出 Bug 的 MCP 工具层零覆盖空白。
- **`.gitattributes`**：统一 `eol=lf`，消除 Windows 开发者打开文件后 CRLF 行尾符变更噪音。

### Changed

- **`scripts/lint-skills.js`** 扩展 core/ops Skill 校验：有写操作的 5 个 Skill（page-codegen / convention-audit / business-doc-extract / template-extract / code-fix）必须包含 Pre-flight 声明 + standards 引用，防止关键约束被遗漏；同时清理旧版 AI-bypass 警告规则（误报率高，作用有限）。输出信息更新为"公共文件 N 个、sync Skill N 个、write Skill N 个全部合规"。
- **`mcp/tools/menuSync.js` / `dictSync.js`**：新增 `_internal` 导出，暴露纯工具函数供单测调用，不影响运行时行为。
- **`files/.github/skills/sync/permission-sync/SKILL.md`**：275 → 240 行（-13%），命名规范表从 9 行精简为 1 行覆盖范例、后端接口参考表删去冗余 Body 示例列、报告输出改为一句话描述。

### Notes

- 纯工程质量提升，无 Skill 行为变更、无 MCP API 变更，业务项目无需操作。

## [2.7.2] - 2026-05-13

### Added

- **`skills/_best-practices.md`**（新文档）：场景级最佳实践索引。AI 每轮对话默认读取，按场景（新建模块 / 补菜单 / 补字典 / 角色授权 / 项目体检等）路由 Skill，弱化"靠关键词猜触发"。人也可当 Runbook 查阅。
- **`skills/sync/_mcp-guardrail.md`**（新文档）：sync 类 Skill 通用护栏。明确 MCP 调用纪律 + 错误分层（L0~L4）+ **自愈闭环剧本**：MCP 调用失败时引导用户完善 `env.local.json`（token/domainId/gatewayPath 等）后重试，**禁止** AI 用 curl/PowerShell/fetch 绕开 MCP 自拼 HTTP。
- **`scripts/lint-skills.js`**（新脚本）+ **`tests/lint-skills.test.js`**：静态校验 sync SKILL.md 引用 guardrail、列出"严禁 curl"纪律、无残留 `TODO_CONFIRM`，`_registry.md` 引用的 Skill 路径必须存在。`prepublishOnly` 已串联。
- **`mcp/server.js` 启动 banner**：写入 stderr（不污染 stdio JSON-RPC），列出版本、`WL_PROJECT_ROOT`、已注册的 17 个工具，方便快速判断"MCP 是否真连上"。
- **`mcp/api/client.js` 友好错误提示**：401 / 4004 自动附排查指引（"token 仅填纯 JWT 不含 bearer 前缀" / "gatewayPath 可能缺前缀，不要让 AI 绕开 MCP 拼 HTTP"）。
- **`_registry.md` 增加「MCP 工具依赖」列**：明确每个 Skill 用到的 `wls_*` 工具，AI 加载 Skill 时一并核验工具可用性。

### Fixed

- **`dict-sync/SKILL.md`** 完全重写（451 → 215 行）：删除文件被错误拼接的旧版残留段、`TODO_CONFIRM` 错路径（`/system/dict/list` 等）、错字段名；改为 MCP 优先，明确 `wls_dict_query` / `wls_dict_upsert` 入参模板。
- **`menu-sync/SKILL.md`**：执行流程改为 `wls_menu_sync_from_report` 一步到位优先；HTTP body 显式标注「仅为 MCP 入参参考」，杜绝 AI 据此自行 fetch。
- **`menu-sync/USAGE.md`**：修正旧字段（`tenantId` / `rootMenuId` / 旧路径示例）→ 统一为 `sysAppNo` / `menu.parentMenuId` / `sync/env.local.json`。
- **`permission-sync/SKILL.md` §6**：标题从"无 MCP 时的兜底"改为"MCP 内部实现，AI 不得调用"，杜绝 AI 把它当 fallback 路径自己跑 HTTP。

### Changed

- **`copilot-instructions.md`** AI Skills 自动调度段：新增"首选场景索引（best-practices）"流程，三件套（best-practices + registry + pipeline）联合路由替代单纯关键词命中。
- **三个 sync SKILL.md 顶部纪律段统一**：均改为引用 `_mcp-guardrail.md`，错误处理走自愈闭环（不再"立即停止"）。

### Notes

- 纯文档 + MCP 运行时增强，无 SDK 行为破坏性变更，业务项目 `pnpm dlx @agile-team/wl-skills-kit update` 即可同步。

## [2.7.1] - 2026-05-13

### Fixed

- **jh-drag-row.md**：Props 表重写，补充 `isNest`/`sliderColor`/`sliderBgColor`/`sliderHoverColor`/`sliderBgHoverColor`，删除源码中不存在的 `bottomPercent`，修正 CSS 类名引用
- **jh-date.md / jh-date-range.md**：修正 `valueFormat` → `format`（jh-date 自有 prop），补充 `BusLogicDataType.date_yyyy`/`"month"` 类型映射
- **jh-date-range.md**：补充 `defaultValue` 预设值表（`recentDay7`/`recentDay30`/`rangeDatetimeToday` 等 8 个内置）
- **jh-select.md**：补充 `BusLogicDataType.company`/`enums` 也映射为 `SelectComponent`；新增 `historyTop` 置顶偏好说明
- **jh-text.md**：澄清 `content` prop 由框架 `form-detail-item.ts` 自动传入；补充 `BaseFormDetail` 自动渲染逻辑
- **jh-file-upload.md**：新增 `FormDialog.uploadAttach`/`previewAttach`/`previewAttachBatch` 编程式调用文档
- **jh-user-picker.md / jh-dept-picker.md**：补充 `BusLogicDataType.user`/`dept` → 对应 Picker 组件的配置式用法
- **page-query-hook-best-practices.md**：修正 `getTableList()` → `select()`、`formSchemas` → `queryDef()` 等错误方法名；补充源码构造参数表 / 核心属性表 / 关键方法一览

### Added

- **jh-textarea.md**（新文档）：`BusLogicDataType.textarea` 映射的多行文本组件文档

### Notes

- 纯文档修正，无功能变更，业务项目 `pnpm dlx @agile-team/wl-skills-kit update` 即可同步最新文档

## [2.7.0] - 2026-05-12

### Added

- **CLI 未知 flag/命令防护**：`bin/wl-skills.js` 引入 `KNOWN_COMMANDS` / `KNOWN_FLAGS` 白名单。`node bin/wl-skills.js --version` 等未识别参数不再默认走 `init`，而是**退出非零并提示**，彻底消除 v2.6.x 时段被验证过的"误装风险"。
- **MCP Tool auto-discovery**：新增 `mcp/registry.js` 集中维护 17 个工具描述符（含 `handle` / `needsBackendConfig`）。`mcp/server.js` 大幅瘦身（496 行 → 130 行），不再硬编码 17 项 switch case；新增 / 修改 Tool 仅改 `mcp/registry.js`。
- **版本一致性自检脚本**：新增 `scripts/verify-version.js`（`pnpm version:verify`），跨文件校验 `package.json#version` 与 CLI header / README / `guides/architecture.md` / headers 中描述行的一致性，并交叉校验 `_registry.md` 的 ✅ 启用 行数与 README / `package.json#description` 中的 "N 个 AI Skill" 数字一致。
- **prepublishOnly 守门**：`npm publish` 前自动运行 `version:verify` + `vitest run`，不一致或测试失败则阻断发版。
- **vitest 单元测试**：`tests/registry.test.js`（17 项 Tool 描述符 / Skill 计数 / package.json 一致性，9 测试）+ `tests/cli.test.js`（A1 防护黑盒测试 + dry-run 隔离验证，6 测试）+ `tests/version-tools.test.js`（version 工具脚本，3 测试）。共 **18 测试**全绿。
- 新增 `dict-sync` / `code-fix` 的 `USAGE.md`，与其他 8 个启用 Skill 文档结构一致。

### Changed

- **`scripts/sync-version.js` 改为 registry-driven**：`SKILL_COUNT` 不再是手动维护常量，自动从 `files/.github/skills/_registry.md` 解析 ✅ 启用 行数得到；`MCP_TOOL_COUNT` 自动从 `mcp/registry.js` 取。
- `files/.github/copilot-instructions.md` 删除内嵌的 Skill 状态表，改为单行指针 → `_registry.md`，消除三处独立维护。
- `kit-internal/architecture.md` 重写为 **ADR 索引 + 当前架构指针**，不再复制能力清单；当前能力盘点统一指向 `docs/全盘分析与智能体搭建指南.md` 等单一数据源。
- `package.json` 新增 `test` / `version:verify` / `prepublishOnly` 脚本与 `vitest` devDependency。

### Notes

- 业务项目升级 `pnpm dlx @agile-team/wl-skills-kit update` 即可，无破坏性变更。
- 维护者新增 Skill：仅改 `_registry.md` 与 `_pipeline.md` + 写 SKILL.md/USAGE.md，**不再需要手改 sync-version 常量与 copilot Skill 表**。
- 维护者新增 MCP Tool：仅改 `mcp/registry.js` 加一条描述符，**不再需要改 server.js**。
- 验证：`pnpm version:verify && pnpm test` 应全绿，CI 可直接接入。

## [2.6.0] - 2026-05-12

### Added

- 新增 `business-doc-extract` Skill（`files/.github/skills/core/business-doc-extract/`）：以**语义级智能触发**取代关键词列表，依据「资料源 + 用户意图 + 范围完整度」三因素判断是否进入业务文档生成态。
- 业务理解文档落点固化为 `docs/business/`：`index.md`（项目业务全景）、`open-questions.md`（全局待确认汇总）、`0X-<module>/{index.md,requirement.md,dictionary.md,field.md}`（模块四件套），并提供 6 个最小骨架模板。
- Skill 内置 4 种生成模式：`preview`（仅预览不落盘）/ `module`（单模块生成或更新）/ `project`（项目级刷新）/ `incremental`（基于字段表、字典表、新需求做增量维护）。
- 同步更新 `_registry.md`、`_pipeline.md`、`copilot-instructions.md`：在 Pipeline 中把 `business-doc-extract` 作为 `prototype-scan → api-contract` 之间的**建议性插入点**，碎片化任务默认跳过。

### Changed

- README 增补 2.6.x 版本亮点、`docs/business` 结构示意、新增 `business-doc-extract` USAGE 链接、Pipeline 流程图补 `business-doc-extract` 节点、Skill 数从 9 上调到 10。
- `docs/全盘分析与智能体搭建指南.md`、`docs/ai全景分析.md`、`docs/agent-pipeline-runbook.md`、`docs/mcp-tool-risk-matrix.md` 版本基线统一升级到 v2.6.0，并在能力总览补充 `business-doc-extract`。
- `scripts/sync-version.js` 把 `SKILL_COUNT` 调整为 10，并对齐 README 头部 `一键将 13 条规范、N 个 AI Skill、N 个 MCP Tool` 的当前文案。

### Notes

- 页面级 `api.md` 仍位于 `src/views/**/api.md`，是接口契约的唯一详细位置；模块 `docs/business/0X-xx/index.md` 只做链接索引，不重复维护字段。
- `business-doc-extract` 不引入新关键词列表，触发完全由 AI 自行判断；缺资料时 Skill 会暂停并要求用户提供原型/详设/字段资料路径，不会凭推断写入 `docs/business`。

## [2.5.2] - 2026-05-12

### Added

- 新增 `docs/mcp-tool-risk-matrix.md`，按只读、本地检查、后端写入、外部通知分级说明 MCP Tool 风险、确认要求和自动化边界。
- 新增 `docs/agent-pipeline-runbook.md`，定义 Agent Pipeline 执行顺序、人工确认点、运行报告字段和闭环验证建议。

### Changed

- 同步 `package.json`、`package-lock.json`、CLI header、README 的版本文案到 `2.5.2`，修复 2.5.x 发布后残留的旧版本描述。
- 升级 `docs/全盘分析与智能体搭建指南.md` 与 `docs/ai全景分析.md` 到 2.5.x 当前能力，补齐 17 个 MCP Tool、`validate-page`、`doctor-ui`、`wk-skills-ui` 桥接和 `navigateHidden` 隐藏页导航实践。

## [2.5.1] - 2026-05-09

### Changed

- `prototype-scan` Skill 补齐 Axure 原型文件访问前置说明：`index.html` 永久不可用（VS Code 内嵌 Chromium 不加载用户 Chrome 扩展）；只能用 `open_browser_page(具体页.html)` 或 `read_file`；`(not visible)` 不等于不可访问。
- `page-codegen` Skill 将隐藏页导航方案统一为 `navigateHidden` 主路（`src/util/navigate-hidden.ts`）：懒注册 + `router.push` 无整页刷新，内部自动 `location.href` 兜底防白屏；禁止外部调用侧直接使用 `location.href`；生成摘要后续步骤新增"维护 `HIDDEN_ROUTE_MAP`"强提醒。

## [2.5.0] - 2026-05-07

### Added

- 强化 page-codegen 模板，统一 `BaseTable render-type="agGrid"`、唯一 `cid`、`defineColumns()` 和 `renderOps()` 标准写法。
- 增强菜单同步、项目工具和 MCP 工作流能力，补齐 17 个 MCP Tool 的 README 描述。

### Changed

- 同步 README、Copilot 指南、Skill registry、page-codegen 文档和菜单同步文档。
- 明确 `wl-skills-kit` 与 `wk-skills-ui` 的协作边界：kit 负责规范化生成，ui 负责样式绝对管控。

## [2.4.2] - 2026-05-05

### Changed

- 更新 README、业务项目指南、架构说明和多编辑器兼容文档，补齐 2.4.x 生命周期、MCP、manifest、规范插件和桥接说明
- 同步版本文案到 2.4.2，避免发布文档仍停留在 2.4.0/2.4.1
- 明确 `@agile-team/wk-skills-ui` 仅为可选桥接包，两者不建立强依赖

## [2.4.1] - 2026-05-04

### Added

- CLI 安装完成后新增 `@agile-team/wk-skills-ui` 可选桥接提醒，保持两包独立分工、不强耦合
- 新增 `standards:init` 脚本，统一指向 `pnpm dlx @robot-admin/git-standards init`
- README 补充 wk-skills-ui 可选桥接说明与规范插件入口

## [2.4.0] - 2026-05-02

### 🚀 Agent Pipeline + MCP 项目感知 + CLI 质量工具

#### Agent Pipeline

- 新增 `.github/skills/_pipeline.md`
  - 定义 Skill 间 `input_from` / `output_file` / `next_suggest`
  - 明确 Agent 完成摘要和下一步建议格式
  - 保持建议式串联，涉及写文件/调接口/修复代码/推送通知仍需人工确认

#### MCP Tools 扩展

- 新增 `wls_code_scan`
  - 扫描 `src/views` 页面目录
  - 输出 `index.vue` / `data.ts` / `index.scss` / `api.md` 完整性和 `API_CONFIG` 概览
- 新增 `wls_route_check`
  - 检查页面目录是否在路由文件中可发现
  - 支持默认探测 `vite/plugins/shared/pages.ts` 等常见路由文件
- 新增 `wls_git_log_extract`
  - 提取最近 N 条提交摘要
  - 支持 convention-audit Git 规范检查和后续 changelog-gen
- 新增 `wls_audit_report_push`
  - 支持将最新审计报告推送到飞书 webhook
  - 未配置 `feishu_webhook` 时静默跳过，不阻断流程

#### CLI 扩展

- 新增 `wl-skills check`
  - 检查 Node 版本、工具链文件、manifest、MCP env 配置、MCP server 可发现性
- 新增 `wl-skills diff`
  - 对比业务项目已安装文件与当前 kit 版本差异
  - 输出新增/缺失、内容不同、旧版残留统计
- 新增 `wl-skills validate`
  - 静态扫描 `src/views` 页面文件完整性
  - 检测缺 `data.ts` / `index.scss` / 有 `API_CONFIG` 但缺 `api.md` 等提示项
- 新增 `wl-skills export`
  - 将 `SYS_MENU_INFO.md` / `SYS_DICT_INFO.md` / `SYS_PERMISSION_INFO.md` 导出为 xlsx
  - `xlsx` 调整为运行依赖，保证 npx 安装后可直接使用

#### 文档更新

- 新增 `docs/全盘分析与智能体搭建指南.md`
  - 重写当前能力盘点
  - 补充 L5 Agent Pipeline 搭建步骤
  - 明确 sale/produce 领域 Skill 暂不进入本轮扩展
- README 更新 9 个 Skill、14 个 MCP Tool、CLI 新命令说明

## [2.3.8] - 2026-05-02

### 📋 convention-audit v2 + 规范场景化 + 安装去重

#### 规范文件更新

- **02-code-structure.md**：「4 文件原则」改为「三文件分离 + 接口契约文档」
  - `data.ts` 按场景判定：有接口/表格/表单/复杂状态时强制，纯静态/壳页面豁免
  - `api.md` 按场景判定：AI 生成 / 新增业务页面必须；存量复杂接口 🟡 建议；无接口页面豁免
- **08-git.md**：Git 规范纳入审计范围（v2.3.7 及以前标注"审计时不检测"）
  - 新增审计检测项：husky/commit-msg/pre-commit 存在性、分支名、近期提交格式
  - 历史提交不强制追溯，后续提交必须合规，修复闭环检查
- **12-base-table.md**：新增「AGGrid 场景化判定」章节
  - 主业务列表必须 AGGrid；弹窗小表格/嵌套明细/行编辑允许豁免
  - 豁免仍优先 BaseTable，审查报告必须标注豁免原因

#### convention-audit SKILL.md 升级为 v2

- **报告模板全面升级**（11 个章节）：
  1. 扫描范围与数据量（目录数/文件数/页面数/类型分布）
  2. 工具链与 Git 状态
  3. 13 条规范覆盖矩阵（每条规范审查方式 + 结果 + 🔴🟡🟢 计数）
  4. 严重偏差（含 code-fix 能力标记 ✅/⚠️/❌）
  5. 警告偏差
  6. 提示与后续关注
  7. 豁免/不适用清单
  8. 本次建议 code-fix 修复清单
  9. 本次不建议修复/后续治理清单
  10. 目录/模块问题分布
  11. 修复闭环与复扫对比
- **审计方式分层**：静态扫描（高可信度）/ 工具链委托（高可信度）/ AI 场景判断（中可信度）
- **目录分层审查**：`src/views/` 最严格 → `components/local/` 中等 → 基础组件宽松
- **新增 vs 存量区分**：新增严格、存量渐进、本次修改不新增违规
- **阻断条件**：明确哪些问题阻断闭环、哪些后续治理
- **报告可信度说明**：标注各检查方式可信度，便于人工评审

#### CLI 安装去重机制

- **同版本跳过**：团队多人 `npx` 时，已安装相同版本自动跳过（基于 `.wl-skills-manifest.json` 版本比对）
- **跨版本智能升级**：检测到不同版本时自动切换增量更新模式，不全量覆盖
- **`--force` 参数**：强制重装，跳过版本检测
- 帮助信息同步更新

## [2.3.7] - 2026-04-29

### 🔐 permission-sync 闭环完善（数据驱动权限）

- **修正权限落地方式**：`action-attach` 模式改为在 `data.ts` 的 `ActionButtonDesc` 上加 `permission: []` 字段，而非错误的 `v-permission` 指令（`BaseToolbar` 内部已做权限拦截）
- **简化角色授权备份说明**：平台侧已防重复分配；AI 内部做"查旧 menuIds + 合并"，不再建议额外备份
- **联动说明更新**：`page-codegen` 预留 `permission: []` 占位；`convention-audit` 改为审计 `data.ts` 按钮是否有非空 `permission` 字段
- `USAGE.md` 补充"为什么不用 v-permission 指令"说明 + Q2 权限码写法示例

## [2.3.6] - 2026-04-29

### 🔐 permission-sync Skill 正式激活

新增完整的"角色 → 菜单授权 → 动作按钮 → v-permission"闭环能力。

#### 新增 6 个 MCP 工具

- `wls_role_query` — 查询角色列表（支持分页）
- `wls_role_upsert` — 批量新增角色（按 `code` 字段去重）
- `wls_assignable_menus_query` — 查询全量可授权菜单
- `wls_role_assign_menus` — 给角色批量分配菜单（**全量覆盖式**，使用前需确认）
- `wls_action_query` — 查询页面菜单下的动作（type=A）
- `wls_action_upsert` — 批量新增动作（按 `permission` 字段去重）

#### Skill 工作模式

- `role-manage` — 角色查询/创建
- `role-assign` — 角色授权菜单
- `action-attach` — 挂动作 + 自动改造代码加 `v-permission` 指令

#### 安全约束（强制）

- 生产环境拒绝直接 push（gatewayPath 含 `prod` / `.com` 时切换导出模式）
- 角色分配二次确认（Pre-flight 必须列出完整菜单清单）
- 仅新增不删除（防误删导致大面积失权）

#### 文档

- `files/.github/skills/sync/permission-sync/SKILL.md` — AI 触发协议
- `files/.github/skills/sync/permission-sync/USAGE.md` — 团队成员使用示例

#### 配套更新

- `_registry.md` permission-sync 状态 ⏳ → ✅
- `kit-internal/skills/_planned-skills.md` 已清空（无草稿状态 Skill）
- `kit-internal/architecture.md` 决策 7 更新
- `docs/ai全景分析.md` MCP Tools 表新增 6 个工具，路线图描述更新
- `README.md` skill 目录与概览表更新

## [2.3.5] - 2026-04-29

### 📄 文档与内容修正

- 新增 `docs/ai全景分析.md`：完整梳理 L0-L7 AI 辅助开发能力谱系，含各层深度解析、架构优势、升级路线图
- L7 自演化体系：添加飞轮模型、落地所需条件、技术路径（终极愿景，条件成熟后规划）
- `kit-internal/architecture.md` 修正两处过期描述：编辑器数量 8→10，dict-sync/code-fix 状态更新为已激活
- `docs/mcp建议.md` 归档至 `kit-internal/history/mcp建议-archived.md`

## [2.3.4] - 2026-04-28

### 🔌 全编辑器 MCP 支持 + Qoder 新增

#### MCP 配置自动生成（补全实现）

- `wl-skills init` 现在自动生成 4 个项目级 MCP 配置文件：
  - `.cursor/mcp.json` — Cursor
  - `.mcp.json` — Claude Code（project scope，随 VCS 共享）
  - `.vscode/mcp.json` — VS Code / GitHub Copilot（使用 `"servers"` 键，符合 VS Code MCP 规范）
  - `.kiro/settings/mcp.json` — Kiro（AWS）
- 修复 `usage.md` 中错误的配置路径描述（原来写的 `.claude/settings.json` 实际不存在）

#### 手动配置指南

- 新增 `.github/guides/mcp-setup.md`：Windsurf / Cline / Trae / Qoder 的手动 MCP 配置步骤

#### Qoder 编辑器支持（新增第 10 个编辑器）

- `editors.json` 新增 `qoder` 条目，自动生成 `.qoder/rules/conventions.md`
- Qoder 同时通过现有 `AGENTS.md` 天然兼容（无需额外操作）
- 新增 `_compat/headers/qoder.txt` 规则头部

#### 文档更新

- `usage.md` 推荐编辑器列表补全（Cline / Kiro / Trae / Qoder）
- `usage.md` 编辑器数量 8 → 9

---

## [2.3.1] - 2026-04-27

### 🔧 组件三文件分离规范补全 + 文档精准化

#### global/local 组件

- **C_SvgIcon**: Options API → `<script setup lang="ts">`，修复 `scope` typo，提取内联样式到 `index.scss`
- **C_TagStatus**: 内嵌样式提取到 `index.scss`，改为外链引用
- **C_Tree**: 所有逻辑提取到 `data.ts`（`createTree()`），vue 文件精简为纯模板层
- **C_RightToolbar**: 业务逻辑（列显隐、拖拽、API 调用）提取到 `data.ts`，样式提取到 `index.scss`
- **c_listModal**: 新增 `index.scss`，消除空 style 块

#### 文档与规范

- `docs/request.md`: 补充 `ApiResult<T>` 显式类型定义，说明 mock `code:200` 与真实后端 `code:2000` 均被 interceptor 接受
- `page-codegen/SKILL.md` + `TPL-*.md`: mock 响应格式统一为 `code:2000 + message`
- `package.json`: `files` 补加 `mcp/`，修复 MCP server 从未被 npm 打包的 bug

---

## [2.1.4] - 2026-04-27

### 🔧 Mock 响应格式统一

- `page-codegen/SKILL.md`：mock 响应码 `code: 200` → `code: 2000`，`msg` → `message`，与真实后端格式完全一致
- `TPL-DETAIL-TABS.md`：全部 mock 端点（list/getById/remove/save/update）响应格式同步修正
- `TPL-RECORD-FORM.md`：getBy\*/saveOrUpdate mock 端点响应格式同步修正
- 修复后 AI 生成的 mock 文件与真实后端响应结构一致，避免前端 `res.code === 2000` 判断在 mock 模式下永远失败的问题

---

## [2.1.3] - 2026-04-27

### 🔧 组件规范补全 + API 文档修正 + MCP 发布修复

#### global 组件三文件分离规范补全

- **C_SvgIcon**: Options API → `<script setup lang="ts">` 重构；修复 `<style scope>` typo（改为 `scoped`）；提取内联样式到新增 `index.scss`
- **C_TagStatus**: 将 `<style scoped>` 内嵌样式全部提取到新增 `index.scss`，vue 文件改为外链引用
- **C_Tree**: 将 `<script setup>` 中所有响应式逻辑提取到新增 `data.ts`（`createTree()` 函数），vue 文件精简为模板 + 调用层
- **C_RightToolbar**: 将全部业务逻辑（列显隐、拖拽排序、保存接口调用）提取到新增 `data.ts`（`createRightToolbar()` 函数）；将 `<style scoped>` 内嵌样式提取到新增 `index.scss`

#### local 组件规范补全

- **c_listModal**: 补充 `index.scss`（空 style 块改为外链引用）

#### API 文档修正 (code:200 → code:2000)

- `demo/produce/aiflow/mmwr-customer-apply-add/api.md`: 响应示例 `code:200, result:{}` → `code:2000, data:{}`
- `docs/request.md`: 响应示例 `code: 200` → `code: 2000`，保持与架构规范一致

#### MCP Server npm 发布修复

- `package.json` `files` 字段补充 `"mcp/"` 目录，修复之前 MCP Server 代码未被打包到 npm 的严重缺失（导致 `wl-skills init` 后 `.cursor/mcp.json` 指向的 `node_modules/.../mcp/server.js` 实际不存在）

---

## [2.1.2] - 2026-04-26

### 🔧 消除 npm 发布警告

- `package.json` bin 路径去掉 `./` 前缀（`"./bin/wl-skills.js"` → `"bin/wl-skills.js"`），符合 npm 规范化要求，消除发布时的 `warn: script name was invalid` 提示

---

## [2.1.1] - 2026-04-26

### 🔧 修复与迁移增强

#### bin 字段修复

- `package.json` 新增 `"main": "./bin/wl-skills.js"` —— 修复 npm v9+ 发布时 bin 条目被剔除导致 `npx` 无法找到入口的问题
- bin 命令从 `wl-skills-kit` 重命名为 `wl-skills`（避免与包名重复触发 npm 校验警告；全局安装后可直接用 `wl-skills update`）

#### 旧版用户升级支持

- `bin/wl-skills.js` 新增 `LEGACY_PATHS` 迁移清理机制：
  - `update` 时自动检测并移除 v1.x/v2.0 遗留文件（旧 flat 结构 Skill 路径、废弃 `docs/` 文件等）
  - 共 24 个旧版路径纳入清理名单，避免新旧结构并存产生 AI 调度歧义
  - 输出 "迁移: N 个旧版文件已移除" 统计信息
- README 新增"从早期版本升级"章节（含 `env.local.json` 迁移注意事项）

---

## [2.1.0] - 2026-04-26

### 🎯 多 AI 编辑器适配解耦 + 文档体系完善

#### 解耦的多 AI 配置层

- `files/.github/skills/_compat/` 由"说明文档"重构为**可执行配置层**：
  - 新增 `editors.json`：编辑器注册表（bin 读此文件决定生成什么）
  - 新增 `headers/`：每个编辑器特化 frontmatter 模板（cursor-mdc / kiro / trae 等）
  - 新增 `README.md`：解耦机制说明
- `bin/wl-skills.js` 重构 `getEditorConfigs()`：从 `editors.json` 动态加载，**任意编辑器 `enabled: false` 不影响其他**
- 各编辑器特化 frontmatter：Cursor 含 `description+globs+alwaysApply`，Kiro 含 `inclusion`，Trae 含 `description+globs`，等

#### Skill 分级目录

- `skills/` 重组为 `core/`（5 个）+ `sync/`（3 个）+ `ops/`（1 个）+ `domain/`（占位）
- 16 处旧路径引用已批量更新

#### 完善 Skill 文档（人读 vs AI 读）

- 每个启用 Skill 同目录新增 `USAGE.md`（团队成员阅读，含示例对话/踩坑/FAQ），与 `SKILL.md`（AI 触发用）并存
- 维护文档 `*.MAINTAIN.md` 已在 `kit-internal/skills/`

#### api-contract 基于真实响应重写

- 响应外壳：`{ code: 2000, message, data }`（**非 result，非 200**）
- 分页字段完整描述：`records / total / current / size / pages / countId / maxLimit / orders / searchCount`
- 增加成功/失败/字典/单条/数组各形态示例
- 业务代码 `.then(res => res)` 拿到的就是 `data`（拦截器已剥壳）

#### PLANNED Skill 草稿补全

- `dict-sync/SKILL.draft.md`：完整设计（数据流/三种模式/冲突策略/转正任务）
- `permission-sync/SKILL.draft.md`：权限码命名规范 + 三种模式 + 安全约束
- `code-fix/SKILL.draft.md`：受控修复工作流 + 偏差类型对照 + 防御对抗 prompt

#### 仓库结构治理

- `ARCHITECTURE-PLAN.md` 归档至 `kit-internal/history/`
- 新增 `kit-internal/jenkins-pipeline.md`（Jenkins 参考模板，不强加业务项目）
- README 重写：**严格区分** A. 本仓库结构（维护用）vs B. 业务项目安装结构（业务方用），杜绝混淆

#### 验证

- `npm pack --dry-run`：157 文件 / 247kB（kit-internal 已正确排除）
- 端到端 `init`：149 个文件正确生成；禁用 kiro 后只少 1 个文件（解耦验证通过）

---

## [2.0.0] - 2026-04-26

### 🚀 重大架构升级

#### 模块化规范 + 懒加载门控

- 将原 619 行单文件 `copilot-instructions.md` 中的 12 条规范抽出为独立 `standards/01 ~ 12.md`
- **新增第 13 条 `13-platform-components.md`**——平台组件对照表 + docs 前置读取清单（核心 AI 质量门控）
- 新增 `standards/index.md`，按任务类型（A 生成 / B 重构 / C 审计 / D 模板提取 / E 同步 / F Git）映射规范子集，按需加载
- `copilot-instructions.md` 精简至 ~320 行（减少 48%）

#### 模板分层（universal / domains）

- 8 个通用模板移到 `templates/universal/`：TPL-LIST、TPL-FORM-ROUTE、TPL-MASTER-DETAIL、TPL-TREE-LIST、TPL-DETAIL-TABS、TPL-CHANGE-HISTORY、TPL-RECORD-FORM、TPL-DRIVEN
- 领域专属模板移到 `templates/domains/`：produce 域 TPL-OPERATION-STATION 等
- 新增 `templates/_index.md` 模板注册表
- 新增 `templates/domains/_CONTRIBUTING.md` 领域模板贡献规范

#### 报告分类（reports/）

- 新增 `.github/reports/` 目录，三类文件分离：
  - **系统数据**：`SYS_MENU_INFO.md` / `SYS_DICT_INFO.md`[PLANNED] / `SYS_PERMISSION_INFO.md`[PLANNED]
  - **审计偏差**：`规范审查报告.md`
  - **提取建议**：`组件提取建议.md`
- 全部追加写入，不覆盖团队累积数据
- `init` / `update` 自动保护已存在的 reports 文件
- `clean --keep-reports` 标志可保留累积数据

#### Pre-flight 约定式输出

- 每个 Skill 触发后强制输出 Pre-flight 声明（已读文件、工具链状态、cid 等）
- 工具链检测失败强制暂停，输出 ❌ 红叉提示 + CHENY 工号 409322

#### 新增 Skill

- ✅ **template-extract** — AI 辅助的领域模板提取流程（开发者指路 + AI 读代码 + AI 写模板）
- ✅ **convention-audit**（重命名自 convention-extract 并升级）— 13 条规范全量扫描，输出双报告
- ⏳ **dict-sync** [PLANNED] — 字典数据批量同步
- ⏳ **permission-sync** [PLANNED] — 权限数据批量同步
- ⏳ **code-fix** [PLANNED] — 自动整改 🟢🟡 等级偏差

#### 多 AI 编辑器适配

- 新增 `skills/_compat/ai-model-matrix.md` — 8 种 AI 编辑器能力矩阵
- 新增 `skills/_compat/editor-setup.md` — 编辑器配置 + 5 步团队接入指南
- `bin/wl-skills.js` 已支持 8 种主流 AI 编辑器配置自动生成

#### 维护者文档目录

- 新增仓库根目录 `kit-internal/`（与 files/ 同级）
  - `README.md` / `CONTRIBUTING.md` / `architecture.md`
  - `standards.MAINTAIN.md` / `templates.MAINTAIN.md`
  - `skills/_planned-skills.md`
- 不在 `package.json` files 字段，自然排除于 npm 包外

#### 目录调整（破坏性变更）

- `docs/` → `guides/`（英文统一，避免 Windows 中文路径问题）
- `docs/SYS_MENU_INFO.md` → `reports/SYS_MENU_INFO.md`
- 删除 `docs/menu-sync-design.md`（合并至 `guides/architecture.md`）
- 删除 `docs/wl-skills-kit.md`（合并至 README.md）
- 重写 `docs/use-skill.md` → `guides/usage.md`

#### CLI 增强

- `init` / `update`：`.github/reports/*.md` 已存在则跳过（保护团队累积）
- `clean`：新增 `--keep-reports` 选项

### 迁移指南（从 v1.x 升级）

执行 `pnpm dlx @agile-team/wl-skills-kit@latest update` 即可。注意：

1. 老的 `docs/SYS_MENU_INFO.md` 需手动迁移到 `reports/SYS_MENU_INFO.md`
2. 老的 `docs/menu-sync-design.md` / `docs/wl-skills-kit.md` 已删除，相关内容见 `guides/architecture.md`
3. 老的 `convention-extract` Skill 重命名为 `convention-audit`，触发词扩展

---

## [1.2.1] - 2026-04-13

### 新增：自然语言输入模式（模式 0）

- **prototype-scan**：新增模式 0（自然语言），用户口述需求时 AI 内部自动构建 page-spec JSON，无需提供原型/文档
  - 触发区块改为三模式表格（模式 0/A/B）
  - 新增关键词→交互模式映射表、降级默认值策略、page-spec 骨架模板
- **page-codegen**：支持模式 0 快捷路径，无 page-spec 时自动调用 prototype-scan 模式 0
- **copilot-instructions.md**：Skill 注册表及流水线同步更新自然语言触发词

## [1.2.0] - 2026-04-10

### 新增：CLI v2.0 — update 增量更新 + clean 构建清理

- **`update` 命令**：基于 MD5 增量更新，仅覆盖有变化的文件
  - 对比 `.wl-skills-manifest.json` 清单中的 MD5 哈希
  - 输出新增/更新/未变文件数 + 版本变化提示
  - 支持 `--dry-run` 预览
- **`clean` 命令**：构建前清理 AI 开发辅助文件
  - 删除 `.github/`、`docs/`、`demo/`、编辑器配置等非组件文件
  - **保护路径**：`src/components/` + `src/types/` 永远不会被清理
  - 删除空父目录（自动清理目录树）
  - 清除 `.wl-skills-manifest.json` 自身
  - 支持 `--dry-run` 预览
- **Manifest 清单系统**（`.wl-skills-manifest.json`）：
  - `init` / `update` 执行后自动生成，记录版本 + 文件路径 → MD5 映射
  - 供 `update` 做增量比对、`clean` 做精准删除
  - 已加入 `.gitignore`
- CLI 重构为 3 个子命令：`init`（默认，向后兼容）、`update`、`clean`
- README.md 新增「CLI 命令」章节，更新「快速开始」「更新策略」「安装行为说明」

## [1.1.7] - 2026-04-10

### 修复：menu-sync SKILL.md 漏同步

- `files/.github/skills/menu-sync/SKILL.md` 未随 v1.1.6 同步源仓库版本
- 修复内容：sysAppNo 字段补齐（配置模板/表格/示例）、`{appNo}` → `{sysAppNo}` 变量统一、响应码说明补充
- 全量审计确认 19 个同步文件 + 9 个 TPL 模板零差异

## [1.1.6] - 2026-04-10

### 修复：menu-config.md 残留引用 + env 模板字段缺失

- **5 处 `menu-config.md` 残留 → 统一为 `SYS_MENU_INFO.md`**：
  - `use-skill.md`：page-codegen 输出列 + changelog 条目
  - `menu-sync-design.md`：当前工作流 + 过渡路径
  - `TPL-DETAIL-TABS.md`：校验清单
- **env.local.json 模板补齐 `sysAppNo` 字段**（v1.1.4 发版时遗漏）
- **guide.md 补齐 `sysAppNo`**：文件结构示例、字段说明表、获取方式小节

## [1.1.5] - 2026-04-09

### 修复：page-codegen → menu-sync 数据闭环

- **问题**：page-codegen 生成分散的 `menu-config.md`（各页面目录下），menu-sync 却读取集中式 `SYS_MENU_INFO.md`，两者断裂
- **修复**：page-codegen 统一输出到 `.github/docs/SYS_MENU_INFO.md`（追加/覆盖模式，生成前必须询问用户）
- TPL-DETAIL-TABS 原有的 menu-config.md 模板移除，改为引用 SKILL.md 主文件的统一规则
- 新增「api.md 生成时序」章节：明确 api.md 先于 page-codegen（Step 2 → Step 3），确保 API_CONFIG 与接口一致
- copilot-instructions.md 流水线描述更新：Step 3 注明"追加/覆盖 SYS_MENU_INFO.md"，新增数据闭环说明
- use-skill.md 工作流 A 更新：Step 6 增加写入模式确认，Step 8 增加手动/自动两种菜单创建方式说明

## [1.1.4] - 2026-04-09

### 修复

- 补充遗漏的 `env.local.json` 模板文件到 `files/.github/skills/menu-sync/env/`
- 文件内容为占位符模板（非真实凭据），安装后用户按 `guide.md` 填写实际值

## [1.1.3] - 2026-04-09

### 重构：convention-extract → convention-audit（规范审计）

- **定位翻转**：从"扫描代码提炼规范"改为"用规范审计代码"
  - 旧：项目代码 → 提炼 → 规范文档（代码乱则规范乱）
  - 新：copilot-instructions.md（标准） → 审计 → 偏差报告 + 整改建议
- SKILL.md 完全重写：10 项审计维度、偏差严重度定义、报告模板、执行步骤
- copilot-instructions.md 注册表触发关键词更新：提炼规范 → 规范审计/代码审计/规范检查
- use-skill.md、wl-skills-kit.md 相关描述同步更新

## [1.1.2] - 2026-04-09

### 新增：Skills 自动调度注册表

- `copilot-instructions.md` 末尾新增 **Skills 自动调度** 章节，包含：
  - Skill 注册表（触发关键词 → 必须读取的 SKILL.md 文件映射）
  - 完整流水线（prototype-scan → api-contract → page-codegen → menu-sync）
  - 单独使用模式（只触发单个 Skill）
  - 组件文档按需查阅表 + 领域样例参考表
- 所有编辑器配置文件（8 个）均继承此注册表，实现 **全编辑器 Skill 自动调度**
- README 更新：Skill 识别列从 "⚠️ 需手动引用" → "✅ 通过注册表自动 read_file"

## [1.1.1] - 2026-04-09

### 修复

- 修复 wl-skills-kit.md 中 10 处 `@jhlc/wl-skills-kit` 过时包名引用 → `@agile-team/wl-skills-kit`
- README 新增「多编辑器 / AI 工具支持」章节，详细说明 8 个编辑器的使用姿势差异
- License 从 MIT 改为 UNLICENSED（内部使用）

## [1.1.0] - 2026-04-09

### 新增：多编辑器支持（v1.1）

- CLI 安装时自动生成 8 个编辑器配置文件（单源头：从 `copilot-instructions.md` 动态生成）
  - `AGENTS.md` — Linux Foundation 通用标准，绝大多数 AI 工具均支持
  - `CLAUDE.md` — Claude Code / Claude CLI
  - `.clinerules` — Roo Code / Cline
  - `.cursorrules` — Cursor（legacy 格式，兼容新版）
  - `.cursor/rules/conventions.mdc` — Cursor（新格式，带 `alwaysApply: true`）
  - `.windsurfrules` — Windsurf (Cascade)
  - `.kiro/steering/conventions.md` — Kiro
  - `.trae/rules/conventions.md` — Trae
- `--dry-run` 分两阶段展示：静态文件 + 编辑器配置文件
- `--help` 信息更新，列出所有新增写入路径

## [1.0.0] - 2026-04-08

### 初始发布

- 5 个 AI Skills（prototype-scan / api-contract / page-codegen / menu-sync / convention-extract）
- page-codegen 含 9 个独立模板（TPL-LIST / TPL-FORM-ROUTE / TPL-MASTER-DETAIL / TPL-TREE-LIST / TPL-DETAIL-TABS / TPL-CHANGE-HISTORY / TPL-RECORD-FORM / TPL-OPERATION-STATION / TPL-DRIVEN）
- 12 个平台组件 API 文档（jh-select / jh-date / jh-drag-row 等）
- 通用组件（global 6 个 + local 4 个 + remote 5 个 README）
- 类型桶文件 src/types/page.ts
- 领域样例 demo/（produce 8 页 + sale 5 页）
- CLI 工具 bin/wl-skills.js（--dry-run 预览）
