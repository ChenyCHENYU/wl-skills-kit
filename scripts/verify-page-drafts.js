"use strict";

// Run only against a trusted, locally installed PC project. No file is written.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { pageChecker } = require("../lib/page-codegen-check");

async function run(project) {
  if (!project) throw new Error("请指定可信 PC 项目的根目录");
  const check = pageChecker(project);
  const templates = path.resolve(__dirname, "../files/.wl-skills/skills/core/page-codegen/templates/universal");
  const stats = { files: 0, warnings: 0, configs: new Set() };
  const drafts = [];
  for (const name of ["LIST", "TREE-LIST", "MASTER-DETAIL", "FORM-ROUTE", "RECORD-FORM", "CHANGE-HISTORY"]) {
    const markdown = fs.readFileSync(path.join(templates, "TPL-" + name + ".md"), "utf8");
    for (const [syntax, file] of [["typescript", "data.ts"], ["vue", "index.vue"]]) {
      const target = "src/views/template-check/" + name.toLowerCase() + "/" + file;
      const start = markdown.split("```" + syntax + "\n")[1];
      assert(start, "未找到主模板 " + target);
      const draft = start.split("```")[0];
      drafts.push({ target, draft });
    }
  }
  await Promise.all(drafts.map(async ({ target, draft }) => {
    const prepared = await check(target, draft);
    const again = await check(target, prepared.content);
    assert.equal(again.content, prepared.content, "重复生成的内容不稳定 " + target);
    stats.configs.add(prepared.eslintFile);
    stats.configs.add(prepared.prettierFile);
    stats.files++;
    stats.warnings += prepared.warnings.length;
    for (const item of prepared.warnings) console.error(target, item.ruleId, item.message);
  }));
  const ts = "src/views/template-check/list/data.ts";
  await assert.rejects(check(ts, "const unused = 1; export const status = true;"), /no-unused-vars/);
  await assert.rejects(check(ts, "/* eslint-disable */\nconst unused = 1; export const status = true;"), /no-unused-vars/);
  await assert.rejects(check("src/views/template-check/list/index.vue", "<template><p v-for=\"i in values\">{{i}}</p></template>"), /require-v-for-key/);
  await assert.rejects(check("../data.ts", "x"), /路径越界/);
  const shared = "src/shared/template-check.ts";
  const safe = "export const echo = (input: string) => input";
  const prepared = await check(shared, safe);
  assert.equal((await check(shared, prepared.content)).content, prepared.content);
  await Promise.all([ts, shared].map(target =>
    assert.rejects(check(target, "export const echo = (input: string) => eval(input)"), /no-eval/)));
  console.log(JSON.stringify({ ...stats, shared: 1, configs: [...stats.configs], rejected: 6 }));
}

run(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
