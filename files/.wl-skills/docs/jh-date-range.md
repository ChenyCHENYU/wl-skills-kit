# jh-date-range - 日期范围选择组件

> 平台统一的日期范围选择组件，封装常用日期范围选择交互与默认格式，适用于查询条件、统计分析等需要选择开始/结束日期的场景

## 📦 组件位置

```ts
import "@jhlc/common-core";
```

组件已全局注册，可直接在模板中使用 `<jh-date-range />`。

---

## 基本用法

### 1️⃣ 选择日期范围（最常用）

```vue
<template>
  <jh-date-range
    v-model="query.dateRange"
    start-placeholder="开始日期"
    end-placeholder="结束日期"
  />
</template>

<script setup lang="ts">
import { ref } from "vue";

const query = ref({
  dateRange: []
});
</script>
```

> ⚠️ **重要**：`jh-date-range` **没有**单值 `placeholder` 属性，只有 `startPlaceholder`（kebab: `start-placeholder`）和 `endPlaceholder`（`end-placeholder`）。使用 `placeholder` 不会生效。

---

### 2️⃣ 查询条件中使用（推荐）

```vue
<jh-date-range
  v-model="query.createDateRange"
  start-placeholder="创建开始日期"
  end-placeholder="创建结束日期"
  clearable
/>
```

---

## Props 属性

| 参数                            | 说明                         | 类型                                             | 默认值             |
| ------------------------------- | ---------------------------- | ------------------------------------------------ | ------------------ |
| modelValue / v-model            | 绑定值（开始/结束数组）      | `Array<string \| Date>`                          | `[]`               |
| beginValue / v-model:beginValue | 开始日期（可拆分绑定）       | `string \| Date`                                 | -                  |
| endValue / v-model:endValue     | 结束日期（可拆分绑定）       | `string \| Date`                                 | -                  |
| startPlaceholder                | 开始日期占位（**没有单值 placeholder**） | `string`                              | 运行时默认 |
| endPlaceholder                  | 结束日期占位                 | `string`                                         | 运行时默认 |
| type                            | 范围选择器类型               | `"daterange" \| "monthrange" \| "datetimerange"` | `"daterange"`      |
| format                          | 绑定值格式（返回给 v-model） | `string`                                         | 运行时默认 |
| showFormat                      | 显示格式                     | `string`                                         | 运行时默认 |
| rangeSeparator                  | 分隔符                       | `string`                                         | 运行时默认 |
| status                          | 控件状态（禁用/只读请用此属性，非 `disabled`） | `"default" \| "disabled" \| "readonly"` | `"default"` |
| clearable                       | 是否可清空                   | `boolean`                                        | `true`             |

> **关联组件**：lib 中另有独立的 `DateTimeRangeComponent`（`jh-date-time-range`），用于"日期+时间"范围（`type="datetimerange"`）。本组件 `type="datetimerange"` 时行为一致，二者均可用。

> **新增提示**: 除了使用 `v-model` 绑定数组外,还可以使用 `v-model:beginValue` 和 `v-model:endValue` 分别绑定开始和结束日期,这在某些场景下更加灵活。

---

## Events 事件

| 事件名            | 说明               | 回调参数                                 |
| ----------------- | ------------------ | ---------------------------------------- |
| update:modelValue | v-model 更新时触发 | `(value: Array<string \| Date>) => void` |
| update:beginValue | 开始日期更新时触发 | `(value: string \| Date) => void`        |
| update:endValue   | 结束日期更新时触发 | `(value: string \| Date) => void`        |
| blur              | 失去焦点时触发     | `() => void`                             |

---

## 常见场景

### 场景 1：列表查询时间范围（推荐）

```vue
<jh-date-range v-model="query.bizDateRange" start-placeholder="业务开始日期" end-placeholder="业务结束日期" />
```

---

### 场景 2：统计报表筛选

```vue
<jh-date-range v-model="query.statRange" start-placeholder="统计开始" end-placeholder="统计结束" />
```

有默认日期区间时，让输入框、校验和请求读取同一个查询模型。从同一默认工厂生成首次和重置用的区间；控件的占位或显示格式不会进入查询值。业务自然日按约定时区取值，日期、月份和带时间区间在请求边界按接口契约序列化。当日区间是否允许相同起止、空区间和最大跨度均按业务契约判断。

首屏约定自动查询时，在真实默认条件就绪后提交一次，避免挂载和条件监听重复请求。重置按约定恢复默认区间或清空，再由同一查询入口决定是否请求。校验对照提交时的区间快照，失败或旧请求返回时按页面约定保留已展示结果。验证默认值直接点搜索、清空、多次重置、修改后再搜索、日期相同与边界值。区分等待条件、请求中、查询成功无记录与请求失败的提示。

---

### 场景 3：BaseQuery 配置式用法（推荐）

