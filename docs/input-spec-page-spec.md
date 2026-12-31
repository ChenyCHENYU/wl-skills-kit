# page-spec：领域镜像与旧生成输入

新页面与重构页面的业务定义以 `data.ts` 为唯一事实源。页面目录的 JSON 默认由真实实现提取，`role: "mirror"` 用于 AI 理解、领域留存和未来原型复刻；界面结构与样式仍分别来自 Vue、SCSS。

入口：`wl-skills template mirror --path <页面目录> --json` 预览，`--confirm` 写入本页镜像，`--bundle --output <领域模板路径>` 导出含本地依赖源码的镜像。正常开发不手改镜像，也不因为镜像缺失/过期而回改页面。镜像保存定义、模板绑定、源码证据、依赖与还原条件；解析不确定的部分必须保留证据，不能宣称已完成通用 JSON 渲染或真实交互验收。

模板使用自动导入组件时，提取器从 `src/components.d.ts` 或 `components.d.ts` 的 `GlobalComponents` 追踪实际使用的组件，并递归保留源码和样式；显式导入优先。声明文件作为编译证据保留，不展开未使用组件的源码。此方式不执行 Vite 配置，不影响没有自动导入声明的旧项目。组件声明必须与真实插件配置一致，归档时仍需验证实际构建和运行结果。

详细数据契约见 [页面规格 Schema](../files/.wl-skills/docs/page-spec-schema.md)。使用场景输入生成页面时，按 [场景模板指南](../files/.wl-skills/docs/scenario-template.md) 校验和渲染。

以下旧参考手册保留给原型扫描、旧项目需求规格以及用户显式选择的 scenario 生成输入；这些输入不自动成为实现驱动页面的持续事实源。

---

## 旧版 page-spec 字段参考

> **受众**：前端开发者  
> **目的**：理解 page-spec JSON 的完整结构，支持三个场景：  
> 1. 审核 AI（prototype-scan）自动生成的 page-spec 是否正确  
> 2. 手写 page-spec（跳过原型扫描，直接描述页面结构）  
> 3. 在 page-codegen 前做最后一次人工校验

---

### 什么是 page-spec

`page-spec` 是 AI 代码生成链路中的"中间语言"：

```
已评审需求或原型 → 核对旧规格输入 → 生成或实现页面 → 页面校验与构建验证
```

- **面向机器**（page-codegen 读取），但**人类可读**
- 一个 JSON 对象 = 一个页面的完整规格说明
- 每个页面的字段顺序、按钮顺序、类型全部固化在这里

---

### 完整字段参考

#### 顶层基本信息

```jsonc
{
  "schemaVersion": 1,
  "pageId": "SCREEN_CUSTOMER_ARCHIVE", // 当前项目稳定唯一；design 可选映射
  "page": "客户档案",                 // 必填：页面中文名
  "mode": "LIST",                     // 必填：页面交互模式（见下方枚举）
  "dir": "src/views/mmwr/customer/khda/customer-archive/",
  "profileId": "jh4j3-openapi3",
  "protocolVersion": "1.0",
  "apiContract": "contracts/customer-archive.json",
  "openQuestions": [],
  "pagesTs": ["customer-archive", "客户档案"],  // 必填：pages.ts 注册项 [路由名, 中文名]
  "platformComponents": ["BaseQuery", "BaseTable", "jh-pagination"],  // 必填：用到的平台组件
  "newComponents": []                 // 必填：需新建的业务组件（空数组=不需要）
}
```

若页面存在不可由用户修改、但所有查询与写入都必须携带的上下文（例如工厂、资源类型），
显式声明：

```jsonc
"features": {
  "fixedQueryFields": ["factory", "resourceType"]
}
```

这些字段必须同时存在于 API 的 `pageRequest/createRequest/updateRequest`，运行时在查询、
新增、更新三个路径统一合并；不得只用于筛选而在保存时丢失。

