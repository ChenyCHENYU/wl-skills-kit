# CHANGE_HISTORY：变更历史查询

> 见 SKILL.md 主文件（约束 + 按钮规则 + 项目 Mock 策略等共用规则）。本模板默认真实接口优先，不因缺少路由参数自动进入 Mock。


> 适用场景：左侧为变更历史时间线列表，右侧为变更详情（复用业务域组件如 `c_customerTabs`，view 模式只读）。
> 特征识别：原型中出现"变更记录"左面板 + "变更详情"右面板的双栏布局；左侧每条记录含类型（数据新增/数据变更）、时间、人员。

#### 识别规则

- 原型出现**左窄右宽双栏**布局
- 左侧为**时间线 / 历史记录列表**（含彩色圆点 + 类型 + 时间 + 人员）
- 右侧为**详情区域**（只读 view 模式），复用表单页的业务组件
- 页面为**隐藏菜单**，由表单页跳转而来

#### 文件结构

```
[kebab-name]-change-history/
├── index.vue     ← 双栏布局（左面板 + 右面板 + 业务组件）
├── data.ts       ← useChangeHistory composable + 真实接口状态
├── index.scss    ← 双栏 flex 布局样式
└── api.md        ← 接口约定
```

#### data.ts 模板

```typescript
import { getAction } from "@jhlc/common-core/src/api/action";
import { useRouter } from "vue-router";
import { ref, type Ref } from "vue";
import type DomainTabs from "@/components/local/c_[domainTabs]/index.vue";

export const API_CONFIG = {
  changeHistoryList: "/[服务缩写]/[资源]/changeHistory/queryPage",
  getById: "/[服务缩写]/[资源]/changeHistory/getById/{id}",
  getDiffById: "/[服务缩写]/[资源]/changeHistory/getDiffById/{id}"  // 获取旧版比对数据
} as const;
const resolveApiPath = (template: string, id: string) =>
  template.replace("{id}", encodeURIComponent(id));

export interface HistoryRecord {
  id: string;
  changeType: string;
  changeTime: string;
  changePerson: string;
}

/** 管理变更记录选择与详情展示。 */
export function useChangeHistory(tabsRef: Ref<InstanceType<typeof DomainTabs> | undefined>) {
  const router = useRouter();
  const loading = ref(false);
  const historyLoading = ref(false);
  const historyList = ref<HistoryRecord[]>([]);
  const selectedId = ref<string>("");
  /** 按单据读取变更记录并展示第一条的详情。 */
  async function loadHistoryList(applyId: string) {
    historyLoading.value = true;
    try {
      const res = await getAction(API_CONFIG.changeHistoryList, { applyId });
      historyList.value = res?.records || res?.data?.records || [];
      if (historyList.value.length > 0) {
        await loadHistoryDetail(historyList.value[0].id);
      }
    } finally {
      historyLoading.value = false;
    }
  }

  /** 展示指定变更记录及对比内容。 */
  async function loadHistoryDetail(id: string) {
    selectedId.value = id;
    loading.value = true;
    try {
      const res = await getAction(resolveApiPath(API_CONFIG.getById, id), {});
      tabsRef.value?.loadData(res?.data || res);
      const diffRes = await getAction(resolveApiPath(API_CONFIG.getDiffById, id), {});
      const diff = diffRes?.data || diffRes;
      if (diff) {
        tabsRef.value?.loadDiffData(diff);
      } else {
        tabsRef.value?.clearDiffData();
      }
    } finally {
      loading.value = false;
    }
  }

  /** 只在选择不同记录时重新查询。 */
  function handleSelectHistory(item: HistoryRecord) {
    if (item.id === selectedId.value) { return; }
    loadHistoryDetail(item.id);
  }

  /** 返回上一个页面。 */
  function handleCancel() { router.back(); }

  return { loading, historyLoading, historyList, selectedId, loadHistoryList, handleSelectHistory, handleCancel };
}
```

#### index.vue 模板

