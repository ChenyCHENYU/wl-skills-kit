# wl-scenario 场景模板契约

> **定位**：领域场景的"结构 + 展示方式"以 JSON 呈现（单一事实源）；
> 实现由 kit 按最佳实践**确定性渲染**（双轨），AI 不参与代码补全。
> JSON Schema：`contracts/wl-scenario-template.schema.json`；模式注册表：`skills/core/page-codegen/templates/patterns.json`。

## 设计动机

平台 `AbstractPageQueryHook` 是单资源单表格模型，复杂嵌套页（多 Tab × 主从 × 多表）的
分页状态、生命周期、return 接线呈 N 倍乘法增长（实测对照页 1101 行 vs 运行时化薄壳 15 行）。
解法不是更好的模板，而是：

1. **声明式核心 JSON 化**（query/columns/toolbar/operations/formSections/features 与 page-spec 同源）；
2. **双轨编译**：简单页出全代码（A/codegen 轨），复杂编排页出 definition+薄壳（B/runtime 轨）；
3. **非声明式定制代码逐字进 extensions**，不做语义改写，保证往返无损。

## 字段速览

| 字段 | 说明 |
| --- | --- |
| `kind` / `schemaVersion` | 固定 `wl-scenario` / `1` |
| `templateId` / `domain` / `matchHints` | 模板层标识与命中提示（编译忽略） |
| `pattern` / `renderTrack` | 模式注册表键 + 轨道（codegen / runtime），必须与注册表一致 |
| `generator` | 从规格生成的独立表单和录入表单使用 `{"profile":"wl-jh","revision":5}`，主从表使用修订 4，普通列表与树表使用修订 3，其他 WL 场景使用修订 2。存量 WL 场景按原选择核验。 |
| `renderRevision` | 可选的产物版本。缺省或 `1` 使用既有输出。codegen 的 `2` 启用首屏失败恢复、表单标签和已修复的生成细节。 |
| `page` / `pageId` / `dir` | 页面中文名 / 项目内稳定唯一 ID / 输出目录 |
| `serviceShort` / `resourceName` / `apiConfig` | API 路径推导（`/{service}/{resource}/{op}`）或显式覆盖 |
| `treeResource` | tree-list：树资源名（推导 `/{service}/{treeResource}/tree`） |
| `queryColumns` | BaseQuery 每行查询字段列数（4~9，缺省 4）；编译器始终显式发射 `:columns`，避免组件缺省行为差异导致查询区单列堆叠 |
| `tableCid` / `pageAbbr` | 写入前须固定 `tableCid`，`change-history` 豁免。`from-spec` 可用 `--page-abbr` 为草稿一次性生成。 |
| `deliveryProfile` | 查询传输与分页基线（缺省包基线 post/1/10） |
| `query` / `columns` / `toolbar` / `operations` | 四大顺序数组，语义与 page-spec 完全同源 |
| `formSections` | 表单分区（存在时 codegen 轨产 modalConfig + c_formModal） |
| `subTables` / `features` | 与 page-spec 同源（lookupFlows / listLifecycle / tabSwitch…） |
| `requires.renderer` | runtime 轨渲染器组件路径（项目内提供，render 前置检查） |
| `extensions[]` | `{slot, code}` 逐字代码区：customImports / customMethods / template.afterToolbar |

## 硬约束（校验阻断）

- 创建类按钮（新增/新建/添加/创建）强制 `primary` 填充、禁 `plain`
- `type: "dict"` 必须显式 `dictCode`；`dictCode` 不得用于非 dict 字段（D3 同源）
- toolbar/operations 的 `custom` 动作必须携带 `handler`（onClick 源码文本）
- handler / extensions 禁止 `import` / `export`（含动态 `import()`）；依赖走 customImports 逐行
- runtime 轨 v1 仅支持标准动作（openModal/edit/del/view）——custom handler 需要 eval，一律拒绝
- pattern 必须已登记；`planned` 状态只允许 validate，不允许 render
- page-spec 投影必须通过 `validateSpecShape`（strict 字段齐全、openQuestions 清零）
- **渲染产物禁止手改**：改动需求必须改 JSON 后重新 render；`scenario verify` 逐字节比对兜底（执行器登记见 `kit-internal/rule-coverage.md`）

