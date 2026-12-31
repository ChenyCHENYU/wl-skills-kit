# 选择项目预设

Kit 为已接入的 PC Vue 管理端提供同一个安装包。每个项目独立选择一套预设，任务路由和运行中的工具按目标项目取用资料。

| 标识 | 使用场景 |
| --- | --- |
| `wl-jh` | 已采用 WL/JH 体系的管理端。提供现有 BaseTable/AG Grid 检查、场景生成和平台能力。 |
| `robot-admin` | RobotAdmin 管理端试用。已验证普通远程列表生成、表格与本地路由校验，并在隔离浏览器中验证标签往返。复杂编辑生成和生产联调仍待验证。 |

未确认时提供临时通用检查模式 `common`。每个项目根单独绑定包内登记的预设，同一工作区可以有不同预设的项目。

在目标项目根运行预览。使用项目现有包管理器安装 Kit。以下示例为 RobotAdmin 所用的 Bun。

```sh
bun add -d --exact @agile-team/wl-skills-kit
bun run wl-skills profile --kit-profile robot-admin --json
bun run wl-skills init --kit-profile robot-admin --hosts codex --dry-run
bun run wl-skills init --kit-profile robot-admin --hosts codex
```

新项目可运行 `wl-skills init`，终端会列出包内登记的预设，输入编号后才保存；回车可稍后选择。CI、编辑器调用和 `--dry-run` 提示识别结果，并等待明确的 `--kit-profile` 指令。初始化 Kit 入口后，仍可随时运行 `wl-skills profile` 查看依据并确认。

存量项目的建议取自本项目声明的依赖、组件注册和抽样页面。两套均有实际使用证据时，显示各自证据并提示核对适用范围。旧版 Kit 存量项目可沿用已有 WL 规则，显式绑定由用户确认。识别结果通过 `profile --json` 或任务回执查看。团队也可以评审并提交 `package.json` 的 `wlSkills.kit.profile` 绑定。

`compact` 安装保留宿主薄入口。`expanded` 额外展开当前预设的可读资源。包内清单指向运行时使用的规则；项目原有的指令、API 和路由资料仍由项目维护。切换预设时，`update --kit-profile <标识> --dry-run` 会列出受管资源变动，增量安装继续保留用户自改文件。

项目的 ESLint Flat Config 优先生效。`wl-jh` 的 `expanded` 安装在缺少配置时生成模板。退出 `wl-jh` 或改用 `compact` 时，Kit 移除可核验的自有 ESLint 配置和 Husky 区块。保留团队脚本、修改过的配置和来源未核实的旧文件，安装回执会指出需要人工核对的路径。RobotAdmin 的宿主入口使用项目的 Bun 约定。

## 项目只配置差异

项目绑定 `wlSkills.kit.profile` 后即可使用包内默认值。公司项目按需在现有 `package.json` 的 `wlSkills` 下合并以下字段，保留原有宿主和其他包的设置。若团队使用 `.wl-skills/config.json`，在其根节点写 `kit`。已有 `package.json#wlSkills` 时只读该处。

```json
{
  "kit": {
    "profile": "wl-jh",
    "options": {
      "page": { "root": "src/modules" },
      "components": { "pagination": "el-pagination" },
      "validation": { "mockPolicy": "required" }
    }
  }
}
```

| 选项 | 默认值 | 作用 |
| --- | --- | --- |
| `page.root` | `src/views` | 默认扫描目录，限本工程 `src/` 下的目录。明确指定的目标优先。 |
| `components.pagination` | `jh-pagination` | 也可选 `el-pagination`。本工程需声明 Element Plus。列表生成、提取和 K10 校验使用同一选择。 |
| `validation.mockPolicy` | `optional` | 可设 `required` 或 `disabled`。兼容 `.wl-skills-validate.json` 的旧设置，两处显式声明须一致。 |
| `validation.exemptions` | `[]` | 仅对指定页面的 K3 或 K10 生效，不含子页面。每项须包含项目相对目录 `page`、`rule`、至少五字的 `reason` 和 UTC 截止日 `until`（YYYY-MM-DD 含当日）。到期需要复核。 |

当前 WL 生成器只支持 `page.structure=three-files`、`table.component=BaseTable` 和 `table.renderer=agGrid`。未适配的组合会提示冲突。项目配置不能添加工具、执行脚本或改写包内规则。切换到其他预设前移除 WL 专用选项。项目依然需要对配置文件实施评审。

