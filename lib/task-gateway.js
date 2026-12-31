"use strict";

const GATEWAY_PATH = ".agents/skills/wl-skills-kit/SKILL.md";
const { version } = require("../package.json");

function profileScope(profileId) {
  if (profileId === "wl-jh") return "适用于页面生成、代码审查、接口对接，以及批量创建菜单、查角色、分配权限、维护字典和配置审批流。";
  if (profileId === "robot-admin") return "适用于页面审查、路由核对和按已有接口生成普通只读列表。";
  return "代码检查、页面开发先识别项目预设。未确认前不推断生成或业务操作能力。";
}

function taskEntryGuidance(profileId) {
  const fallback = profileId === "robot-admin"
    ? "项目缺少本地执行器时，使用本项目已连接的 MCP，或确认 Kit 依赖版本后按项目的 Bun 约定准备本地入口。"
    : `终端可用但项目缺少本地执行器时，只使用已有的同版本离线缓存 \`npx --offline --yes --package @agile-team/wl-skills-kit@${version} wl-skills task "<任务>" --target <路径> --json --detail summary\`。后续沿用实际入口和版本。`;
  return [
    profileScope(profileId) + "纯视觉问题优先使用本项目已接入的样式检查。不要因为当前打开了 Vue 文件，就给独立的业务操作附加页面检查。",
    "终端可用时在实际项目根运行 `node node_modules/@agile-team/wl-skills-kit/bin/wl-skills.js task \"<任务>\" --target <路径> --json --detail summary`。",
    "终端不可用时，如果当前宿主已连接本项目的 Kit MCP 并列出工具，用 `wls_task` 传 `task` 和 `targets`，用 `wls_status` 传原 `runId` 回查。先核对返回的项目和包身份。",
    "传给 `task` 的是用户原始任务；保留原话中的只预览、不要检查及禁止修改等限制，目标路径用独立参数传入。",
    "只查能力或解释用法时用本地 `route` / `explain` 或已连接的 `wls_route` / `wls_explain`，保持只读。以回执中的项目预设和已列出的能力为准。问用法时优先读取不带 --json 的简短路由回执及所列文件。只问怎么预览时不执行预览，不访问业务服务。实际请求预览时先用 `task` 建立范围，再调用当前项目已开放的预览入口。",
    fallback,
    "两个入口均不可用时，直接说明当前未执行及缺少的条件。MCP 被宿主审批拦截时，明确说明工具名、当前未执行和审批状态，等待宿主审批结果。",
  ].join("\n\n");
}

function taskGateway(profileId) {
  return `---
name: wl-skills-kit
description: 仅限自身已接入 Kit 的 PC Vue 管理端。${profileScope(profileId)}排除移动端、未接入项目及纯样式问题。
---

# Kit 项目任务入口

以目标自身安装清单、直接依赖或显式项目配置为准。聚合目录、上级和兄弟包不构成接入。UniApp、小程序、App/PDA、移动 H5 不适用。跨项目分别判定，不自动安装。

${taskEntryGuidance(profileId)}

首条进度按 \`notice.summary\` 说明技能、实际工具和待检项。按需读取 \`requiredFiles\`，遵守项目预设、\`action.mode\`、\`action.checksAllowed\` 和授权。缺口先补材料，明确组合任务分步处理，关键选择不明时再询问。
原型使用设计能力。生成页面须核对规格、字段、交互和真实接口，按预设生成后验证实际产物。业务写入依次查询、预览、核对 \`planHash\`、用户明确确认、执行和回查。
跨适用包复用 \`--run-id\` 或 \`WL_TASK_RUN_ID\`。页面用 \`wl-skills validate <页面目录> --run-id <id>\` 或 \`wls_validate_page\`（\`path\`、\`runId\`）。用 \`wl-skills status --run-id <id> --json --detail summary\` 或 \`wls_status\` 报告实际工具、检查结果与缺失或过期证据。需要原始证据时按 \`fullEvidence\` 回查，勿重复建单。静态诊断用 \`doctor-host --host <宿主ID>\`。匹配不证明执行或宿主加载。
`;
}

module.exports = { GATEWAY_PATH, taskGateway, taskEntryGuidance, profileScope };