## 双轨产物

`scenario verify` 依据输入 JSON 选择生成版本，并对对应产物逐字节核对。新版列表模板与 `scenario from-spec` 产生的 codegen JSON 写入 `renderRevision: 2`，已有场景按原版本复验。明确升级时一起核对 `generator` 和 `renderRevision`，预览确认差异后再写入。`scenario extract` 从生成标记恢复版本，优先保留原表格 CID。

`renderRevision: 2` 保留首屏查询失败时的加载恢复。WL 列表生成器修订 3 在此基础上处理搜索、重置和分页大小变更，保留下拉选项的字符串、数字与布尔类型。树表按页面实例管理树数据。runtime 场景的请求与加载生命周期由项目渲染器负责。

### 编辑与提交

`wl-jh` 修订 5 适用于确定性生成的分区表单。有两个入口。

| 模式 | 页面行为 | 需要核对的接口 |
| --- | --- | --- |
| `FORM_ROUTE` | 从列表带 `query.id` 编辑。不带编号时新增。按返回的编号重新读取后进入编辑。 | `getById` 有一个 `{id}`，`save` 用 POST，`update` 用 PUT。新增成功后 `data` 或 `data.id` 返回编号。 |
| `RECORD_FORM` | 按一组业务键查询后录入，支持一个只读明细表。查询条件改变时提示先重新查询。 | 显式提供 `getByKey` 和 `saveOrUpdate`。`features.responseMapping.main`、`details` 分别指定 `data` 中的主记录和明细，主记录含所查询业务键。 |

`scenario from-spec` 根据模式选择修订。按实际契约声明 `formSections` 字段，支持单值文本、字典和数值。`readonly: true` 与 `contractField: false` 用于只展示的字段。提交携带可写字段及查询身份，沿用详情中返回的 `id` 和 `revision`。不要将服务器附加属性整体回传。接口应遵循 WL 的 `code=2000` 约定，其他响应包络、写入后会自动转换的业务字段、可编辑明细或自定义提交操作需按项目契约单独实现。

- 必填、文本长度与格式、数值边界与精度复用 `@robot-admin/form-validate` 的 RuleSpec。仅在生成页需要这些规则时检查依赖声明。控件即时反馈和提交前校验使用相同规则。混合必填且至少 10 个字段时检查项目的 `useFormRequiredOnly`，隐藏的选填值仍要通过提交核对。
- 故意延迟查询 A，再查询 B，表单和明细应该只显示 B。切换缓存页再返回，旧会话的校验、回执和读取都不能覆盖当前输入。确认前改变表单或查询键需要重新保存。请求发出后继续输入，回读成功也会保留新草稿。
- 保存后核对返回的主键、业务键及已提交的可写字段。项目有 `revision` 时接受非负安全整数或对应的数字字符串。回读版本须高于提交前的版本，若写入回执提供新版本则须精确匹配。无版本字段的接口沿用主键和内容核对。
- 使用同一任务编号运行 `scenario verify` 会检查任务依赖。省略任务编号时可独立逐字核验存量场景。旧场景如需采用新版行为，先预览差异，确认接口支持后再更改修订。

#### 保存未完成时怎么办

单条保存回执含 `data.affectedRows` 时必须为整数 1，其他值只允许核对。新增返回编号 0 仍按合法主键处理。

仅当接口明确约定了业务码才配置 `features.writeResult`。下例的 `42201` 和 `STALE` 是模拟值，生成器没有预设这两项。错误码可用数字或字符串，两组不能重复，不能包含成功码 `2000`。

```json
{
  "features": {
    "writeResult": { "rejectedCodes": [42201], "conflictCodes": ["STALE"] }
  }
}
```

| 收到的结果 | 用户可以做什么 |
| --- | --- |
| 校验失败、约定的业务拒绝码或 `code=2000` 且 `data=false` | 修改保留的输入后再保存。 |
| 约定的版本冲突码 | 先保留草稿，再点“重新读取”确认载入新版本。取消会保留原输入。 |
| 超时、未约定的错误码、回读失败或内容滞后 | 先核对结果。知道主键时，“重新读取”只发 GET。新增未拿到编号时回列表核对。原写入仍在等待时禁止重发和提前重查。 |