当 `apiContract` 指向机器 JSON，或页面 `api.md` 内含 `wl-api-contract` 机器块时，S6 会自动
核对 query/columns/formSections、create 必填字段、固定上下文和多资源绑定。纯展示字段必须
显式声明 `"contractField": false`，禁止靠字段名白名单或扫描器猜测跳过。

##### `mode` 枚举值

旧版 `pageName/pattern/path/field` 仍会被校验器归一化，但新产物统一使用 `page/mode/dir/name`，避免两套结构继续漂移。

| 值 | 含义 | 典型场景 |
|---|---|---|
| `LIST` | 标准列表页（查询 + 工具栏 + 表格） | 90% 的管理列表 |
| `MASTER_DETAIL` | 主从详情（列表 + 侧边/底部详情区） | 有关联详情的数据 |
| `TREE_LIST` | 左树右表（树形导航 + 右侧表格） | 分类/层级管理 |
| `FORM_TAB` | Tab 表单页（多 Tab 分区展示/编辑） | 单条记录的详情页 |
| `COMPOSITE` | 复合型（多种模式组合） | 特殊复杂页面 |

---

#### query — 查询条件字段

```jsonc
"query": [
  // 文本输入
  {
    "name": "customerName",
    "label": "客户名称",
    "type": "input",
    "constraints": { "maxLength": 100 },
    "constraintSource": "api-contract:models.pageRequest.customerName"
  },

  // 字典下拉
  { "name": "customerType", "label": "客户类型", "type": "dict", "dictCode": "customer_type" },

  // 日期范围（必须有 startName 和 endName）
  {
    "name": "createDate",
    "label": "建立日期",
    "type": "dateRange",
    "startName": "createDateStart",
    "endName": "createDateEnd"
  },

  // 单个日期
  { "name": "planDate", "label": "计划日期", "type": "date" },

  // 数字输入
  { "name": "qty", "label": "数量", "type": "number" },

  // 自定义下拉（非字典，选项固定）
  { "name": "category", "label": "分类", "type": "select", "options": [{ "label": "A类", "value": "A" }] },

  // 树形选择（部门/组织）
  { "name": "deptId", "label": "所属部门", "type": "treeSelect" }
]
```

**`type` 枚举**：`input` | `dict` | `date` | `dateRange` | `number` | `select` | `treeSelect`

**注意事项**：
- 顺序严格按原型/详设从左到右、从上到下排列
- `dateRange` 类型的 `startName` / `endName` 是发给后端的实际字段名
- `dict` 类型必须有 `dictCode`，且以生产/线上已有编码或后端确认为准；不要强制改命名风格，也不要让 AI 猜
- `constraints` 只接受已确认边界；严格模式同时要求 `constraintSource`
- 字符串支持 `minLength/maxLength/pattern`，数值支持
  `minimum/maximum/minExclusive/maxExclusive/step/totalDigits/fractionDigits`

---

#### toolbar — 工具栏按钮

```jsonc
"toolbar": [
  { "label": "新增", "type": "primary", "action": "openModal" },
  { "label": "批量删除", "type": "danger", "action": "batchDelete" },
  { "label": "导出", "type": "plain", "action": "export" },
  { "label": "导入", "type": "plain", "action": "import" }
]
```

##### `type` 与原型颜色对应

| 原型颜色 | type 值 | 说明 |
|---|---|---|
| 蓝色填充按钮 | `primary` | 主要操作：新增、保存、提交 |
| 线框/白底按钮 | `plain` | 次要操作：导出、导入、刷新 |
| 红色按钮 | `danger` | 危险操作：删除、作废 |
| 灰色/默认 | `default` | 辅助操作 |

##### `action` 枚举

| 值 | 含义 |
|---|---|
| `openModal` | 打开新增弹窗（最常用） |
| `batchDelete` | 批量删除已选行 |
| `export` | 导出当前查询结果 |
| `import` | 导入（打开导入对话框） |
| `refresh` | 手动刷新列表 |
| 自定义字符串 | 如 `submit` / `approve`，在 notes 中描述具体行为 |

---

#### columns — 表格列

