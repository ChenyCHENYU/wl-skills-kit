"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const core = require("../support/task-observability.cjs");
const { analyzeTask } = require("../support/task-intent.cjs");

function suite(t, name = "ui") {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wl-steps-"));
  t.after(() => fs.rmSync(projectRoot, {recursive:true,force:true}));
  const options = { projectRoot, packageName: "@agile-team/wl-skills-" + name, packageVersion:"1", runId:"test", tool:"validate" };
  if (name === "kit") options.evidenceBoundary = { scope: "wl-jh" };
  const write = (file, text = "content") => fs.writeFileSync(path.join(projectRoot, file), text);
  write("a.vue"); write("b.vue");
  function task(task, targets, requiredChecks = ["scan"], requiredRules = ["R001", "R042"]) {
    return core.startTask({ ...options, task, targets, decision: { status:"matched", requiredChecks, requiredRules, action:analyzeTask(task).action } });
  }
  function run(targets, ids, fail, files = targets) {
    return core.finishExecution(core.beginExecution({ ...options, targets, readOnlyVerification:true }), {
      validationStatus:fail ? "failed" : "passed", checkedFiles:files,
      checks:ids.map(id => ({ id, status:id === fail ? "failed" : "passed" })),
    });
  }
  return { options, write, task, run, status:() => core.readStatus(options) };
}
for (const name of ["kit","ui","bd"]) test(name + " retains independent steps and rechecks only the repeated step", t => {
  const s = suite(t,name);
  const a = s.task("检查订单",["a.vue"],["A"],[]);
  s.task("检查订单",["b.vue"],["A"],[]);
  s.run(["b.vue"],["A"]);
  const status = s.status();
  assert.equal(status.validationStatus,"partial");
  assert.deepEqual(status.scopeGaps.map(x => x.path), ["a.vue"]);
  assert.deepEqual(status.pendingChecks,["A"]);
  const retry = s.task("检查订单",["a.vue"],["A"],[]);
  assert.ok(a.stepId && a.stepId === retry.stepId);
  s.run(["a.vue"],["A"]);
  assert.equal(s.status().validationStatus,"passed");
  assert.equal(s.status().taskSteps.length,2);
});
test("different obligations at the same path survive a later plan", t => {
  const s = suite(t,"bd");
  s.task("补测试",["a.vue"],["J8"],[]);
  s.task("新增接口",["a.vue"],["B01"],[]);
  s.run(["a.vue"],["B01"]);
  assert.deepEqual(s.status().pendingChecks,["J8"]);
});
test("narrow green scans cannot clear findings; explicit successful recheck can", t => {
  const s = suite(t);
  const f = ["a.vue"];
  s.task("修复日历",f);
  s.run(f,["scan","R001"]);
  assert.deepEqual(s.status().pendingChecks,["R042"]);
  s.run(f,["scan","R001","R042"],"R042");
  s.run(f,["scan","R001"]);
  assert.equal(s.status().validationStatus,"failed");
  s.write("a.vue","fixed");
  s.run(f,["scan","R001"]);
  assert.equal(s.status().validationStatus,"stale");
  s.run(f,["scan","R042"]);
  assert.equal(s.status().validationStatus,"passed");
});
test("coverage cannot be assembled from different rules on different files", t => {
  const s = suite(t);
  s.task("检查日历",["a.vue","b.vue"]);
  s.run(["a.vue"],["scan","R001"]);
  s.run(["b.vue"],["scan","R042"]);
  assert.equal(s.status().validationStatus,"partial");
  s.run(["a.vue"],["scan","R042"]);
  s.run(["b.vue"],["scan","R001"]);
  assert.equal(s.status().validationStatus,"passed");
});
test("an explicit scan prohibition is respected by direct execution too", t => {
  const s = suite(t);
  for(const task of ["检查表单，不要跑扫描命令","检查表单时不要自动扫描项目","检查表单，请先别执行任何扫描命令","检查表单，不要运行扫描脚本","review the form, don't run the scan command"]) {
    assert.equal(analyzeTask(task).action.checksAllowed, false, task);
  }
  for(const task of ["查看角色","批量建菜单","检查表单，不改代码","排查滚动条","检查 Vue 页面逻辑，不要扫描 UI 样式","检查页面中的“不要扫描”按钮"]) assert.equal(analyzeTask(task).action.checksAllowed,true,task);
  s.task("检查表单，不要跑扫描命令",["a.vue"]);
  assert.throws(() => s.run(["a.vue"],["scan"]),{code:"action-not-allowed"});
  assert.equal(s.status().executionStatus,"not-executed");
});
test("ignore Maven output on walks, keep user target folders and explicit targets", t => {
  const {options,write} = suite(t,"bd");
  for(const dir of ["module/target","src/target"])fs.mkdirSync(path.join(options.projectRoot,dir),{recursive:true});
  write("module/pom.xml"); write("module/target/a.class"); write("src/target/Service.java");
  const paths = targets => core.captureSnapshot({...options,targets}).files.map(x => x.path);
  assert.ok(paths(["."]).includes("src/target/Service.java"));
  assert.ok(!paths(["."]).includes("module/target/a.class"));
  assert.deepEqual(paths(["module/target"]),["module/target/a.class"]);
});
test("fixing the same file and rerunning a full scan retires superseded non-applicable facts", t => {
  const s = suite(t);
  const targets = ["a.vue"];
  s.task("修复日历",targets);
  const check = status => core.finishExecution(core.beginExecution({...s.options,targets}),{
    validationStatus:status,checkedFiles:targets,
    checks:[{id:"scan",status},{id:"R001",status:"not-applicable"},{id:"R042",status}]
  });
  check("failed");
  s.write("a.vue","fixed");
  check("passed");
  assert.equal(s.status().validationStatus,"passed");
});
test("strict verification includes the executor's evidence budget", t => {
  const s = suite(t);
  fs.truncateSync(path.join(s.options.projectRoot,"b.vue"),16 * 1024 * 1024);
  const check = core.finishExecution(core.beginExecution({...s.options,targets:["a.vue"]}),{
    validationStatus:"passed", checkedFiles:["a.vue","b.vue"], requireComplete:true, checks:[{id:"R042",status:"passed"}],
  });
  assert.equal(check.checkedSnapshot.complete,false);
  assert.equal(check.validationStatus,"partial");
  assert.equal(check.exitCode,1);
});