重查结果与草稿一致只能确认当前数据。没有收到原始保存确认时，页面会明确提示。验收时请模拟双击、网络中断和回读旧版本，核对网络请求次数以及目标模块的实际数据。

### 主从表联动

WL 修订 4 支持单个只读从表。核对主表接口返回的关联字段、明细接口路径与参数。默认双击主行，读取 `id`，以 GET 请求向 `apiConfig.bottomList` 发送 `mainId`。如需单击订单行，将订单号以 `orderKey` 提交，在 `subTables[0]` 中增加以下配置。

```json
{
  "linkage": {
    "masterField": "orderNo",
    "detailParam": "orderKey",
    "method": "post",
    "trigger": "click"
  }
}
```

- `masterField` 和 `detailParam` 成对声明，使用直接字段名。`method` 可选 `get` 或 `post`，`trigger` 可选 `click` 或 `dblclick`。主表返回 `data.records`，明细支持 `data` 数组或 `data.records`。其他响应格式、组合键和编辑操作按已核对的项目契约实现。
- 显式声明 `linkage` 并提供 `api.md` 机器契约后，`validate-page` 的 S6 按实际接口路径核对主表响应字段、明细请求字段和请求方法。字段或方法冲突会定位到关联配置。操作不唯一或字段清单缺失时提示待核对。
- 验收时连续搜索两次，让第一次响应最后返回。主表、总数、汇总和明细应始终属于最近一次搜索。切行、翻页和重新查询会清空旧明细，主表加载时不发起旧行明细请求。模拟请求失败后再试，确认加载结束且数据恢复。
- 存量修订直接执行 `scenario verify`。如需采用新联动，先确认项目 `AbstractPageQueryHook` 提供 `_select()` 和 `resolveData()`，再调整修订、预览差异并复验。

生成前检查 `scenario validate --input x.scenario.json --json` 的 `ready` 和 `gaps`。缺少日期终点、静态选项、所需动作端点或使用错误分页参数时，按具体字段补齐。若只指定了查询接口，删除还需提供带一个 `{id}` 的 `apiConfig.remove` 或完整的服务和资源名称。生成器不能确认实际接口已经部署。

### codegen 轨（pattern: list 已实现）

```
{dir}/data.ts        canonical 全代码（TPL-LIST 形态逐字符对齐）
{dir}/index.vue      标准骨架（agGrid + cid + BaseToolbar size=small + 生命周期）
{dir}/index.scss     留空占位
{dir}/page-spec.json S1~S7 门禁真值
```

### runtime 轨（pattern: workstation 已实现）

```
{dir}/definition.ts  纯 JSON 字面量导出 pageDefinition（请勿手改，改 JSON 重渲染）
{dir}/index.vue      10 行薄壳 <PatternPageRenderer :definition="pageDefinition" />
{dir}/data.ts        2 行转发（features.definitionSource 委托链校验锚点）
{dir}/page-spec.json 同上
```

## 往返保证（tests/scenario-roundtrip.test.js 机器锁定）

| 维度 | 保证级别 |
| --- | --- |
| 声明式核心（字段/顺序/label/颜色/字典/API/cid） | `extract(render(doc)) === doc` 定点；三产物**字节级**一致 |
| extensions 代码 | 标记块字节级回捞，无损 |
| 旧形态页面（operations: 写法 / 无 cid / dataTable） | 可提取；产物 canonical **升级**，语义保真由 S1~S5+D3 零偏差证明 |
| 已知不可还原项 | 提取 warnings 显式报告（如 useTableDelete 重建为标准 deleteById），不静默丢弃 |

## CLI

```bash
wl-skills scenario validate  --input x.scenario.json
wl-skills scenario render    --input x.scenario.json [--track codegen|runtime] [--output dir] [--confirm]
wl-skills scenario verify    --input x.scenario.json --page src/views/<域>/<模块>/<页面>
wl-skills scenario extract   --page src/views/<域>/<模块>/<页面> [--output x.scenario.json] [--json]
wl-skills scenario from-spec --input <page-spec.json> --service <s> --resource <r> --table-cid <c> \
                             [--output x.scenario.json --confirm]
```