```jsonc
"columns": [
  // 普通文本列
  { "name": "customerCode", "label": "客户编码", "width": 120 },

  // 字典列（值自动渲染为字典标签）
  { "name": "customerType", "label": "客户类型", "width": 120, "dict": "customer_type" },

  // 可点击列（蓝色链接，点击跳转或打开详情）
  { "name": "customerName", "label": "客户名称", "width": 180, "clickable": true },

  // 日期列
  { "name": "createDate", "label": "建立日期", "width": 120 },

  // 数字列（右对齐）
  { "name": "qty", "label": "数量", "width": 80 }
]
```

**注意事项**：
- 顺序严格按原型表头从左到右排列（不含复选框列和序号列，这两列框架自动添加）
- 可点击列（蓝色链接文字）必须标注 `"clickable": true`，否则会生成为普通文本
- 宽度单位为 px，不确定时可省略（AI/代码模板有默认值）

---

#### operations — 操作列按钮

```jsonc
"operations": [
  { "label": "查看", "action": "view" },
  { "label": "编辑", "action": "edit" },
  { "label": "删除", "action": "delete" }
]
```

**顺序**：原型操作列按钮从左到右的顺序，AI 严格遵守。

**常见 action 值**：`view` | `edit` | `delete` | 自定义（在 notes 描述行为）

---

#### subTables — 内嵌子表

适用于页面中存在关联子表（如"工单明细"、"产品清单"）的情况：

```jsonc
"subTables": [
  {
    "name": "businessInfo",    // 子表的 camelCase 名
    "label": "业务信息",        // 子表的中文标题
    "editable": true,          // 是否可增删行（有新增/删除按钮）
    "inlineEdit": false,       // 是否行内编辑（单元格可直接编辑）
    "columns": [
      { "name": "salesType", "label": "销售别", "width": 80, "dict": "sales_type" },
      { "name": "remark", "label": "备注", "width": 200 }
    ],
    "operations": [
      { "label": "删除", "action": "removeRow" }
    ]
  }
]
```

##### `editable` / `inlineEdit` 判断规则

| 原型特征 | editable | inlineEdit |
|---|---|---|
| 表格上方有"新增"按钮，行内有"删除"链接 | `true` | `false` |
| 表格单元格可直接编辑（显示输入框/下拉） | `true` | `true` |
| 纯展示，无任何编辑入口 | `false` | `false` |
| 只有"导入"按钮填充数据 | `false` | `false` |

---

#### formSections — 表单区块（FORM_TAB 页面 / 弹窗表单）

```jsonc
"formSections": [
  {
    "name": "basicInfo",       // 区块的 camelCase 标识
    "label": "基本信息",        // 区块的中文标题
    "fields": [
      {
        "name": "customerName",
        "label": "客户名称",
        "type": "input",
        "required": true,
        "constraints": { "minLength": 1, "maxLength": 100 },
        "constraintSource": "api-contract:models.createRequest.customerName"
      },
      { "name": "customerType", "label": "客户类型", "type": "dict", "dictCode": "customer_type", "required": true },
      { "name": "remark", "label": "备注", "type": "textarea", "required": false }
    ]
  },
  {
    "name": "statusInfo",
    "label": "状态信息",
    "fields": [
      { "name": "createTime", "label": "创建时间", "type": "text", "required": false, "readonly": true }
    ]
  }
]
```

**字段 `type` 枚举**：`input` | `textarea` | `dict` | `date` | `dateRange` | `number` | `select` | `treeSelect` | `text`（只读展示）

`constraints` 必须同时落实为组件属性与表单 rules；后端契约仍是最终校验边界。
若资料没有明确长度/精度，不得猜值凑齐。

---

#### features — 页面特殊交互开关

