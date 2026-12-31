# FORM_ROUTE：复杂表单独立路由页

> 见 SKILL.md 主文件（约束 + 按钮规则 + Mock 规范等共用规则）。

> 复杂表单（多 Tab、多子表、独立布局）使用独立路由而非弹窗。
> 表单页 `data.ts` **不继承 `AbstractPageQueryHook`**，改为导出 `useXxx` Composable。
> 需在 `pages.ts` 单独注册路由，路径规则见"FORM_ROUTE 表单页"章节。
> 子表单 rules 必须遵循 `references/form-validation-library.md`：Element UI-only
> 使用 `ELEMENT_RULES`，跨 Tab/明细提交复用时使用 RuleSpec + `validateRecord/validateRows`。

## 默认范式：单一 BaseForm 的独立表单

普通表单优先使用这个范式：字段及规则在 data.ts，就近维护真实业务；平台校验缺口
通过项目一次落盘的 `composables/useBaseForm.ts` 补齐。该模板已在真实 Vue 3.2.47
宿主验证：依赖 BaseFormItem 的公开 onMounted 钩子及 Element Plus 的 formContextKey，
不读取私有组件引用。先核实实际组件契约，未提供钩子的旧宿主继续使用其有效实现。
存在多个关联子表或特殊布局时，再选择下方多 Tab/历史实现，不机械改写已有页面。
API_CONFIG、字段及初值均按已确认的接口替换；这里展示最小名称维护场景。

### data.ts（可直接编译的结构）

```typescript
import { proxyRefs, ref } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { getAction, postAction, putAction } from "@jhlc/common-core/src/api/action";
import type { BaseFormItemDesc } from "@jhlc/common-core/src/components/form/common/type";
import { ELEMENT_RULES } from "@robot-admin/form-validate";
import { useBaseForm } from "@/composables/useBaseForm";

interface RecordForm { id?: string; name: string; }
export const API_CONFIG = {
  detail: "/[服务]/[资源]/getById/",
  save: "/[服务]/[资源]/save",
  update: "/[服务]/[资源]/updateById"
};
export const formItems: BaseFormItemDesc[] = [
  { name: "name", label: "名称", showColon: false, placeholder: "请输入名称", required: true,
    rules: [ELEMENT_RULES.required("名称", "blur")] }
];

/** 维护当前记录与提交状态；字段由 BaseForm 渲染，每个页面独立创建状态。 */
export const useRecordForm = () => {
  const router = useRouter();
  const formApi = useBaseForm();
  const page = proxyRefs({
    formApi,
    formItems: formApi.bindFields(formItems),
    loading: ref(false),
    form: ref<RecordForm>({ name: "" }),
    // 编辑载入完整明细，保存时保留接口返回的记录身份。
    load: async (id: string) => {
      page.loading = true;
      try {
        const response = await getAction(API_CONFIG.detail + encodeURIComponent(id), {});
        page.form = response.data;
      } finally { page.loading = false; }
    },
    // 先校验，再构造接口允许的载荷；失败时保留输入，并恢复按钮状态。
    save: async () => {
      if (page.loading || !(await formApi.validate().catch(() => false))) { return; }
      page.loading = true;
      try {
        const payload = { name: page.form.name, ...(page.form.id ? { id: page.form.id } : {}) };
        if (page.form.id) {
          await putAction(API_CONFIG.update, payload);
        } else {
          await postAction(API_CONFIG.save, payload);
        }
        ElMessage.success("保存成功");
      } finally { page.loading = false; }
    },
    cancel: () => { formApi.resetFields(); router.back(); }
  });
  return page;
};
```

### index.vue

