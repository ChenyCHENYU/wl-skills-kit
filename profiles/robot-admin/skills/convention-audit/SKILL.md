---
name: convention-audit
description: 核查 RobotAdmin 的页面命名、表格行标识、分页和现有项目约定。
---

# RobotAdmin 页面检查

先定位项目根和此次改动范围，读取项目 `AGENTS.md`。同页可同时使用 `C_Table` 和 `MachTable`，两者分别核对实际来源、静态绑定和运行表现。

用 `wl-skills validate-page <页面路径> --strict --json --run-id <任务ID>` 核对目标页面。查看回执定位命名、根节点、行标识、分页和未解析绑定，确认检查实际读了哪些文件。核对本次交付的文件头、自动导入和按钮语义。

项目声明已就绪时可加 `--typecheck`，Kit 会沿项目的 TypeScript 引用图运行 `vue-tsc`。需要生成声明或验证项目原生类型检查时，用 `wl-skills verify-project --run-id <任务ID> --check typecheck` 执行任务中计划的 Bun 脚本。格式、样式和其他相关用例按同一任务回执逐项核验。真实布局、权限菜单、主题和标签往返以实际运行环境的结果为准。用 `wl-skills status --run-id <任务ID>` 查看执行和证据。