```jsonc
"features": {
  "tabSwitch": false,        // 是否有 Tab 切换（分类/视图 Tab，如临时/正式客户）
  "tabItems": [],            // Tab 项列表（tabSwitch=true 时必填）
                             // 格式：[{ "label": "临时客户", "value": "temp" }, ...]

  "viewSwitch": false,       // 是否有视角/视图切换（RadioButton，如管理视角/使用视角）
  "viewItems": [],           // 视角列表（viewSwitch=true 时必填）
                             // 格式：[{ "label": "管理视角", "value": "management" }, ...]

  "hiddenMenu": false,       // 是否隐藏菜单（从列表跳转进入，不在菜单显示）

  "definitionSource": "src/views/domain/definitions"
                             // 可选：data.ts 只重导出共享 pageDefinition 时显式声明

  "lookupFlows": [{          // 可选：进阶查询/选择回填交互契约
    "name": "releasedPlan",
    "triggerAction": "advanced-query",
    "queryOperation": "releasedPlanPage",
    "refreshOnOpen": true,
    "cancelIsolation": true,
    "selectionMode": "single",
    "bindings": [
      { "source": "planNo", "target": "heatNo", "lockAfterSelect": true }
    ]
  }]
}
```

声明 `definitionSource` 后，validate 会核对 `data.ts` 的 import/export 来源，
不会再用旧式 `queryDef/columnsDef` 解析器误报。若项目还需执行共享定义的运行时语义核对，
在 `.wl-skills-validate.json.definitionValidators` 中把该 source 绑定到已有的
`package.json#scripts` 校验脚本；脚本失败时门禁阻断。

若 `query` 或 `columns` 声明了 `dictCode`，生成代码必须在对应字段上显式使用同一
`dictCode`（或平台等价的 `logicValue`）。不得依据字段名或 label 猜测字典，更不得把
业务状态自动归入通用“是否”字典。集中 definitions 场景由 `definitionValidators`
校验真实共享定义；未配置时普通模式提示、`--strict` 阻断。

`lookupFlows` 用于消除“新增误开成进阶查询”“弹窗重复打开仍显示旧数据”“取消后污染
主表单”“选中计划后回填错字段”等问题。S7 只在页面显式声明该能力时启用：

- `triggerAction` 必须匹配 `toolbar[].action`，不按按钮中文猜动作；
- `queryOperation` 必须唯一匹配机器 API 契约中的标准或扩展操作；
- 查询操作必须声明非空 `responseModel`，每个 `source` 必须来自该模型；
- 每个 `target` 必须属于 `createRequest/updateRequest`，选择后是否锁定必须显式声明；
- `refreshOnOpen`、`cancelIsolation`、`selectionMode` 都必须明确，执行器不猜交互生命周期。

通用包不内置具体页面、接口路径或业务字段；没有进阶查询的页面无需声明，行为保持不变。

**tabSwitch vs viewSwitch 的区别**：
- `tabSwitch`：Tab 组件（`el-tabs`），切换时整个查询区+表格都变
- `viewSwitch`：RadioButton 组，通常只改变表格列或查询条件（同一批数据的不同展示视角）

**viewSwitch 时的 columns**：  
当 `viewSwitch: true` 时，不同视角的列定义不同，使用 `viewColumns` 字段：

```jsonc
"viewColumns": {
  "management": [
    { "name": "xxx", "label": "管理字段" }
  ],
  "usage": [
    { "name": "yyy", "label": "使用字段" }
  ]
}
```

---

#### notes — 补充说明

```jsonc
"notes": [
  "客户分类/客户级别的下拉选项按产品线动态变化（客户类型改变后联动）",
  "点击客户编码跳转到'客户详情'页（隐藏菜单页，path: views/mmwr/customer/detail/）",
  "状态信息区（核实状态、创建人等）为只读展示，无编辑入口",
  "删除需二次确认：'确认删除客户[customerName]吗？'"
]
```

`notes` 用于记录**无法完全结构化**的业务规则，包括：
- 联动逻辑（A 字段改变影响 B 字段的选项）
- 特殊权限控制（某按钮仅特定角色可见）
- 跳转关系（点击某字段跳转到哪个页面）
- 二次确认提示文字
- 弹窗/抽屉的特殊行为

---