```vue
<template>
  <div v-loading="page.loading" class="app-container app-page-container record-form-page">
    <BaseForm v-bind="page.formApi.attrs" :form="page.form" :items="page.formItems" :columns="2" size="small" />
    <div class="page-toolbar">
      <el-button type="primary" size="small" :loading="page.loading" @click="page.save">保存</el-button>
      <el-button size="small" @click="page.cancel">取消</el-button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted } from "vue";
import { useRoute } from "vue-router";
import { useRecordForm } from "./data";
const page = useRecordForm();
const route = useRoute();
onMounted(() => {
  const { id } = route.query;
  if (typeof id === "string" && id) { void page.load(id); }
});
</script>
<style scoped lang="scss">
@import "./index.scss";
</style>
```

### index.scss

```scss
.record-form-page {
  overflow-y: auto;
}
.page-toolbar {
  display: flex;
  gap: 8px;
  margin-top: 16px;
}
```

字段达到“全部/仅必填”场景时复用 `useFormRequiredOnly`，见 `references/form-ui.md`；
有分区时直接复用 c_formSections，有多 Tab 时复用对应场景。不要为这个简单表单再建
包装组件或万能配置模型。模板控件直接使用项目已配置的自动导入，不重复 import C_/c_。
需要即时跨字段错误反馈时调用 `page.formApi.validateField("字段名")`；验证库只提供
规则，原生表单负责触发及显示错误。`bindFields` 保留原字段挂载回调，在计算字段列表
的最终结果上调用即可。每个独立 BaseForm 创建一个适配器，动态字段卸载后自动释放
上下文；不与 `no-form` 混用，不为接入而添加外层 el-form。存量迁移先对照标签、
必填星号、三档尺寸、错误区域及 blur/change 时机；`data-form-size` 可保留历史表单
布局尺寸，新增页面无需复制某个业务的间距覆盖。

## 兼容范式：多个 Tab 与既有独立布局

#### data.ts

```typescript
import { getAction, postAction, putAction } from "@jhlc/common-core/src/api/action";
import { ElMessage } from "element-plus";
import { useRouter } from "vue-router";  // ✅ 仅用于 router.back()

export const API_CONFIG = {
  getById: "/[服务缩写]/[资源名]/getById/{id}",
  save: "/[服务缩写]/[资源名]/save",
  update: "/[服务缩写]/[资源名]/updateById",
  submit: "/[服务缩写]/[资源名]/submit"
} as const;
const resolveApiPath = (template: string, id: string) =>
  template.replace("{id}", encodeURIComponent(id));

export function use[PageName]Form(tabsRef: any) {
  const router = useRouter();
  const loading = ref(false);
  const isEdit = ref(false);
  const currentId = ref<string>("");

  async function loadDetail(id: string) {
    loading.value = true;
    isEdit.value = true;
    currentId.value = id;
    try {
      const res = await getAction(resolveApiPath(API_CONFIG.getById, id), {});
      if (res?.data) tabsRef.value?.loadData(res.data);
    } finally {
      loading.value = false;
    }
  }

  async function handleSave() {
    const valid = await tabsRef.value?.validate();
    if (!valid) { ElMessage.warning("请完善必填项"); return; }
    loading.value = true;
    try {
      const formData = tabsRef.value?.collectFormData();
      const payload = isEdit.value ? { ...formData, id: currentId.value } : formData;
      const res = isEdit.value
        ? await putAction(API_CONFIG.update, payload)
        : await postAction(API_CONFIG.save, payload);
      ElMessage.success("保存成功");
      const savedId = typeof res === "string" ? res : res?.id;
      if (!isEdit.value && savedId) {
        currentId.value = savedId;
        isEdit.value = true;
      }
    } finally {
      loading.value = false;
    }
  }

  function handleCancel() {
    router.back();  // ✅ back() 允许，不影响菜单激活
  }

  return { loading, isEdit, loadDetail, handleSave, handleCancel };
}
```

#### index.vue

