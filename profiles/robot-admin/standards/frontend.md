# RobotAdmin 页面约定

从目标项目根读取 `AGENTS.md` 和同域参考页面。开发及验收命令查项目的 `docs/README.md`、`docs/commands.md` 和 `package.json`，使用 Bun。

## 写代码前取证

优先复用实际安装的 RobotAdmin 组件、指令、请求、表单校验、字典、文件、布局和主题能力。已有项目 MCP 且宿主可调用时按需查询。

| 要确认什么 | 项目的查询入口 |
| --- | --- |
| `C_` 组件的 Props、Emits 和插槽 | `list_components`、`get_component_api`，配合安装包公开类型 |
| `MachTable` 组件与表格预设 | 从实际导入核对 `@agile-team/mach-table-vue` 的类型，沿插件注册找到启用的配置（如 `src/config/mach-table.ts`），再对照页面绑定 |
| API 函数与入参、返回值 | `list_api_endpoints` 只作线索。未命中时查 `src/api/` 下的函数声明、子目录、重导出与调用方，核对契约后再决定是否新增 |
| 路由注册与跳转范围 | `list_routes` 提供本地模拟菜单范围，真实菜单用登录后的路由行为验证 |
| 表单预设规则 | `get_preset_rules`，确认结果包含所需声明，再对照已安装的校验库类型 |

宿主无法调用时读取同一项目的组件类型、接口源码或路由入口，并在回执保留 MCP 调用状态。

## 页面、数据与交互

- 命名沿用项目约定。Store 用 `s_…Store`，全局组件用 `C_PascalCase`，项目复用组件用 `c_camelCase`，页面私有组件按 PascalCase 放在模块 `components/` 下。工具文件用 `d_`，组合函数用 `usePascalCase`，请求函数采用动词、资源名和 `Api` 后缀。
- `index.vue` 负责组件接线和短交互，`data.ts` 放共享字段定义、静态配置与纯转换，`index.scss` 按需由 scoped SCSS 引入。状态保留单一来源。只有独立生命周期或确有复用的流程才提取模块。表格、搜索与编辑分别选择所需字段，共用同一业务字段的类型、字典和通用校验。
- 使用 TypeScript、类型化 Props、命名元组 Emits 和 `import type`。覆盖范围以项目的自动导入配置及生成声明为准。领域 Store、页面控制器和页面私有组件显式导入。新增文件按项目要求写完整文件头，包括两处秒级时间和项目路径。
- 业务操作优先使用 `C_ActionBar` 预设。直接使用 `NButton` 时，使用 `#icon` 或 `renderIcon` 加语义图标并保留文字。纯图标按钮提供 `aria-label`，装饰图标标记 `aria-hidden="true"`。
- 路由页面声明稳定的 `defineOptions({ name: ... })`，保留真实承载根节点，把 `C_Density` 放在根容器内。项目有本地模拟路由时可静态检查身份、路径、入口和 `meta.keepAlive`。涉及真实菜单、权限、标签和缓存时使用项目交互测试，确认往返、身份切换、草稿保留和旧请求清理。
- 请求使用项目 `src/api/` 和请求封装，核对输入、分页、返回项及取消信号，分别处理加载、空数据和失败。字典通过应用插件消费，验证身份隔离。主题使用公开 Token，涉及全局样式时运行 `bun run check:styles`，并走查亮暗主题。
- 常规列表优先使用项目的 `C_Table`、`C_Form`。表格使用稳定的业务行键和单一分页控制方。`C_Table` 托管远程分页通过 `pagination-change` 或受控 CRUD 接线，原生分页使用对应回调。`MachTable` 根据实际安装配置、业务场景和显式属性确认行键，再按需验证选择、滚动高度和列配置存储范围。

## 表格组件核对

| 实际组件 | 行与列 | 分页与交互 |
| --- | --- | --- |
| C_Table | `data`、`columns`，也可由受控 CRUD 提供 | 托管远程分页使用 `config.pagination.remote` 和 `@pagination-change`，回调接收 `page`、`pageSize` 两个参数。原生分页继续按原生 API 接线。 |
| MachTable、AsyncMachTable | `rowData`、`columnDefs`，直接传属性或用 `v-bind` | 远程分页使用 `pagination.mode = 'server'`。事件 `@pagination-changed` 传一个对象，取 `event.page`、`event.pageSize`。遇到 `source === 'options'` 核对是否会重复请求。 |

在 C_Table 中通过 `config.actions` 提供行操作。单独声明 `_actions` 列或绑定顶层 `:actions` 都可能让操作按钮消失。MachTable 使用具名导出的组件，行操作通过列的 `render` 提供，默认导出用于安装插件。行选择模式支持 `none`、`single` 和 `multiple`。遇到 `ROBOT-TABLE-API` 时核对当前安装版本和实际导入，保留项目已有表格。自定义封装按自身 API 处理，无法静态判断的绑定用组件和页面用例核实。

## 交付验收

先做 Kit 的目标静态检查，再按改动跑项目的 lint、类型检查和相关测试。动态绑定、身份与主题切换、真实菜单、复杂表格布局各自留下运行证据。批量改动逐个核对目标路由和专用组件，发布前使用项目的 `bun run verify`。本地模拟路由和 Kit 静态结果分别记录其覆盖范围。

单页组件任务可按本地路由匹配 `e2e/*.pw.ts` 中的直接访问用例。先核对用例是否断言本次改动的交互，按项目命令准备最新预览产物，再运行匹配的用例。动态跳转、辅助函数封装的访问需另行核对。
