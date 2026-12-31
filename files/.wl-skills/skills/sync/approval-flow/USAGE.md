# 审批流模板使用说明

| 你要做什么 | 从哪里开始 |
| --- | --- |
| 生成、校验或比较模板 | [先跑一个离线样例](#先跑一个离线样例) |
| 查看平台上的模板、画布或回调注册 | [配置项目连接](#配置项目连接)，再查 [命令表](#命令表) |
| 导入、更新参数或启用 | [预览确认并核对回读](#预览确认并核对回读) |
| 处理失败或找回上次的状态 | [读取执行结果](#读取执行结果) |

## 先跑一个离线样例

在已安装并接入 Kit 的 PC 管理项目根目录执行。示例在项目内创建独立目录，使用虚构人员编码。全程可离线运行。

```bash
KIT='./node_modules/@agile-team/wl-skills-kit/bin/wl-skills.js'
FLOW_DEMO=$(mktemp -d ./flow-demo.XXXXXX)
FLOW_RUN="approval-flow-${FLOW_DEMO##*.}"

cat > "$FLOW_DEMO/generate.json" <<'JSON'
{
  "spec": {
    "code": "DEMO_APPROVAL",
    "name": "样例审批",
    "pattern": "single",
    "steps": [
      { "key": "review", "name": "审核", "approver": { "mode": "users", "users": ["EXAMPLE_USER"] } }
    ]
  }
}
JSON

node "$KIT" task '生成审批流模板' --target "$FLOW_DEMO/generate.json" --run-id "$FLOW_RUN"
node "$KIT" flow generate --input "$FLOW_DEMO/generate.json" --run-id "$FLOW_RUN" > "$FLOW_DEMO/candidate.json"
node -e 'const fs = require("node:fs"); const { payload } = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); if (!payload) process.exit(1); console.log(JSON.stringify(payload, null, 2));' "$FLOW_DEMO/candidate.json" > "$FLOW_DEMO/template.json"
printf '{"payloadPath":"%s/template.json"}\n' "$FLOW_DEMO" > "$FLOW_DEMO/validate.json"
node "$KIT" flow validate --input "$FLOW_DEMO/validate.json" --run-id "$FLOW_RUN"
node "$KIT" status --run-id "$FLOW_RUN"
```

生成结果包含可导入的 `payload` 和独立的参数数组 `params`。样例使用 `payload` 生成 `template.json`，校验通过时返回 `state: "verified"`，结构摘要应为 3 个节点、2 条连线。需要比较已有版本时，用 `flow diff` 并提供 `currentPath` 和 `desiredPath`。历史模板可显式传 `autoFillHuaxin: true` 补齐缺失的空能力节，同时传 `includePayload: true` 可取回补齐后的候选内容。字段类型、节点归属和画布一致性仍照常校验。

`--input` 指向请求 JSON，`specPath`、`payloadPath` 等字段指向请求中引用的源文件。文件路径相对项目根，单个 JSON 上限为 2 MiB。每项输入使用内联对象或对应的文件路径，两者择一。

## 选择模板形态和审批人

| `pattern` | 需要提供 |
| --- | --- |
| `single` | 1 个审批节点。 |
| `sequential` | 至少 2 个审批节点，`steps` 的顺序即审批顺序。 |
| `conditional` | 至少 2 个审批节点，`routes` 声明条件和唯一默认连线。可用 `join` 将其他分支汇入指定审批节点再结束，默认线也可直接进入该节点。 |

每个节点提供唯一 `key`、名称及 `approver`。同一模板编码、版本和输入可重复生成相同候选。多个审批节点需填写 `defaultRefuseInterfaceId`。条件里的 `paramCode` 必须在 `params` 中声明。例如以下内容可放入条件模板规格，配合 `steps` 中的 `qa`、`final` 节点一起使用。

```json
{
  "pattern": "conditional",
  "join": "final",
  "defaultRefuseInterfaceId": "POST;/example/reject",
  "params": [
    { "code": "priority", "name": "优先级", "type": { "key": 3, "value": "文本", "logicType": "enums" } }
  ],
  "routes": [
    { "to": "qa", "label": "优先处理", "condition": { "paramCode": "priority", "operatorCode": "EQUALS", "targetValue": "A" } },
    { "to": "final", "label": "默认处理", "default": true }
  ]
}
```

| `approver.mode` | 主要字段 |
| --- | --- |
| `users` 固定人员 | `users` 为人员编码数组。 |
| `rpc` RPC 选人 | `rpcId` 为已登记的选人 RPC 记录 ID。 |
| `api` 接口选人 | `rpcId` 使用平台认可的 `GET;/path` 或 `POST;/path` 格式。 |
| `group` 审批组 | `groupCode` 为审批组编码，可补充 `groupName`。 |
| `position` 岗位 | `positionId` 使用项目实际岗位或部门 ID。 |

审批人、接口和参数使用项目已确认的真实配置。回调注册与审批运行可用性分别验证。

## 配置项目连接

将以下字段并入项目根的 `.wl-skills/config/kit-sync.local.json`，示例地址和应用标识换成目标环境的实际值。凭据从 `WL_SKILLS_TOKEN` 或本地文件的 `token` 读取，由项目负责人配置。

```json
{
  "environment": "sit",
  "gatewayPath": "https://flow.sit.example.invalid",
  "sysAppNo": "EXAMPLE_APP",
  "flowTemplate": {
    "profile": "jh4j-cloud-flow/3.1.0-huaxin",
    "allowWrites": false
  }
}
```

- 连接开启后可以查询和预览，执行变更还需 `flowTemplate.allowWrites: true` 和对具体计划的确认。生产环境使用平台发布流程。
- 请求头应用标识与回读记录里的归属标识不同的项目，可用 `flowTemplate.recordAppNo` 声明后者。启停默认使用 `POST`，目标平台确认使用 `GET` 时明确设置 `flowTemplate.activationMethod: "GET"`。
- 删除还需 `allowDelete: true`，并确认模板已停用且没有实例。RPC 登记还需 `allowRpcRegister: true` 和 `rpcIdentity` 中的 `companyId`、`userNo`、`timeZone`。这些字段均位于 `flowTemplate` 下。

将 `{"mode":"list","sn":"DEMO_APPROVAL"}` 保存为项目内的 `flow/query.json`，执行 `node "$KIT" flow query --input flow/query.json --run-id "$FLOW_RUN"`。先核对返回的 `scope`、模板 ID 和版本，再选择要操作的记录。

## 预览确认并核对回读

1. 明确环境、应用、模板编码与版本。准备好请求 JSON，使用 `flow <动作> --input <请求.json> --run-id <编号>` 取得预览，核对 `scope`、`target`、`diff` 和 `writeEnabled`。
2. 用户看过具体差异并确认后，使用相同操作和请求文件，追加 `--confirm --plan-hash <预览返回的哈希>`。MCP 通过 `confirmApply: true` 和 `planHash` 提交相同请求。待确认计划有效期为 10 分钟，写入前会重新检查平台状态。连接凭据或平台状态变化后，先重新查询，再生成新计划。
3. 查看 `verification` 和同一 `runId` 的任务回执。导入、写参数、启用分开核对和确认。启用前核对审批人、分支参数和回调配置。运行态用测试单据验收提交、通过、驳回、撤回及作废，以及业务状态和回调结果。

## 命令表

CLI 使用表中的动作，操作名、运行编号及确认参数由命令行传入。运行 `wl-skills flow --help` 可查看当前版本支持的动作。MCP 调用同时提供所列的 `operation`，必要时传 `runId` 关联任务。

| `flow` 动作 | MCP | 请求中的主要字段 |
| --- | --- | --- |
| `generate` | `wls_flow_generate` | `spec` 或 `specPath`。 |
| `validate` | `wls_flow_validate` | `payload` 或 `payloadPath`，可带 `autoFillHuaxin`、`includePayload`。 |
| `diff` | `wls_flow_diff` | `current` 或 `currentPath`，以及 `desired` 或 `desiredPath`。 |
| `query` | `wls_flow_query` | `operation=query`，`mode=list/detail/export/map`。详情、导出和运行图指定 `tempId` 或唯一的 `sn`，必要时补充 `version`。已停用模板用 `export` 查保存的画布。 |
| `probe` / `rpc-query` | `wls_flow_query` | `operation` 对应动作。探测用 `probes` 选择 `list/detail/export/map/rpc-query`，查 RPC 可用 `keyword`。 |
| `import` | `wls_flow_change` | `operation=import`，`payload` 或 `payloadPath`。已有同编码时使用针对现有版本的操作。 |
| `update-params` | `wls_flow_change` | `operation=update-params`，模板标识、`params` 或 `paramsPath`。按全量替换处理，涉及移除时确认须包含 `confirmFullReplace: true`。 |
| `activate` | `wls_flow_change` | `operation=activate`，模板标识及 `action=enable/disable`。 |
| `canvas-save` | `wls_flow_change` | `operation=canvas-save`。`patch=edge_labels` 使用连线 ID 到标签文本的映射 `labels` 补齐标签，同值跳过，遇到已有不同文本时给出冲突。`patch=drop_recall_listens` 使用 `rpcPath` 和 `taskIds` 补齐撤回、作废监听，省略 `taskIds` 时检查所有审批节点。 |
| `delete` / `rpc-register` | `wls_flow_change` | `operation` 对应动作。删除指定模板，RPC 登记填写 `code`、`name`、`path`（`lb://服务名/路径`）。 |
| `plan-status` | `wls_flow_plan` | `action=list/status/cancel`。查询单项和取消使用计划哈希。 |

查询单条计划时，将 `{"action":"status"}` 保存为项目内的 `flow/plan.json`，运行 `node "$KIT" flow plan-status --input flow/plan.json --plan-hash <hash> --run-id "$FLOW_RUN"`。`cancel` 只取消待确认的本地计划。

## 读取执行结果

| 结果 | 含义与下一步 |
| --- | --- |
| `ready` | 已生成预览。核对差异和计划哈希后再决定。 |
| `unchanged` | 目标已符合要求，本次无需写入。 |
| `verified` | 离线校验时表示结构通过。远端执行时，查看 `writeApplied` 和 `verification.passed` 确认目标字段一致。 |
| `blocked` / `invalid` / `stale-plan` | 当前条件阻止执行。按 `message` 或 `errors` 修复配置或输入，重新查询和预览。 |
| `partial` | 查看 `verification` 或逐项探测结果。若已写入，先只读核对当前状态。 |
| `write-unknown` | 平台写入结果不明。先用 `query` 核对平台实际状态，再决定是否重新预览。 |
| `receipt-unavailable` | 平台接受了写入，本地终态回执保存失败。查看 `writeApplied`、`verification`，再用 `query` 核对实际状态。 |
| `blocked` 且 `writeApplied: false`、`receiptSaved: false` | 本地无法保存写入开始记录，平台请求尚未发送。恢复项目状态目录的写入权限后再执行。 |

CLI 用 `wl-skills status --run-id <编号>` 查同一任务，MCP 读取 `structuredContent` 及 `_meta.wlExecution`。汇报时分别说明预览、写入、字段回读和业务联调的实际结果。
