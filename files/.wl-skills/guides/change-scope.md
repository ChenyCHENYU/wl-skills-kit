# 批量页面与菜单排序的范围验收

仅在批量页面改动或菜单排序任务启用，复用 `task → validate/MCP → status` 的同一 runId。普通单页任务不增加这些检查。静态扫描不能证明页面行为，组件引用不代表独立页面已覆盖。

批量范围与实际校验使用同一工程边界。扫描目录中另有独立工程时，`separateProjects` 列出需要从各自根目录处理的路径。子工程的修改不会使外层页面的单独验收失效。原计划页面后来拆成子工程时，请按新的归属重新规划。

## 批量页面

先运行 `wl-skills task "统一给工位页面增加查询反馈" --target src/views/station --json --run-id <id>`，将目标替换为实际业务目录。用 `--target .` 查看全项目候选。完整清单和文件哈希保存在本地 `recordPath`，`--detail summary` 最多展示 10 条选中记录，常规输出最多展示 200 条。遍历上限为 4000 个文件，单文件 2 MiB、总计 32 MiB，遇到超限或符号链接会提示证据不完整。

- `baseline.pages` 保留 `src/views`、`src/pages`、`pages` 及 WL 预设自定义 `page.root` 下的 `index.vue` 候选。核对 `affectedPages` 时也要看共享组件之外的独立页面。
- WL 预设会把证据充分的 `页面/components/子项/index.vue` 列入 `linkedComponents`，随所属页面验收。该项须由父页直接导入，有组件输入或事件声明，且未发现页面声明或路由证据。可查看 `owner` 和 `importedBy` 核对归属。修改子组件后需要重新验证父页行为。
- 直接指定子项、在 `--page-scope` 中声明子项、识别到路由或证据不足时，子项仍单独核对。路由或引用关系变化时会重新判定。自建注册机制请按实际情况显式声明。RobotAdmin 沿用项目清单，不推断 WL 子组件归属。

按需求、页面注册/路由与独立页实现核对候选，创建项目内 JSON，再用同 runId 重新 task：

```json
{
  "basis": "工位与配料站都属于本次查询反馈范围；已核对注册表与独立页面",
  "verifierInputs": ["scripts/fixtures/query-feedback.json"],
  "affectedPages": [
    {"path": "src/views/station", "expectation": "查询成功显示一次成功反馈，失败不显示成功反馈"},
    {"path": "src/views/batching", "expectation": "独立配料站查询同样显示成功反馈，空结果有明确提示"}
  ],
  "excludedPages": [
    {"path": "src/views/settings", "reason": "设置页，无本次工位查询能力"}
  ]
}
```

```sh
wl-skills task "统一给工位页面增加查询反馈" --page-scope checks/query-pages.json --run-id <id> --json
wl-skills validate src/views --run-id <id> --json
wl-skills status --run-id <id> --json
```

`batch-page-inventory` 检查范围、功能预期和未声明或排除页面的实际修改。扫描根内除已归属的组件外，每个候选都要归入影响页或提供排除理由。未分类候选会列出并保持待检查。大项目可在清单中声明 `scanRoots:["src/views/selected-domain"]` 并在 `basis` 说明需求范围。工具不会从 affectedPages 反推候选全集，完整基线仍保留根外候选。

缩小扫描根时，清单也会核对任务明确提到的页面路径、唯一的静态页面名称/编号、静态路由，以及根外页面对指定或已修改共享文件的直接导入。发现这种可核对的根外关联时，扩大扫描根并纳入该页，或在 `excludedPages` 说明经确认的排除依据。动态路由、间接依赖、自动组件注册和业务语义仍按项目实际补充核对。

`batch-page-coverage` 对照每个影响页的当前 `index.vue` 实际扫描记录。扫描部分目录、缺少页面或只执行 grep 均不能证明完整覆盖。范围未闭合时不运行或采信逐页功能验证。

`batch-page-behavior` 在未执行功能测试时保持待验收，不能用文档或模型自报置为通过。可以显式选用项目已有且不超过2MiB的 JS 测试适配脚本：

```sh
wl-skills validate src/views --run-id <id> --page-verifier scripts/check-query-pages.cjs --json
```

工具显示/记录实际 Node 命令、项目目录、脚本 SHA，使用参数数组、无 shell、30 秒及 1 MiB 输出上限。脚本从 stdin 接收 `{pages:[{path,expectation}],fingerprint}`；应调用项目真实测试并断言成功/失败/空结果等适用行为，输出：

```json
{"pages":[{"path":"src/views/station","status":"passed","assertions":3},{"path":"src/views/batching","status":"passed","assertions":3}]}
```

退出非零、少页、重复页、零断言、断言失败、源码在验证中变化均不采信；源码或验证脚本后续变化会使旧结果失效。测试适配器的断言真实性与场景质量仍要评审，不能编写恒为真的脚本充数。不传该参数不会自动执行项目脚本。MCP 对应 `wls_task.pageScope`、`wls_validate_page.pageVerifier`。