```vue
<template>
  <div class="app-container [page-class]">
    <!-- 左侧：变更历史记录面板 -->
    <div v-loading="historyLoading" class="history-panel">
      <div class="history-panel__header">变更记录</div>
      <div class="history-panel__list">
        <div v-for="item in historyList" :key="item.id" class="history-card"
          :class="{ 'is-active': item.id === selectedId }" @click="handleSelectHistory(item)">
          <span class="history-card__dot"
            :class="item.changeType.includes('新增') ? 'is-add' : 'is-change'"></span>
          <div class="history-card__content">
            <div class="history-card__type">{{ item.changeType }}</div>
            <div class="history-card__date">{{ item.changeTime }}</div>
            <div class="history-card__person">{{ item.changePerson }}</div>
          </div>
        </div>
        <div v-if="!historyList.length && !historyLoading" class="history-empty">暂无变更记录</div>
      </div>
    </div>
    <!-- 右侧：变更详情面板 -->
    <div v-loading="loading" class="detail-panel">
      <div class="page-header">
        <span class="page-title">[实体]变更详情</span>
        <span class="page-tag page-tag--change">变更</span>
        <span class="page-tag page-tag--status">未审核</span>
      </div>
      <div class="page-toolbar">
        <el-button size="small" @click="handleCancel">取消</el-button>
      </div>
      <div class="detail-panel__body">
        <DomainTabs ref="tabsRef" mode="view" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useRoute } from "vue-router";
import { ElMessage } from "element-plus";
import { useChangeHistory } from "./data";
import { onMounted, ref } from "vue";
import DomainTabs from "@/components/local/c_[domainTabs]/index.vue";

const tabsRef = ref<InstanceType<typeof DomainTabs>>();
const route = useRoute();
const { loading, historyLoading, historyList, selectedId, loadHistoryList, handleSelectHistory, handleCancel } = useChangeHistory(tabsRef);

onMounted(() => {
  const id = route.query.id as string;
  if (id) {
    loadHistoryList(id);
  } else {
    ElMessage.warning("缺少业务主键，无法查询变更历史");
  }
});
</script>

<style scoped lang="scss">
@import "./index.scss";
</style>
```

#### index.scss 模板

```scss
.[page-class] {
  display: flex !important;
  padding: 0 !important;
  height: 100%;
  overflow: hidden;

  .history-panel {
    width: 200px; flex-shrink: 0;
    border-right: 1px solid #e4e7ed;
    display: flex; flex-direction: column; overflow: hidden; background: #fff;
    &__header { padding: 12px 16px; font-size: 14px; font-weight: 600; border-bottom: 1px solid #e4e7ed; flex-shrink: 0; }
    &__list { flex: 1; overflow-y: auto; padding: 4px 0; }
  }

  .history-card {
    display: flex; align-items: flex-start; padding: 10px 16px; cursor: pointer;
    border-left: 3px solid transparent; transition: background 0.15s; gap: 8px;
    &:hover { background: #f5f7fa; }
    &.is-active { background: #ecf5ff; border-left-color: #409eff; }
    &__dot { width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; flex-shrink: 0;
      &.is-add { background: #409eff; }
      &.is-change { background: #e6a23c; }
    }
    &__content { flex: 1; min-width: 0; }
    &__type { font-size: 13px; font-weight: 500; color: #303133; line-height: 18px; }
    &__date { font-size: 12px; color: #909399; line-height: 18px; }
    &__person { font-size: 12px; color: #606266; line-height: 18px; }
  }

  .history-empty { padding: 32px 16px; text-align: center; color: #909399; font-size: 13px; }

  .detail-panel {
    flex: 1; overflow: hidden; display: flex; flex-direction: column; background: #fff;
    &__body { flex: 1; overflow-y: auto; padding: 0 16px 16px; }
  }

  .page-header {
    display: flex; align-items: center; padding: 10px 16px; flex-shrink: 0;
    .page-title { font-size: 16px; font-weight: 600; margin-right: 10px; }
    .page-tag { display: inline-block; padding: 1px 8px; font-size: 12px; border-radius: 4px; margin-right: 8px;
      &--change { background-color: var(--el-color-primary-light-9); color: var(--el-color-primary); border: 1px solid var(--el-color-primary-light-7); }
      &--status { background-color: var(--el-color-warning-light-9); color: var(--el-color-warning); border: 1px solid var(--el-color-warning-light-7); }
    }
  }

  .page-toolbar { padding: 0 16px 8px; flex-shrink: 0; }
}
```

#### 导航方式

从表单页跳转到变更历史页（隐藏 → 隐藏），**必须使用 `location.href`**：

```typescript
const HISTORY_ROUTE = "/[subModule]/[kebabName]ChangeHistory";
function handleChangeHistory() {
  const router = envConfig()?.router;
  if (!router) { ElMessage.error("路由未初始化，请刷新页面重试"); return; }
  location.href = router.resolve({ path: HISTORY_ROUTE, query: { id: currentId.value } }).href;
}
```

> ⚠️ 不可使用 `useRouter().push()`，原因参见 §FORM_ROUTE 导航规则。

---
