# MCP 接入与验收

## 开始使用

项目安装本包后，`pnpm exec wl-skills init` 默认给 Codex 配置 MCP。若使用多个客户端，运行 `pnpm exec wl-skills init --hosts codex,gemini,zcode`。后续用 `update --hosts` 传入完整名单，新加入的客户端也默认接入。重载客户端并核对工具列表后，即可试用本地路由和检查。调用菜单、字典等后台服务时再填写连接信息。

Codex、[Gemini CLI](https://geminicli.com/docs/cli/skills/)、ZCode、Cursor 和 [Copilot](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference) 共用 `.agents/skills/wl-skills-kit/SKILL.md`。切换模型无需增加适配文件。组合选择时，Copilot 可复用已有的 AGENTS 引导。选择 [Claude Code](https://code.claude.com/docs/en/skills) 才需要对应的原生目录。完整指令留在包内按需读。

## 可选设置

将下列字段合入项目 `package.json` 的 `wlSkills`，保留已有预设。这个示例只给 Gemini CLI 写入 [MCP 服务配置](https://geminicli.com/docs/tools/mcp-server/)，其他客户端仍可通过技能调用本地命令。

```json
{ "hosts": ["codex", "gemini", "zcode"], "mcpHosts": ["gemini"] }
```

- 未设置 `mcpHosts` 时，为所选且支持项目配置的客户端写入服务。设置后只写入名单与所选客户端的交集，空数组不添加服务。这只影响本包写入的范围，其他客户端仍可自行读取共享文件。
- `update --no-mcp` 停用。已有 `mcp: false` 的项目保留原选择，`update --mcp` 可恢复，并继续遵循 `mcpHosts`。
- 共用同一份项目配置时，各已安装包分别运行 update，BD 保留计划确认。

```sh
pnpm exec wl-skills update --dry-run
# 核对计划后，在已授权的项目内去掉 --dry-run 执行。
pnpm exec wl-skills doctor-host --host gemini --json
pnpm exec wl-skills check
```

Gemini CLI 使用 `.agents/skills`，无需 `GEMINI.md` 或 `.gemini/skills`。如已存在同名入口，先检查来源。仅在已审阅并信任的项目内用 `/skills list`、`/skills reload` 和 `gemini mcp list` 验收。客户端枚举时可能启动已配置的服务，`doctor-host` 只读静态文件，未修改信任、用户级配置或工具审批。

宿主路径、配置格式和现有文件复用由当前包的 host profiles / MCP 安装器决定，不在多份指南维护另一套路径表。原生项目配置契约未核实的宿主会返回手动接入诊断；按诊断提供的官方入口配置，不向猜测的 settings.json/global 路径写入。旧宿主名称和已登记文件可能保留为升级兼容，这不代表仍默认生成旧入口。

## 本地连接信息

公司项目使用 `wl-jh` 时，默认 compact 安装无需生成凭据文件。第一次连接后台，可用 `pnpm exec wl-skills update --mcp` 生成本地模板并写入忽略规则，已有连接文件会保留。模板缺省或待填写不影响本地 MCP 工具。

当前配置在 `.wl-skills/config/kit-sync.local.json`。已有菜单、字典等工具可兼容读取旧 `.wl-skills/skills/sync/env.local.json`，以新路径优先。审批流连接使用新路径和 `flowTemplate` 配置节，具体字段见 [审批流接入](../skills/sync/approval-flow/USAGE.md)。模板会说明基础字段。

```json
{
  "gatewayPath": "https://项目实际网关/api",
  "sysAppNo": "实际应用编码",
  "token": "实际登录凭据，纯Token而非Bearer前缀",
  "environment": "test",
  "menu": {"domainId": "从同环境真实查询取得的应用域ID"},
  "dict": {}
}
```

密钥只在本地文件或 `WL_SKILLS_TOKEN` 环境变量中注入，不写进聊天、受管规则、报告或 Git。沿用模板中的请求头和网络选项；不猜 parentMenuId、应用编码或跨环境复用上下文。`update/clean` 不覆盖、删除本地凭据。

## 从可发现到真实执行

1. 在当前宿主中确认本项目服务已启用；首次批准、重新加载等步骤遵循宿主返回的实际状态。
2. 真实列出工具，并执行一次已授权的只读查询，确认网关、应用、权限及返回语义。配置文件存在和连接指示灯不能证明业务可用。
3. 需要写入时，先查询、预览具体 planHash，确认后由原工具写前重查并写后回查；显示失败、未验证或缺配置就停止相应写入，不从工具名称猜“已成功”。
4. 在同 runId 的 `status` 查看工具执行、后验检查、缺失项和证据新鲜度。菜单排序、批量范围另见 [范围验收](change-scope.md)。

在同一实际项目检查宿主状态。出现多个编辑器时，给 `doctor-host --host` 传具体宿主，例如 `codex` 或 `zcode`。编辑器能发现入口、MCP 连接可用、这次任务实际调用了工具，分别用诊断、真实查询和执行回执核对。