### 完整示例

```json
{
  "schemaVersion": 1,
  "pageId": "SCREEN_CUSTOMER_ARCHIVE",
  "page": "客户档案",
  "mode": "LIST",
  "dir": "src/views/mmwr/customer/khda/customer-archive/",
  "profileId": "jh4j3-openapi3",
  "protocolVersion": "1.0",
  "apiContract": "contracts/customer-archive.json",
  "openQuestions": [],
  "pagesTs": ["customer-archive", "客户档案"],
  "platformComponents": ["BaseQuery", "BaseTable", "jh-pagination"],
  "newComponents": [],
  "query": [
    { "name": "customerName", "label": "客户名称", "type": "input" },
    { "name": "customerType", "label": "客户类型", "type": "dict", "dictCode": "customer_type" },
    { "name": "enableStatus", "label": "启用状态", "type": "dict", "dictCode": "enable_status" },
    { "name": "createDate", "label": "建立日期", "type": "dateRange", "startName": "createDateStart", "endName": "createDateEnd" }
  ],
  "toolbar": [
    { "label": "新增", "type": "primary", "action": "openModal" },
    { "label": "导出", "type": "plain", "action": "export" }
  ],
  "columns": [
    { "name": "customerCode", "label": "客户编码", "width": 120, "clickable": true },
    { "name": "customerName", "label": "客户名称", "width": 200 },
    { "name": "customerType", "label": "客户类型", "width": 120, "dict": "customer_type" },
    { "name": "enableStatus", "label": "启用状态", "width": 100, "dict": "enable_status" },
    { "name": "createDate", "label": "建立日期", "width": 120 }
  ],
  "operations": [
    { "label": "编辑", "action": "edit" },
    { "label": "删除", "action": "delete" }
  ],
  "subTables": [],
  "formSections": [],
  "features": {
    "tabSwitch": false,
    "tabItems": [],
    "viewSwitch": false,
    "viewItems": [],
    "hiddenMenu": false
  },
  "notes": [
    "客户编码点击后跳转到客户详情页（隐藏菜单页）",
    "删除需二次确认"
  ]
}
```

---

### 自检清单（提交 page-codegen 前）

- [ ] `query` — 字段数量与原型/详设一致，顺序一致
- [ ] `query` — 所有 `dict` 类型都有线上/后端确认的 `dictCode`
- [ ] `query` — 所有 `dateRange` 类型都有 `startName` / `endName`
- [ ] `toolbar` — 按钮数量与顺序与原型一致
- [ ] `toolbar` — `type` 值与按钮颜色匹配（蓝=primary，红=danger，白框=plain）
- [ ] `columns` — 字段数量与表头一致，顺序一致（不含复选框/序号列）
- [ ] `columns` — 可点击列标注了 `"clickable": true`
- [ ] `columns` — 字典列标注了 `"dict": "xxx"`
- [ ] `operations` — 操作按钮数量与顺序与原型一致
- [ ] `subTables` — 每个子表的 `editable` / `inlineEdit` 已正确标注
- [ ] `features.tabSwitch` — 若页面有 Tab，`tabItems` 列表已完整填写
- [ ] `features.viewSwitch` — 若页面有视角切换，`viewItems` 和 `viewColumns` 已完整填写
- [ ] `features.hiddenMenu` — 隐藏菜单页面已正确标注 `true`
- [ ] `notes` — 特殊联动/跳转/权限规则已记录

---

### 手写 page-spec 的使用场景

**适合手写（跳过 prototype-scan）的情况**：
- 没有 Axure 原型，也没有详设文档，只有口头/自然语言描述
- 页面结构极简（如只有几个字段的配置页），不值得走完整扫描流程
- 需要修正 AI 扫描结果时，直接编辑 JSON 比重新描述更精确

**手写后直接传给 page-codegen**：

```
用户：以下是 page-spec，请直接生成代码：
{ "page": "xxx", ... }
```

page-codegen 接受手写 page-spec 作为直接输入，不需要经过 prototype-scan。