```vue
<template>
  <div class="app-container app-page-container" v-loading="loading">
    <div class="page-header">
      <span class="page-title">[页面标题]</span>
      <span class="page-tag page-tag--add">新增</span>
      <!-- 仅当 page-spec 字段 ≥10 且混合必填/非必填时生成 -->
      <el-checkbox v-model="showRequiredOnly" class="only-required-check"
        >只看必填项</el-checkbox
      >
    </div>
    <div class="page-toolbar">
      <el-button type="primary" size="small" @click="handleSave">保存</el-button>
      <el-button size="small" @click="handleCancel">取消</el-button>
    </div>
    <c_[业务名]Tabs
      ref="tabsRef"
      mode="add"
      :required-only="showRequiredOnly"
    />
  </div>
</template>

<script setup lang="ts">
import { useRoute } from "vue-router";
import { use[PageName]Form } from "./data";
import c_[业务名]Tabs from "@/components/local/c_[业务名]Tabs/index.vue";

const tabsRef = ref();
const route = useRoute();
const showRequiredOnly = ref(false);
const { loading, loadDetail, handleSave, handleCancel } = use[PageName]Form(tabsRef);

onMounted(() => {
  const id = route.query.id as string;
  if (id) loadDetail(id);
});
</script>

<style scoped lang="scss">
@import "./index.scss";
</style>
```

多 Tab 子组件不能只接收 prop。每个拥有 `formItems + formRef` 的子表单必须实际过滤：

```vue
<template>
  <BaseForm ref="formRef" :form="form" :items="visibleItems" />
</template>

<script setup lang="ts">
import { ref, toRef } from "vue";
import { useFormRequiredOnly } from "@/hooks/useFormRequiredOnly";

const props = defineProps<{ requiredOnly: boolean }>();
const formRef = ref();
const { visibleItems } = useFormRequiredOnly(formItems, formRef, {
  requiredOnly: toRef(props, "requiredOnly")
});
</script>
```

单一 `BaseForm` 页面不需要父子传值，直接在页面调用 composable 并用
`canToggleRequiredOnly` 控制开关，完整代码见 `references/form-ui.md`。

---

### Template C: FLAT_DETAIL 平铺详情页

> 适用场景：单页平铺 Section 式详情/编辑页面（无 Tab 组件），如「临时客户档案详情」。
> 与 Template B 的区别：不使用 `c_[业务名]Tabs`，而是直接在 `el-form` 中按 Section 分块铺设表单字段。

#### C-1 data.ts 模板

```typescript
import { getAction, postAction } from "@jhlc/common-core/src/api/action";
import { ElMessage, ElMessageBox } from "element-plus";
import { useRouter } from "vue-router";
import type { TableColumnDesc } from "@/types/page";
import { defineColumns, renderOps } from "@agile-team/wl-skills-ui/runtime";

export const DETAIL_TABLE_CID = "[pageAbbr]-[base36Timestamp]-sub1";

export const API_CONFIG = {
  getById: "/sale/[业务名]/getById/{id}",
  save: "/sale/[业务名]/save"
  // ...其他业务操作
} as const;
const resolveApiPath = (template: string, id: string) =>
  template.replace("{id}", encodeURIComponent(id));

export const OPTS = {
  // 下拉选项集合
  // [字段名]: [{ label: "显示文本", value: "值" }]
};

export function createDetailColumns(removeRecord: (row: any) => void): TableColumnDesc<any>[] {
  return defineColumns([
    { type: "index", label: "序号", width: 60, align: "center" },
    { label: "[明细字段]", name: "[detailField]", cid: `${DETAIL_TABLE_CID}-[detailField]`, minWidth: 120 },
    {
      label: "操作",
      name: "_action",
      cid: `${DETAIL_TABLE_CID}-action`,
      width: 100,
      fixed: "right",
      align: "center",
      defaultSlot: ({ row }: any) =>
        renderOps([
          { type: "del", onClick: () => removeRecord(row) }
        ])
    }
  ] as any) as TableColumnDesc<any>[];
}

export interface [PageName]Form {
  id: string;
  // ...所有字段
}

/** 空白表单初值；只放类型安全的空值/业务已确认默认值，不放演示数据。 */
export function createEmptyForm(): [PageName]Form {
  return {
    id: ""
    // ...所有字段的空值或已确认默认值
  };
}

export function use[PageName]Detail() {
  const router = useRouter();
  const loading = ref(false);
  const form = reactive<[PageName]Form>(createEmptyForm());

  function addRecord() {
    form.[列表字段].push({ id: `temp_${Date.now()}` });
  }

  function removeRecord(row: any) {
    form.[列表字段] = form.[列表字段].filter((item: any) => item.id !== row.id);
  }

  const detailColumns = createDetailColumns(removeRecord);

  async function loadDetail(id: string) {
    loading.value = true;
    try {
      const res = await getAction(resolveApiPath(API_CONFIG.getById, id), {});
      if (res?.data) Object.assign(form, res.data);
    } finally {
      loading.value = false;
    }
  }

  async function handleSave() {
    loading.value = true;
    try {
      await postAction(API_CONFIG.save, { ...form });
      ElMessage.success("保存成功");
    } finally {
      loading.value = false;
    }
  }

  function handleCancel() { router.back(); }

  return { loading, form, detailColumns, addRecord, loadDetail, handleSave, handleCancel };
}
```

