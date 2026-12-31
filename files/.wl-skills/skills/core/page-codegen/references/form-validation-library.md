# 表单校验库接入

页面包含新增、编辑、独立表单或可编辑明细时读取本文件。当前平台使用 Element Plus，
统一接入 `@robot-admin/form-validate` 3.4.1+；不得使用该包的 Naive UI 兼容 API。

## 前置检查

先读取项目 `package.json`：

- 已声明 `@robot-admin/form-validate`：验证声明范围及可解析安装版本均满足 `3.4.1+`
  后继续；低版本阻断，`workspace:*` 等无法判定的范围先人工确认并锁定兼容版本。
- 未声明且本页需要表单规则：在 Pre-flight 列出
  `pnpm add @robot-admin/form-validate@^3.4.1`，经用户确认安装后继续；不得先生成悬空 import。
- 存在已废弃的 `@robot-admin/form-validate-core` 或
  `@robot-admin/form-validate-element`：暂停并提出迁移到单包。

## API 选择

| 场景 | 使用方式 |
| --- | --- |
| 规则只供 Element Plus / BaseForm 实时校验 | `ELEMENT_RULES` / `ELEMENT_COMBOS` |
| 同一规则还用于提交前纯数据校验 | `SPEC_RULES` + `toElementRules` + `validateRecord` |
| 可编辑表格或主从明细批量校验 | `SPEC_RULES` + `toElementRules` + `validateRows` |
| 条件、跨字段或自定义规则 | 优先 `whenSpec` / `compareWithSpec` / `createSpec`，再适配 Element |

禁止使用 `PRESET_RULES`、`RULE_COMBOS`、`NAIVE_COMBOS`、`toNaiveRule(s)`；
它们返回 Naive UI 规则，不适用于当前平台。

## UI-only 表单

```ts
import { ELEMENT_COMBOS, ELEMENT_RULES } from "@robot-admin/form-validate";

export const formRules = {
  customerName: [ELEMENT_RULES.required("客户名称")],
  mobile: ELEMENT_COMBOS.mobile("手机号"),
  email: [ELEMENT_RULES.email("邮箱")], // 非必填，空值放行
};
```

`ELEMENT_COMBOS.mobile()` 表示“必填 + 手机号格式”；非必填字段只用
`ELEMENT_RULES.mobile()`，不要再手写空值判断。

## c_formModal / BaseFormItemDesc

`required: true` 同时承担必填标识、平台必填能力和“仅必填”筛选，必须保留；
格式、长度、数值边界通过 `rules` 使用校验库，不重复手写 required 对象。

```ts
import { ELEMENT_RULES } from "@robot-admin/form-validate";

{
  name: "mobile",
  label: "手机号",
  required: true,
  rules: [ELEMENT_RULES.mobile("手机号")],
}
```

## 实时校验与提交校验共享规则

规则需要复用时，以 `RuleSpec` 为唯一事实源，不分别维护 Element 规则和提交规则：

```ts
import {
  SPEC_RULES,
  numeric,
  toElementRules,
  validateRecord,
  type RuleSpec,
} from "@robot-admin/form-validate";

const materialCodeSpecs: RuleSpec[] = [
  SPEC_RULES.required("物料编码"),
  SPEC_RULES.maxLength("物料编码", 64),
];
const weightSpecs: RuleSpec[] = [
  SPEC_RULES.required("重量"),
  numeric(
    { totalDigits: 16, fractionDigits: 4, min: 0, minExclusive: true },
    "重量",
  ),
];

export const formRules = {
  materialCode: toElementRules(materialCodeSpecs),
  weight: toElementRules(weightSpecs),
};

export async function validateSubmit(form: Record<string, unknown>) {
  return validateRecord(form, {
    materialCode: materialCodeSpecs,
    weight: weightSpecs,
  });
}
```

多行明细使用 `validateRows(rows, ruleMap, { startIndex: 1 })`。嵌套记录必须使用
`validateRecord`，字段键可写 `address.city`、`items[0].qty`；`validateValue` 仅校验单值。

## 约束与边界

- 推荐使用已验证的 3.4.2+（包含 Element 异常收敛和必填元数据修复）；现有 3.4.1
  项目继续兼容，不仅因推荐版本变化阻断。升级后必须验证实际规则和 UI 必填标记。
- 标准预设直接导入，不再封装同义 API。确有历史差异时，可按需一次落盘
  `templates/composables/formRules.ts`：保留原生必填语义和允许相等的时间约束。
  新页面直接用 ELEMENT_RULES；不要复制旧项目兼容逻辑或让各页再实现 callback 适配。
- BaseForm 负责字段与错误展示，验证库负责规则；先查真实组件暴露方法。宿主缺少
  validateField 时可以保留一个原生校验容器；不能写假的 validateField 或改变即时反馈。

- 长度、正则、范围、`DECIMAL(p,s)` 精度必须来自 page-spec/API/数据库/需求契约，
  不得根据字段名或标签猜测。
- 输入控件的 `maxlength/min/max/precision/step` 与校验规则必须来自同一契约。
- 业务特有规则优先用 `createSpec/createAsyncSpec` 表达为 `RuleSpec`，不要直接复制
  callback validator；无法等价迁移的历史规则允许保留，并说明原因。
- 异步查重必须处理接口异常和竞态。当前不把防抖异步 API 作为默认模板；只有项目完成
  失败收敛与并发验证后才可采用。
- 前端校验用于交互反馈，不能替代后端 DTO/Bean Validation。

### 数字录入与展示值

- 原始数值用于比较、计算和提交，格式化文本用于展示。换算单位、缩放和固定小数位由字段契约决定；有前导零的编码及必须保精度的十进制字符串按契约保留。判断空值时区分 `null`、`undefined`、空字符串和合法 `0`。录入值为空时保留接口约定的空值，列表可按约定显示占位。
- 编辑器自动钳制或四舍五入如果会吞掉约定校验，把范围/精度交给共用校验，而让控件保留用户输入。必填、回显和提交验证使用同一字段；错误文案直接说清字段、边界和精度，例如“切割长度最大为 9999.99，仅支持 2 位小数”。在页面或接口异常处理链的一处输出同一次错误。
- 可编辑明细的提示靠近出错行和字段。验证新增、存量编辑回显、手工覆盖计算值、清空、零值、最大值及超限/超精度；同步核对显示、提交载荷和合法值原样保存。涉及行定位与恢复时见 [BaseTable 行身份](../../../../standards/12-base-table.md#行身份和选择范围)。