```sh
wl-skills config show
wl-skills config explain components.pagination
wl-skills config diff --json
wl-skills config doctor
```

`show` 给出生效值与来源，`diff` 只列出不同于包内默认的选项，`doctor` 发现错误返回非零。CI 可额外对比受保护提交，覆盖旧配置的排除路径、豁免、校验器和交付契约。收紧 Mock 要求、撤销已有豁免和缩减排除范围可直接通过这项对比。新增豁免、改变扫描目录和放宽要求需先评审。没有受保护基线时，本地诊断无法判断团队是否批准了配置变更。

## 从请求到页面

以“生成订单列表，只预览”为例，先查看回执中的技能、目标、下一步和 `runId`。仅预览时不会写入页面。确认后用同一 `runId` 明确生成目标。多步操作保持 `--run-id` 一致。已确认的场景可用下列方式复验。

```sh
wl-skills task "生成订单列表" --target src/modules/orders --run-id orders-list
wl-skills scenario validate --input orders.scenario.json --json
wl-skills scenario render --input orders.scenario.json --output src/modules/orders --run-id orders-list
wl-skills scenario render --input orders.scenario.json --output src/modules/orders --run-id orders-list --confirm
wl-skills scenario verify --input orders.scenario.json --page src/modules/orders --run-id orders-list
wl-skills validate src/modules/orders --run-id orders-list
wl-skills status --run-id orders-list
```

只在 `ready=true`、预览文件和接口确认无误后执行带 `--confirm` 的写入。非默认分页由 `scenario from-spec` 固定到场景的 `paginationComponent`，手工准备的场景需显式填写。默认旧场景仍按原内容复验。生成成功和字节一致分别有回执，接口资料、项目类型检查和交互仍须实际验收。

## 验证预设变更

受保护的 CI 可传入已批准的目标分支提交 SHA，将已批准的预设用于当前代码的校验。

```sh
bun run wl-skills validate --strict --json --profile-base "$APPROVED_TARGET_SHA"
```

CI 负责拉取基线提交，并固定可信 Kit 发行物。发现绑定变化时，检查按基线预设执行，并报告待确认的预设变更。各包通过自己的公开协议报告能力；`wl-skills protocol describe --project <路径>` 显示项目的有效目录，未绑定项目时的包目录可用于集成发现。

页面校验会提示实际导入了另一预设专用运行时依赖的文件和行号。共享组件和纯类型导入可以继续使用。任务中的显式组件要求与绑定冲突时，回执会提示先确认组件或项目绑定。

自动场景复验按当前项目或 CI 基线的预设检查，只读取当前项目的文件。需要查验旧产物时，可显式执行 `scenario verify --input <场景文件> --page <页面目录>`，结果属于历史生成器。切换预设后，用原 `runId` 重新运行 `task` 可保留历史，同时为当前计划记录新的校验证据。

RobotAdmin 的合并门禁同时指定改动范围：

```sh
bun run wl-skills validate --strict --json \
  --profile-base "$APPROVED_TARGET_SHA" --changed-from "$APPROVED_TARGET_SHA"
```

`--changed-from` 使用目标提交与当前 `HEAD` 的共同祖先，检查到 `HEAD` 的新增和改动文件，并把删除的页面纳入本地路由复核。它需要足够的 Git 历史与干净的提交检出，由 CI 指定基线。回执包含三个提交 SHA、改动和覆盖数量以及实际读取的适用文件。静态检查漏读改动文件或缺少项目规范、自动导入声明时，命令返回非零。需要自动导入声明时先运行项目本身的类型准备。动态绑定、真实菜单和交互行为继续按项目用例验收。常规项目扫描仍用于查看存量问题。

RobotAdmin 批量改动使用同一份页面清单和同一 `runId`。先准备项目内包含 `basis`、`affectedPages` 与 `excludedPages` 的 JSON，再传入 `task --page-scope <file.json>`。静态校验逐页对照实际读取的入口；项目有对应的逐页验证脚本时，可在同一次任务中显式传入 `validate --page-verifier <script.js>`。

## 在仓库中维护