#### C-2 index.vue 模板

```vue
<template>
  <div class="app-container [page-class]" v-loading="loading">
    <!-- 标题栏 -->
    <div class="title-bar">
      <span class="customer-name">{{ form.[标题字段] }}</span>
      <el-tag
        type="warning"
        effect="plain"
        size="small"
        >{{ form.[状态字段] }}</el-tag
      >
    </div>

    <!-- 工具栏 -->
    <div class="page-toolbar">
      <el-button type="primary" size="small" @click="handleSave">保存</el-button>
      <!-- ...其他按钮 -->
      <el-button size="small" @click="handleCancel">返回</el-button>
    </div>

    <el-form :model="form" label-position="top" class="detail-form">
      <!-- 头部信息网格 -->
      <div class="header-info">
        <el-row :gutter="12">
          <el-col :span="4">
            <el-form-item label="[字段名]">
              <el-input v-model="form.[字段]" size="small" placeholder="请输入[字段名]" disabled />
            </el-form-item>
          </el-col>
          <!-- ...更多头部字段 -->
        </el-row>
      </div>

      <!-- Section: 按业务分块，每个 Section 一个 .form-section -->
      <div class="form-section">
        <div class="section-title">[分区名称]</div>
        <el-row :gutter="12">
          <el-col :span="[n]">
            <el-form-item label="[字段名]">
              <el-input v-model="form.[字段]" size="small" placeholder="请输入[字段名]" />
            </el-form-item>
          </el-col>
          <!-- ...更多字段 -->
        </el-row>
      </div>

      <!-- 子表格 Section（如跟进记录） -->
      <div class="form-section">
        <div class="section-title">[表格标题]</div>
        <BaseTable
          render-type="agGrid"
          :cid="DETAIL_TABLE_CID"
          :data="form.[列表字段]"
          :columns="detailColumns"
          :height="300"
        />
        <div class="add-row-btn" @click="addRecord">+ 新增行</div>
      </div>
    </el-form>
  </div>
</template>

<script setup lang="ts">
import { useRoute } from "vue-router";
import { use[PageName]Detail, OPTS, DETAIL_TABLE_CID } from "./data";

const route = useRoute();
const {
  loading,
  form,
  detailColumns,
  addRecord,
  loadDetail,
  handleSave,
  handleCancel
} = use[PageName]Detail();

onMounted(() => {
  const id = route.query.id as string;
  if (id) loadDetail(id);
});
</script>

<style scoped lang="scss">
@import "./index.scss";
</style>
```

#### C-3 index.scss 要点

