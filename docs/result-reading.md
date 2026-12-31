# 读取页面校验报告

`wls_validate_page` 首次调用执行完整的页面校验。结果较多时，使用同一 MCP 进程的快照分批阅读。工具本身不调用模型 API。宿主读取和使用返回内容的成本由宿主计量。

## 首次查看与继续阅读

首次调用可指定页面或目录和阅读预算。

```json
{"path":"src/views","limit":20,"maxBytes":12000,"runId":"review-01"}
```

把返回的 `structuredContent.nextCursor` 作为下一次请求的 `resultCursor`。

```json
{"resultCursor":"<nextCursor>","limit":20,"maxBytes":12000,"runId":"review-01"}
```

续取可调整 `limit` 和 `maxBytes`。显式提供的 `runId` 必须与原扫描一致。`path`、`typecheck`、`offset`、`pageVerifier` 只用于首次扫描。旧的 `offset` 用法仍可运行，每次都会启动一次校验。

## 结果状态与预算

| 字段 | 如何使用 |
| --- | --- |
| `ok`、`state`、`totalIssues` | 保留原扫描的成功状态与全量问题数。 |
| `summary.checkedFileCount`、`checkedFilesOmitted` | 读取实际文件数量及展示省略数，展示最多 5 个文件。 |
| `displayOnly`、`snapshotAt`、`snapshotExpiresAt` | 识别历史快照和有效期。 |
| `nextCursor`、`truncated` | `nextCursor` 有值时续取。遇到 `truncated: true` 且没有游标，查看完整 CLI 报告。 |
| `limit`、`maxBytes` | `limit` 默认 40、范围 1–200。`maxBytes` 默认 12,000、范围 4,096–65,536，计入工具返回的 UTF-8 序列化内容，外层 JSON-RPC／宿主元信息另计。 |

快照保留 5 分钟。服务最多保存 16 份，单份上限 8 MiB，合计上限 32 MiB。无效游标、项目不匹配、超时或进程重启会报错。单项放不下时可增加 `maxBytes`，或查看完整 CLI 报告。

## 修复后验收与 CI

源码修改后，使用同一 `runId` 重新调用校验，省略游标。需要完整问题明细和覆盖证据时，用 `wl-skills validate src/views --json --run-id review-01`。`displayOnly:true` 表示展示结果，放行或作为 Gate 输入须提交完整报告。[任务回执](./task-observability.md)
