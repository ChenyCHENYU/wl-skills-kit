<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ChenyCHENYU/wl-skills-kit/main/assets/wl-kit-logo-dark.svg" />
    <img src="https://raw.githubusercontent.com/ChenyCHENYU/wl-skills-kit/main/assets/wl-kit-logo.svg" width="100%" alt="WL skills-kit · World Leading · Frontend Engineering" />
  </picture>
</p>

<p align="center"><strong>把需求、API 契约、Vue 页面与工程校验连起来，让 AI 按项目规范交付。</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@agile-team/wl-skills-kit"><img src="https://img.shields.io/npm/v/@agile-team/wl-skills-kit?color=315E9F&label=npm" alt="npm version" /></a>
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522-172634" alt="Node.js 22 or later" />
  <img src="https://img.shields.io/badge/Vue-3-315E9F" alt="Vue 3" />
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> · <a href="#一次任务怎么完成">任务流程</a> · <a href="#常用操作">常用操作</a> · <a href="./docs/agent-pipeline-runbook.md">工作流手册</a>
</p>

## 你可以用它做什么

Kit 面向**已接入的 PC Vue 3 / Web 管理端**。在实际项目根目录安装，多项目工作区中的每个工程独立判断。UniApp、小程序、App、PDA 和移动 H5 沿用各自工具链。AI Skill 模板包 v2.35.0 提供 14 条编码规范、14 个 AI Skill 和 40 个 MCP Tool。可用能力取决于项目绑定，可用 `wl-skills profile --json` 查看。[项目适用范围](./docs/project-scope.md) · [选择项目预设](./docs/kit-profiles.md)

| 我想做 | 从这里开始 |
| --- | --- |
| 把原型或详设变成页面 | [页面交付工作流](./docs/agent-pipeline-runbook.md) |
| 查规范、修问题或复用已有页面 | [检查、机械修复与模板复用](./files/.wl-skills/guides/usage.md) |
| 管理菜单、字典、角色或动作权限 | [平台业务配置](./docs/business-closure-playbook.md) |
| 生成、校验或部署审批流模板 | [审批流快速上手](./files/.wl-skills/skills/sync/approval-flow/USAGE.md) |
| 让 Codex、ZCode 或其他编辑器使用 Kit | [编辑器与 MCP 接入](./files/.wl-skills/guides/mcp-setup.md) |
| 确认 AI 用了哪个 Skill 和工具 | [读懂执行回执](./docs/result-reading.md) |

## 快速开始

在实际业务项目根运行。使用 Node.js 22 或以上版本，安装命令可换成项目现用的包管理器。

```sh
pnpm add -D -E @agile-team/wl-skills-kit
pnpm exec wl-skills profile --kit-profile wl-jh
pnpm exec wl-skills init --kit-profile wl-jh --hosts codex
pnpm exec wl-skills check
```

默认使用 `compact`。项目保存选中宿主的入口和 `.wl-skills/state/kit/` 状态，具体规范、Skill 和模板从本地 npm 包按需读取。使用多个编辑器时替换 `--hosts`，需要 MCP 时加 `--mcp`，安装前可用 `--dry-run` 看具体变化。[接入、升级和清理](./files/.wl-skills/guides/usage.md) · [编辑器诊断](./files/.wl-skills/guides/mcp-setup.md)

## 一次任务怎么完成

给编辑器一句目标和范围，例如「审计 `src/views/orders` 的查询页，输出具体问题，修正后复扫」。也可以直接执行同一条 CLI 路径，示例路径请替换成真实页面目录。

```sh
RUN_ID=orders-audit
pnpm exec wl-skills task "审计订单页面" --target src/views/orders --run-id "$RUN_ID" --json
# 根据 notice 里的实际 Skill 和规则处理，再运行检查。
pnpm exec wl-skills validate src/views/orders --run-id "$RUN_ID" --json
pnpm exec wl-skills status --run-id "$RUN_ID" --json
```

`task` 判定要做什么，`validate` 真正检查页面，`status` 显示执行过的工具、已查文件和待核验项。需要类型验证时加 `--typecheck`。查看编辑器是否找得到入口可运行 `wl-skills doctor-host --host codex --json`，判断本次有没有使用则看同一 `runId` 的真实工具回执。[执行与验证状态](./docs/result-reading.md)

平台业务配置按「查询 → 预览 → 明确确认 → 写入 → 回读」走。审批流可先离线生成候选，平台导入、参数更新和启用是各自独立的操作。连接配置、哪些写操作可用以及怎样恢复，见对应能力指南。[业务操作](./docs/business-closure-playbook.md) · [审批流](./files/.wl-skills/skills/sync/approval-flow/USAGE.md)

## 常用操作

以下命令均可在前面加 `pnpm exec`，使用项目安装的版本。

| 目的 | 命令 |
| --- | --- |
| 检查页面 | `wl-skills validate-page src/views/orders` |
| 预览机械修复 | `wl-skills fix src/views/orders --dry-run` |
| 快速了解项目 | `wl-skills snapshot --path src/views --limit 50 --json` |
| 检索已有蓝图 | `wl-skills template search --domain produce --min-quality 70 --json` |
| 查看审批流操作 | `wl-skills flow --help` |
| 预览升级后的入口变化 | `wl-skills update --dry-run` |
| 读取当前版本的公开命令、Skill 和 MCP 参数 | `wl-skills protocol describe --json` |

## 按需深入

[完整文档索引](./docs/index.md)提供输入规范、批量范围验收、宿主维护、Harness 集成和历史版本入口。已用 Gate 的团队可走它的统一门禁接入。[Gate 快速接入](https://github.com/ChenyCHENYU/wl-skills-gate#快速接入)

Kit 可独立使用。按业务选用 [Design](https://github.com/ChenyCHENYU/wl-skills-design)、[UI](https://github.com/ChenyCHENYU/wl-skills-ui)、[BD](https://github.com/ChenyCHENYU/wl-skills-bd) 和 [Test](https://github.com/ChenyCHENYU/wl-skills-test)。

维护者 CHENY。项目使用 `UNLICENSED`；问题反馈请附包版本、Node 版本、执行命令和最小复现。[Issues](https://github.com/ChenyCHENYU/wl-skills-kit/issues)