- render 默认预览不写盘，`--confirm` 才落盘；落盘的 page-spec.json 自动携带 `scenarioRef`
  （相对页面目录的事实源指针）；落盘后必须 `wl-skills validate-page <dir>` 复扫。
- **verify 是防漂移执行器**：重新编译 JSON 并与磁盘产物逐字节比对，手改产物未回写 JSON 即报
  drift（codegen 轨要求显式 `tableCid` 保证确定性）。
- **validate 已内置 W1 防漂移**：`wl-skills validate` 遇到带 `scenarioRef` 的 page-spec 自动执行
  同样的逐字节核对，手改产物在提交/CI 阶段即被拦截，无需记得手动 verify。
- **from-spec 是 page-spec → scenario 的引导转换器**：把 prototype-scan / spec-doc-parse 产出的
  page-spec 零手写转为 scenario JSON；业务按钮 onClick 语义不猜测（生成 TODO stub + notes 提示），
  未登记 mode 与 planned 模式显式报错/提示。

## 性能/算力（scripts/benchmark-scenario.js，可重复执行）

| 指标 | 实测（本机） | 说明 |
| --- | --- | --- |
| render 单页 | **0.4~0.6ms**（p95 < 1.5ms） | 三档场景：5 列小页 / 20 列大页 / 主从 24+16 列 |
| extract / verify | 各 ~0.4~0.9ms | 均为本地确定性解析 |
| 批量吞吐 | 20 页连续 render ≈ 8ms | 每页 ~0.4ms |
| 模型 token | **0**（render/extract/verify 全程） | 对比 AI 主流程每页：输入上下文 ≈ 1.9~2.0 万 token（仓库实测 SKILL+TPL+standards+references）+ 输出 ≈ 3.4~3.7 千 token |
| 确定性 | 同一 JSON 两次编译**字节级一致** | tests/scenario-benchmark.test.js 锁定 |

Token 估算方法（disclosed）：`ceil(ASCII非空白/4 + CJK×1.2)`。AI 路径未计入 api.md 生成、
多轮自检与会话系统提示——实际成本只会更高。

## 与既有体系的关系

- **page-spec.json**：scenario 的投影子集（`scenarioToPageSpec`），继续作为 S1~S7 门禁真值
- **api-contract**：scenario 不替代契约；`apiConfig` 路径应与 wl-api-contract 操作对齐（S6 会核）
- **page-codegen**：scenario render 是其确定性前置层（`references/scenario-templates.md`）
- **template-extract**：产物统一为 scenario JSON（本契约）
- **运行时分发**：kit 不内置渲染器；项目自带 PatternPageRenderer（如炼钢 SteelPageRenderer 形态），
  未来成熟后可独立为 `@agile-team/wl-page-runtime`，scenario 的 `requires` 声明保持不变

## v1 已知边界

- codegen 轨已实现 6 个 pattern：`list`、`master-detail`（单从表）、`tree-list`（需 treeResource）、
  `form-route`（平铺分区变体 FLAT_DETAIL；多 Tab Tabs 变体仍走 page-codegen 主流程）、
  `record-form`（需显式 getByKey/saveOrUpdate + features.responseMapping）、
  `change-history`（需 requires.components[0] 业务 Tabs 组件；产物不依赖 cid）
- runtime 轨仅 `workstation` 实现且限标准动作；多 Tab 编排（tabs）、明细页签（detail-tabs）为 planned
- master-detail v1：从表为只读明细（序号列 + 数据列，无操作列/无查询区）；多从表校验阻断
- **非列表分页页面**（record-form / form-route / change-history）：page-spec 投影不含 query/columns
  （S1~S5 列表比对不适用），结构真值由 W1 字节级防漂移兜底；record-form/form-route 的
  formSections 经 `@wl-scenario-section` 标记字节级往返
- from-spec 转换的业务按钮 handler 为 TODO stub，未实现的操作会阻止 render。用 `scenario validate --json` 查看具体待补项。生成成功后仍需用实际接口契约、项目类型和交互结果验收。
- mock 文件不参与确定性渲染（按 mockPolicy 由 page-codegen 主流程处理）
- 弹窗表单（list/tree-list）归一为 base 分区。主从表尚未接入弹窗表单，多分区表单走 FORM_ROUTE pattern。
