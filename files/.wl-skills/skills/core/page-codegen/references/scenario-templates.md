# 场景模板确定性渲染（scenario JSON 双轨）

本参考仅适用于用户显式选择或现有 scenarioRef 页面。普通页面以 data.ts 为事实源；`role: "mirror"` 的 JSON 是从真实实现提取的领域知识，不进入 scenario 的 W1 生成校验，也不能通过 from-spec 丢弃业务逻辑。

> 本文件仅用于用户明确选择 scenario 或现有页面已有 `scenarioRef` 的确定性维护路径。
> 普通新页面可以按 TPL-LIST 直接编写平铺函数，不需要额外维护运行时业务 JSON。
> 已绑定 scenario 的页面保留事实源和往返验证，迁出时须先确认覆盖全部契约和行为。

## 何时用哪条路

| 条件 | 路线 |
| --- | --- |
| 已选择 scenario，pattern 为 `implemented`，且规格完整 | **先 scenario render，再 validate-page 复扫** |
| pattern 为 `planned`，或存在渲染器/组件不满足的定制交互 | 走本 Skill 主流程（TPL 模板 + AI 填充），产出后再 `scenario extract` 沉淀 |
| 复杂嵌套页（多资源/多 Tab/工位编排）且项目已有 PatternPageRenderer | runtime 轨（definition + 薄壳），页面本体 10 行 |

## 双轨产物

- **codegen 轨**（list 已实现）：`data.ts + index.vue + index.scss + page-spec.json` 四件套，
  当前保留类式列表 canonical 产物，与其既有往返样例对齐（agGrid/cid/defineColumns/renderOps/标准生命周期/删除末页回退）。
- **runtime 轨**（workstation 已实现）：`definition.ts + 10 行 index.vue + 2 行 data.ts + page-spec.json`，
  `features.definitionSource = "./definition"`，validate 走既有委托链校验；
  渲染器组件由项目提供（`requires.renderer`），render 前置检查存在性，缺失即阻断并建议降级 codegen 轨。

## 硬规则

1. scenario JSON 是唯一事实源：`render` 产物、`extract` 产物、page-spec 投影三者不一致以 JSON 为准；
   禁止手改渲染产物后不回写 JSON（下次 render 会覆盖）。
2. 非声明式定制代码只能进 `extensions`（customImports / customMethods / template.afterToolbar），
   逐字嵌入/回捞；**禁止**在 handler/extensions 里写 import/export（校验阻断）。
3. runtime 轨 v1 仅支持渲染器内置标准动作（openModal/edit/del/view）；
   需要 custom handler 的页面走 codegen 轨（handler 以源码文本嵌入，不经 eval）。
4. 创建类按钮（新增/新建/添加/创建）强制 primary 填充；dictCode 必须显式声明，禁止按字段名猜。
5. `scenario from-spec` 为 WL 独立表单和录入表单选用[修订 5](../../../../docs/scenario-template.md#编辑与提交)，为主从表选用生成器修订 4，普通列表与树表选用修订 3，其余 WL 场景使用修订 2。旧场景按原修订验证。接口路径和分页方式分别写入 `apiConfig` 和 `deliveryProfile`。仅提供 `list` 时，删除、表单、树或明细接口仍须按实际功能补齐。主从表须核对 `apiConfig.bottomList` 与 `subTables[0].linkage`，实测快速切行、重复查询、翻页与失败重试。
6. 表单应实测重复点击、业务拒绝、超时、回读不一致和恢复。未知写入结果只按原记录查询核对，禁止自动重发。
7. 用 `scenario validate --input <file> --json` 查看 `ready` 与 `gaps`。补齐真实操作和表单后先预览，再用 `render --confirm` 写入。执行 `wl-skills validate-page <dir>`、项目类型检查和实际交互验证后再交付。

## 往返等价性（已由 tests/scenario-roundtrip.test.js 机器锁定）

- 声明式核心：`extract(render(doc)) === doc`（定点），`data.ts / index.vue / page-spec.json` 字节级一致。
- 旧形态页面提取后按 canonical **升级**（补 cid/agGrid/renderOps/标准删除回退），语义不丢：
  查询/列/按钮/操作顺序、label、字典绑定、API 路径全部保真。
- extensions 字节级往返。

## 与主流程的衔接

```
prototype-scan / spec-doc-parse → page-spec.json
        │
        ├─ 已选择 scenario 且模式 implemented、规格完备 → 维护 scenario JSON
        │       → wl-skills scenario validate
        │       → wl-skills scenario render --confirm
        │       → wl-skills validate-page（S/K 门禁复扫）
        │
        └─ 否则 → 本 Skill 主流程（TPL + AI 填充）
                → 生成后验证；仅需 scenario 维护时再 extract 沉淀 JSON
```

模板库与 CLI 细节见 `.wl-skills/templates/scenarios/README.md` 与
`.wl-skills/docs/scenario-template.md`。