```ts
// data.ts 查询项配置
export const queryItems: BaseQueryItemDesc<any>[] = [
  {
    name: "createDateTime",
    startName: "createDateTimeStart", // 开始字段（自动拆分）
    endName: "createDateTimeEnd",     // 结束字段（自动拆分）
    label: "创建日期",
    component: () => {
      return {
        tag: "jh-date",
        type: "daterange",
        rangeSeparator: "至",
        showFormat: "YYYY-MM-DD",
        format: "YYYY-MM-DD"
      };
    }
  }
];

// 运行时框架会自动拆分为 startName 和 endName 两个字段：
// query.createDateTimeStart = "2026-01-01"
// query.createDateTimeEnd = "2026-01-31"
```

### 场景 4：使用 defaultValue 预设值（源码内置）

框架在 `BaseQueryItemDesc` 中内置了丰富的日期范围预设值，配合 `startName` / `endName` 使用：

```ts
export const queryItems: BaseQueryItemDesc<any>[] = [
  {
    name: "dateRange",
    startName: "startDate",
    endName: "endDate",
    label: "业务日期",
    defaultValue: "recentDay7",  // 默认选中近 7 天
    component: () => ({ tag: "jh-date", type: "daterange" })
  },
];
```

**全部可用预设值**（源码 `setFormDefaultValue`）：

| 预设值                                | 说明                                     |
| ------------------------------------- | ---------------------------------------- |
| `"recentDay3"`                        | 近 3 天（startDate ~ 明天）                |
| `"recentDay7"`                        | 近 7 天（startDate ~ 明天）                |
| `"recentDay30"`                       | 近 30 天（startDate ~ 明天）               |
| `"recentDay3Datetime"`                | 近 3 天（含时分秒 00:00:00 ~ 23:59:59）  |
| `"rangeDatetimeToday"`                | 今天（00:00:00 ~ 23:59:59）               |
| `"rangeDayCurrentMonth1ToToday"`      | 本月 1 号 ~ 今天                           |
| `"rangeDayCurrentMonth1ToLastDay"`    | 本月 1 号 ~ 本月最后一天                   |
| `"rangeDatetimeCurrentMonth1ToLastDay"` | 本月 1 号 ~ 本月最后一天（含时分秒）       |

> **单字段预设值**（非范围）：`"currentDay"` | `"currentMonth"` | `"currentYear"` | `"currentDept"`

### 场景 5：与后端接口参数映射

```ts
// v-model 方式
query.dateRange = ["2026-01-01", "2026-01-31"]

// 请求参数建议拆分传递
params: {
  startDate: query.dateRange?.[0],
  endDate: query.dateRange?.[1]
}

// 或使用 beginValue/endValue 方式
query.beginDate = "2026-01-01"
query.endDate = "2026-01-31"

// 请求参数直接使用
params: {
  startDate: query.beginDate,
  endDate: query.endDate
}
```

---

## 与 el-date-picker 对比

### 使用 jh-date-range（推荐）

```vue
<jh-date-range v-model="query.dateRange" />
```

✅ 统一默认格式  
✅ 简化配置  
✅ 风格一致

### 使用 el-date-picker（不推荐）

```vue
<el-date-picker
  v-model="query.dateRange"
  type="daterange"
  value-format="YYYY-MM-DD"
  format="YYYY-MM-DD"
  range-separator="至"
  start-placeholder="开始日期"
  end-placeholder="结束日期"
/>
```

❌ 配置繁琐  
❌ 每处都要重复写默认格式  
❌ 风格不统一

---

## 最佳实践

### 1️⃣ 统一返回字符串格式（强烈推荐）

```vue
<jh-date-range v-model="query.dateRange" format="YYYY-MM-DD" />
```

避免 Date / string 混用，接口参数更稳定

---

### 2️⃣ 查询条件建议 always clearable

```vue
<jh-date-range v-model="query.range" clearable />
```

---

### 3️⃣ 请求参数建议拆分传递

```ts
const [startDate, endDate] = query.value.dateRange || [];
request({
  url: "/api/queryPage",
  params: { startDate, endDate }
});
```

---

### 4️⃣ 与单日期选择区分使用

- 单个日期：`jh-date`
- 日期范围：`jh-date-range`

---

## 注意事项

1. **v-model 为数组**
   - 必须使用数组字段接收
   - 推荐默认 `[]`

2. **format 决定返回类型**
   - 默认 `"YYYY-MM-DD"` 字符串数组
   - 不建议返回 Date（容易引入时区/格式问题）

3. **后端字段建议统一**
   - 强烈建议后端使用 `startDate/endDate` 两个字段接收

---

## 🎯 真实项目示例

### 示例 1：列表查询

```vue
<jh-date-range v-model="query.createDateRange" />
```

### 示例 2：报表筛选

```vue
<jh-date-range v-model="query.statRange" />
```

---

## 🚀 快速开始

1. 使用数组字段绑定 v-model（如 `dateRange`）
2. 默认返回 `"YYYY-MM-DD"` 字符串数组
3. 请求参数拆分成 start / end 传递

**推荐作为平台统一的日期范围选择组件使用！**
