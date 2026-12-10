"use strict";

const { parseArgs } = require("node:util");

function verificationOptions(args) {
  const { values } = parseArgs({ args, options: {
    "run-id": { type: "string", multiple: true },
    check: { type: "string", multiple: true },
    project: { type: "string", multiple: true },
    json: { type: "boolean" },
  } });
  if (values["run-id"]?.length !== 1 || values.check?.length !== 1 || (values.project?.length || 0) > 1) {
    throw new Error("请传入一个现有 --run-id 和一个任务回执中的 --check。");
  }
  return { runId: values["run-id"][0], check: values.check[0] };
}

async function verifyProjectCli(projectRoot, args) {
  const json = args.includes("--json");
  try {
    const { runNativeCheck } = require("../../profiles/robot-admin/native-check.cjs");
    const result = await runNativeCheck({ projectRoot, ...verificationOptions(args), ...(json ? {} : {
      onStart: argv => console.error(`正在运行 ${argv.join(" ")}`),
      output: ({ bytes }) => process.stderr.write(bytes),
    }) });
    if (json) console.log(JSON.stringify(result));
    else {
      const { status, argv: [, , check], receiptId, runId } = result;
      console.log(`项目检查 ${check} · ${status} · runId=${runId}${receiptId ? ` · 回执 ${receiptId}` : ""}`);
      if (result.message) console.log(result.message);
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    if (json) console.log(JSON.stringify({ ok: false, status: "blocked", message: error.message }));
    else console.error(`项目检查未执行：${error.message}`);
    return 1;
  }
}

module.exports = { verifyProjectCli };