```scss
.[page-class] {
  padding: 0 !important;
  display: flex;
  flex-direction: column;
  overflow: hidden;

  .list-page__pager {
    display: flex;
    justify-content: flex-end;
    margin-top: 8px;
  }

  .title-bar {
    /* 标题 + 状态 Tag，灰色背景 */
  }
  .page-toolbar {
    /* 按钮行，白底，底部边框 */
  }
  .detail-form {
    flex: 1;
    overflow-y: auto;
    padding: 0 16px 16px;
  }
  .header-info {
    padding: 12px 0 4px;
    border-bottom: 1px solid #f0f2f5;
  }
  .form-section {
    margin-top: 16px;
    .section-title {
      border-left: 3px solid var(--el-color-primary);
      padding-left: 10px;
      font-weight: 600;
    }
  }
  .add-row-btn {
    color: #409eff;
    cursor: pointer;
    margin-top: 8px;
  }
  .el-form-item {
    margin-bottom: 10px;
  }
}
```

---

## Template D: MULTI_TABLE — 多表联动实绩页

> 适用场景：多个 BaseTable 上下/左右联动，选中上表行驱动下表查询。
> 典型页面：精整实绩（抛丸/倒棱/矫直/酸洗/剥皮/检验/包装）、加热管理（装炉/出炉）、剔钢操作。
>
> 项目中已有两种落地方式：
>
> - **配置驱动模板组件**：`FinishingAchievementTemplate`（7 个精整页面共用）
> - **独立页面编排**：`mmwr-heating-management`、`mmwr-steel-stripping-operations`

### D-0 核心特征

| 特征                              | 说明                                                            |
| --------------------------------- | --------------------------------------------------------------- |
| **多 AbstractPageQueryHook 实例** | 每个表格区域一个实例，各自管理 `list/page/queryParam/columns`   |
| **主从联动**                      | 选中上表行 → 调用下表实例的 `selectByPlan(row)` 驱动查询        |
| **可拖拽分隔**                    | `<jh-drag-row :top-height="N">` 上下分隔，可嵌套                |
| **Tab 切换**                      | `<el-tabs type="border-card">` 或 `<jh-tabs>` 切换录入/查询视角 |
| **操作区**                        | 在上下表之间放置 `BaseForm` + 按钮，或 `BaseToolbar`            |
| **懒加载**                        | Tab 切换时才加载对应数据，避免首次全量查询                      |

### D-1 判断何时使用配置驱动 vs 独立编排

| 条件                                            | 方式                                                         |
| ----------------------------------------------- | ------------------------------------------------------------ |
| 3+ 页面布局完全相同，仅 API/工序代码/列不同     | 提取 `src/components/template/XxxTemplate/`，页面仅传 config |
| 页面布局有显著差异（不同 Tab 结构、不同表数量） | 独立页面，在 data.ts 中定义多个 `createXxxPage()`            |

### D-2 配置驱动模板组件结构（参考 FinishingAchievementTemplate）

```
src/components/template/[TemplateName]/
├── index.vue       ← 模板组件（接收 config prop）
├── data.ts         ← createXxxPage() 工厂函数
├── types.ts        ← 配置类型定义（ApiConfig, ColumnsConfig, UiConfig 等）
├── index.scss      ← 模板样式
└── README.md       ← 使用说明

src/views/.../[page-name]/
├── index.vue       ← <TemplateName :config="xxxConfig" />（极简）
└── data.ts         ← export const xxxConfig: FinishingAchievementConfig = { ... }
```

**types.ts 要点**：

```typescript
export interface XxxTemplateConfig {
  api: Record<string, string>; // 各表格 API 端点
  processCode: string; // 工序标识，用于查询参数
  query?: {
    plan?: {
      items: BaseQueryItemDesc<any>[];
      defaultParams?: Record<string, any>;
    };
  };
  columns?: {
    planColumns: TableColumnDesc<any>[];
    detailColumns: TableColumnDesc<any>[];
  };
  ui?: Partial<UiConfig>; // 可选 UI 覆盖（Tab 标题、区域标题等）
}
```

**页面 data.ts 要点**（仅配置，不写逻辑）：