复用行为证据时取同一源码和范围的最近一次实际结果。指纹覆盖源码和依赖清单，也覆盖范围清单可选的 `verifierInputs`。用这个数组声明检验脚本依赖的项目内测试文件、配置和夹具，最多 64 个普通文件，单文件 2 MiB、合计 8 MiB。运行前读取哈希，执行后及读取状态时重新核对。依赖缺失、越界或在验证期间变化时结果无效，依赖后续变化须重新验证。未声明的辅助输入及远程数据仍须在真实场景另行核对。

统一协议/harness 通过 `task` 的 `context.pageScope` 传范围清单路径；复用原有 `context` 扩展，不增加新的执行器参数。协议 `execute(validate)` 只做原静态检查，功能仍待验证；需要主动运行功能脚本时使用上述 CLI/MCP 显式参数，不因协议调用静默执行项目脚本。

共享样式、表格或查询交互批量整改时，按每页的真实功能写 `expectation`。例如“无溢出时无外层横滚，窄窗口下表格可横滚至末列，工具栏位置稳定”，或者“默认区间首屏只请求一次，重置能查询，失败保留旧结果”。分页、表格偏好恢复、选取弹窗焦点和应用宿主几何用项目既有浏览器测试核对；静态扫描结果仍单独记录。未接入实际宿主或测试环境时把相应断言保留为待验收。

### 声明必须逐项回执的浏览器检查

对于已经纳入逐页验收的布局与交互，可以为影响页增加可选 `browserChecks`。其中使用不重复的 kebab-case ID 标识项目已有浏览器用例；例如真实数据下无空滚条、窄视口能滚到末列、保留用户列宽分别使用各自 ID。

```json
{"path":"src/views/station","expectation":"可用宽度不足时，可横滚到最后一列","browserChecks":["table-reaches-last-column"]}
```

显式选用的 `page-verifier` 会在 stdin 的对应页面收到 `browserChecks`，应执行项目浏览器用例，或核对真实浏览器报告对应同一源码、范围和当前检查 ID，再映射为逐项结果。例如：

```json
{"pages":[{"path":"src/views/station","status":"passed","assertions":1,"browserChecks":[{"id":"table-reaches-last-column","status":"passed"}]}]}
```

声明后，`validate` 缺少当前有效结果时返回非零，`status` 标记相应检查待验收。已返回的结果若缺项、重复、包含未知 ID 或失败，也会阻断 `validate`。通用断言计数、静态检查和页面级 `passed` 不能替代逐项结果。同一源码、范围和脚本指纹的有效结果可按原流程复用；变更检查 ID 后，复用同 runId 重新 `task` 并执行验证。没有声明的页面沿用既有逐页结果格式。Kit 核对声明与回执的对应关系，实际浏览器执行及断言内容由项目测试和适配脚本负责。

## 仅调整菜单顺序

先定位菜单的真实数据源；页面注册表（如 `vite/plugins/shared/pages.ts`）不当然是菜单数据。仅排序不授权改页面目录、注册分组、组件路径、路由、权限或接口。应保留项目现有分组和路径。

`task "调整菜单顺序"` 自动保存页面源码、pages 注册表和 `src/router` / `src/routes` 基线。`validate`、`status` 会对照新增/删除/改名和内容变化；发现越界保持失败。它检测外部编辑，不能拦截编辑器直接写磁盘，也不自动恢复可能属于用户的改动。

MCP 使用 `wls_menu_upsert({orderOnly:true,items:[{id:"已有ID",orderNum:3}]})`，只接受已有 ID 和整数顺序；从查询快照保留其他字段，预览/应用均拒绝创建和其他字段。匹配菜单排序 task 的 MCP 调用自动进入该模式，并在源码边界未通过时停止写入。仍复用查询、planHash 预览、明确确认、漂移检查与回查；不生成新的页面或重排注册分组。

排序回查同时核对提交行的名称、图标、隐藏、缓存、权限等受保护字段，识别接口等价的数值及布尔编码。发现变化时列出菜单 ID 和具体字段，结果标记为部分完成。

实际发生排序写入的父级也会回查同组未提交菜单，复用现有写前和写后查询。发现同组条目字段变化、出现或查不到时，单独报告及标记部分完成。报告描述所观察到的变化，具体原因需结合后台记录核对。

未显式传 runId 的 MCP 调用承接当前已判定任务，避免每次调用随机另起链路。当前存在范围约束时，不能仅填一个未经过 task 的新 runId 绕开；确有独立任务时先明确 task，再使用其 runId。范围约束不能替代宿主对用户授权和任务切换的判断。

项目若用另一份本地菜单排序配置，只在已确认的数据源和授权字段中调整；本检查不自动猜测配置所有权或放开路由结构。实际需要改注册/路由属于另一项明确授权任务。