- `profiles/registry.json` 登记项目可绑定的标识和名称。`profiles/<标识>/profile.json` 声明规则资源、技能、工具、生成器以及可选的覆盖说明。终端选择与安装指引共用此登记。通用资料放在 `profiles/common/`。
- `lib/project/` 负责解析项目和预设。组件检查通过实际导入及配置取证，通用 Vue 解析位于 `lib/adapters/`。各预设各自维护检查与模板，场景命令叶子在 `lib/commands/scenario.js`，公共入口和生成器共用项目边界。
- 新增预设时先用真实页面建立正反用例，再登记经验证的工具和生成能力。通过发行物验证资源是否齐全，以及两个预设在同一进程或工作区交替调用时是否独立。
- 旧 WL 文档、共享契约及生成路径继续用于已有项目引用。历史场景按照其原生成器复验。新生成器记录标识和修订。

## 交付原型和代码

- 路由回执区分原型资料提取、页面规格、开发代码和结果验证。资料提取可作为开发输入。可交互原型需要实际渲染或预览证据，开发代码需要目标项目的检查结果。
- `scenario from-spec` 为 WL [独立表单和录入表单](../files/.wl-skills/docs/scenario-template.md#编辑与提交)选择修订 5，为主从表选择修订 4，普通列表与树表用修订 3，其余 WL 场景用修订 2。存量场景继续按原修订逐字核验。主从表支持[按接口配置关联字段和触发事件](../files/.wl-skills/docs/scenario-template.md#主从表联动)。切换主行、分页和重新查询会清空旧明细，过期请求不能覆盖当前列表、汇总或明细。
- `scenario validate --json` 返回 `ok`（结构有效）、`ready`（生成前置条件满足）和 `gaps`（具体待补条件）。RobotAdmin 普通远程列表要求绑定项目内的读接口。生成前先预览，写入后用项目类型检查和交互验收复核。

### 指定表格实现

| 任务 | Kit 的反馈 |
| --- | --- |
| 依据原型生成订单查询列表 | 在 `wl-jh` 中核对 BaseTable、AG Grid 及项目分页设置。在 `robot-admin` 中核对 C_Table 内置分页和远程读接口。 |
| 使用 MachTable 生成订单列表 | `robot-admin` 检查项目声明的 Vue 适配器及异步、样式入口，回执明确提示场景顶层填写 `"tableComponent": "MachTable"`。缺少依赖或同一任务选了不同组件时会说明原因。`wl-jh` 保持原表格约定。 |
| 检查已用 MachTable 生成的订单列表页面 | 进入当前项目的页面审查。RobotAdmin 核对同步或异步组件的导入、行列属性、分页事件、选择模式和行键。 |

参考其他页面的交互时，明确说明参考范围和目标组件。只要预览或步骤时，在任务中指定“只预览”或“仅说明步骤”。

### RobotAdmin 交付

普通查询使用[修订 4](../profiles/robot-admin/templates/list.scenario.example.json)。需要“点击查看详情”时使用[修订 5](../profiles/robot-admin/templates/list-detail.scenario.example.json)，从当前行的 `detailFields` 只读展示详情。项目 `AGENTS.md` 提供任务约定，[预设规则](../profiles/robot-admin/standards/frontend.md)说明 Kit 支持的工作方式。[生成步骤](../profiles/robot-admin/skills/page-codegen/SKILL.md)列出两种组件各自的前置检查和分页验证。

同一生成任务会核对表格、场景形态和接口。接口或已读取的类型文件改变会使旧回执过期，请在原编号下重新判定并复验。仅复核历史生成文件时，可省略任务编号，继续按原修订进行字节比对。

对改动页运行 `wl-skills validate-page`，再按改动执行项目的 Bun 检查和交互用例。随交付记录场景复验、Kit 检查、项目类型和运行验证的各自结果。真实权限菜单、身份切换和生产联调以对应环境的实际结果为准。

场景写入、复验和页面校验可以复用任务的 `--run-id`。RobotAdmin 的 MCP `wls_status` 默认返回当前阶段和最近的检查摘要，需要输入快照和完整回执时传入 `detail: "full"`。切换绑定后重新连接编辑器的 MCP，使宿主刷新工具列表。

按任务回执提示运行已计划的项目检查，每次选择一项。

```sh
bun run wl-skills verify-project --run-id "$WL_TASK_RUN_ID" --check typecheck
bun run wl-skills status --run-id "$WL_TASK_RUN_ID"
```

命令在当前项目运行实际 Bun 脚本，记录执行参数、退出码和输入证据。任务回执会区分待验证、失败和证据过期。宿主在外部自行调用的命令或 MCP 查询仍由对应环境提供证据。

自动化可用 `status --json --detail summary` 读取同一套阶段和近期检查。保留完整机器回执时沿用 `status --json`。
