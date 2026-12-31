import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const core = require("../lib/task-observability.cjs");
const { taskOptions } = require("../lib/task-integration");
const cli = path.resolve(import.meta.dirname, "../bin/wl-skills.js");
const roots = [];
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-root-validation-")); roots.push(root);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({devDependencies:{"@agile-team/wl-skills-kit":"*"},wlSkills:{kit:{profile:"wl-jh"}}}));
  return root;
}
function page(root, directory) {
  fs.mkdirSync(path.join(root, directory), {recursive:true});
  fs.writeFileSync(path.join(root,directory,"index.vue"), "<template><div>Business</div></template>\n");
  fs.writeFileSync(path.join(root,directory,"data.ts"), "export const title = 'Business';\n");
}
function run(root, args) { return spawnSync(process.execPath,[cli,...args],{cwd:root,encoding:"utf8",timeout:30000}); }
afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root,{recursive:true,force:true})));

it("project-wide validation checks business pages and never installed templates or generated output",() => {
  const root = fixture(); page(root,"src/views/business");
  for(const directory of ["node_modules/vendor/templates/page","dist/page",".wl-skills/templates/page",".wl-skills-ui/templates/page","target/page"])page(root,directory);
  const plan = JSON.parse(run(root,["task","校验页面规范","--target",".","--json"]).stdout);
  const result = run(root,["validate",".","--json","--run-id",plan.runId]);
  const body = JSON.parse(result.stdout);expect(body.summary.pages).toBe(1);
  expect(body.summary.checkedFiles.length).toBeGreaterThan(0);
  expect(body.summary.checkedFiles.every(file => file.startsWith("src/views/business/"))).toBe(true);
  const status = JSON.parse(run(root,["status","--run-id",plan.runId,"--json"]).stdout);
  expect(status.stale).toBe(false);expect(status.planStale).toBe(false);
  expect(status.scopeGaps).toEqual([]);
  fs.appendFileSync(path.join(root,"src/views/business/data.ts"),"// changed\n");
  expect(JSON.parse(run(root,["status","--run-id",plan.runId,"--json"]).stdout).stale).toBe(true);
},30000);

it("a directory with only dependency templates does not masquerade as a checked project",() => {
  const root = fixture();page(root,"node_modules/vendor/templates/page");
  const result = run(root,["validate",".","--json"]);expect(result.status).toBe(1);
  expect(JSON.parse(result.stdout).summary.pages).toBe(0);
});

it("root coverage ignores unrelated documentation but still exposes an omitted business page",() => {
  const root = fixture();page(root,"src/views/first");page(root,"src/views/second");
  fs.writeFileSync(path.join(root,"README.md"),"# context\n");
  const options = taskOptions(root,{targets:["."]});
  const plan = core.startTask({...options,task:"校验页面规范",decision:{status:"matched",applicable:true,ready:true,selectedSkills:[],requiredRules:[],requiredChecks:["validate"],requiredFiles:[]}});
  const handle = core.beginExecution({...options,runId:plan.runId,tool:"validate"});
  core.finishExecution(handle,{exitCode:0,validationStatus:"passed",checks:[{id:"validate",status:"passed"}],checkedFiles:["src/views/first/index.vue","src/views/first/data.ts"]});
  const status = core.readStatus({...options,runId:plan.runId});
  expect(status.scopeGaps.map(gap => gap.path).sort()).toEqual(["src/views/second/data.ts","src/views/second/index.vue"]);
  expect(status.validationStatus).not.toBe("passed");
});

it("an explicit unsupported source file remains an unfulfilled coverage obligation",() => {
  const root = fixture();fs.writeFileSync(path.join(root,"support.ts"),"export const helper = 1;\n");
  const options = taskOptions(root,{targets:["support.ts"]});
  const plan = core.startTask({...options,task:"校验页面规范",decision:{status:"matched",applicable:true,ready:true,requiredChecks:["validate"],requiredRules:[],requiredFiles:[]}});
  const handle = core.beginExecution({...options,runId:plan.runId,tool:"validate"});
  core.finishExecution(handle,{exitCode:0,validationStatus:"passed",checks:[{id:"validate",status:"passed"}],checkedFiles:[]});
  expect(core.readStatus({...options,runId:plan.runId}).scopeGaps).toEqual([{path:"support.ts",reason:"task-target-not-checked"}]);
});