```typescript
import type { XxxTemplateConfig } from "@/components/template/XxxTemplate/types";

export const xxxConfig: XxxTemplateConfig = {
  api: { planList: "/mmwr/...", materialList: "/mmwr/..." },
  processCode: "PW",
  query: { plan: { items: [...], defaultParams: { firstProcess: "D", subBacklogCode: "PW" } } }
};
```

### D-3 独立编排页面结构（参考 mmwr-steel-stripping-operations）

**data.ts 要点**（多个 createPage 工厂函数）：

```typescript
// 上表
export function createEntryPage() {
  return new (class extends AbstractPageQueryHook {
    constructor() { super({ url: { list: API_CONFIG.planList }, page: { current: 1, size: 10 } }); }
    queryDef() { return [...]; }
    toolbarDef() { return []; }
    columnsDef() { return [...]; }
  })();
}

// 下表（主从联动）
export function createEntryBottomPage(rejectForm: any) {
  const Page = new (class extends AbstractPageQueryHook {
    constructor() { super({ url: { list: API_CONFIG.detailList } }); }
    queryDef() { return []; }
    toolbarDef() { return [...]; }
    columnsDef() { return [...]; }
    // 关键：由上表行驱动查询
    async selectByPlan(planRow: any) {
      this.queryParam.value.loNo = planRow.loNo;
      this.queryParam.value.lotNo = planRow.lotNo;
      await this.select();
    }
  })();
  return Page;
}
```

**index.vue 要点**：

```vue
<template>
  <div class="app-container app-page-container [page-class]">
    <el-tabs v-model="activeTab" type="border-card">
      <el-tab-pane label="录入" name="entry">
        <jh-drag-row :top-height="420">
          <template #top>
            <BaseQuery :form="..." :items="..." @select="..." @reset="..." />
            <BaseTable
              ref="..."
              :data="..."
              :columns="..."
              highlight-current-row
              @current-change="handleRowClick"
            />
            <div class="list-page__pager"><jh-pagination ... /></div>
          </template>
          <template #bottom>
            <BaseToolbar v-if="selectedRow" size="small" :items="..." />
            <el-empty
              v-if="!selectedRow"
              description="请先在上方列表中选择一行数据"
            />
            <BaseTable v-else ref="..." :data="..." :columns="..." />
            <div class="list-page__pager"><jh-pagination ... /></div>
          </template>
        </jh-drag-row>
      </el-tab-pane>
      <el-tab-pane label="查询" name="query" lazy>
        <!-- 标准 LIST 模式 -->
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import {
  createEntryPage,
  createEntryBottomPage,
  createQueryPage,
} from "./data";

const activeTab = ref("entry");
const selectedRow = ref(null);

const EntryPage = createEntryPage();
const { tableRef, page, queryParam, list, queryItems, columns, select } =
  EntryPage;

const BottomPage = createEntryBottomPage();
const {
  list: bottomList,
  columns: bottomColumns,
  select: bottomSelect,
  selectByPlan,
} = BottomPage;

const handleRowClick = (row: any) => {
  selectedRow.value = row;
  if (row) selectByPlan(row);
};

onMounted(() => select());
watch(activeTab, (tab) => {
  if (tab === "query") QueryPage.select();
});
</script>
```

### D-4 index.scss 要点

```scss
.[page-class] {
  .section-header {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 8px 0;
  }
  .section-header .title-bar {
    width: 3px;
    height: 14px;
    background: var(--el-color-primary);
    border-radius: 1px;
  }
  .section-header .section-title {
    font-size: 14px;
    font-weight: 600;
    margin: 0;
  }
  .empty-tip {
    padding: 40px 0;
  }
  .operation-area {
    padding: 8px 0;
  }
  .operation-buttons {
    display: flex;
    gap: 8px;
    margin: 8px 0;
  }
  .results-container {
    display: flex;
    gap: 16px; /* 左右分栏时 */
  }
  .results-container .section {
    flex: 1;
    min-width: 0;
  }
}
```

---
