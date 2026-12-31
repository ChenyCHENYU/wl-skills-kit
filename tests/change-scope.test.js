import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const integration = require("../lib/task-integration");
const { assessScope, attachRobotScope, attachScope, scopeKind } = require("../lib/change-scope");
const { dispatchTool, HANDLERS } = require("../mcp/server");
const { handleMenuUpsert } = require("../mcp/tools/menuSync");
const rootPackage = path.resolve(import.meta.dirname, "..");
const cli = path.join(rootPackage, "bin/wl-skills.js");
const roots = [];
function write(root, file, value) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), value);
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wl-scope-evidence-"));
  roots.push(root);
  write(root, "package.json", JSON.stringify({ dependencies: { "@agile-team/wl-skills-kit": require("../package.json").version }, wlSkills: { kit: { profile: "wl-jh" } } }));
  fs.mkdirSync(path.join(root, "node_modules/@agile-team"), { recursive: true });
  fs.symlinkSync(rootPackage, path.join(root, "node_modules/@agile-team/wl-skills-kit"), "dir");
  for (const name of ["station", "batching", "settings"]) {
    write(root, `src/views/${name}/index.vue`, "<template><div>Fixture page</div></template>");
    write(root, `src/views/${name}/data.ts`, "export const name = 'fixture';\n");
    write(root, `src/views/${name}/feedback.cjs`, "exports.feedback = (error, rows) => error ? 'error' : rows.length ? 'success' : 'empty';\n");
  }
  write(root, "src/components/Workstation.vue", "<template><div>Shared station</div></template>");
  write(root, "vite/plugins/shared/pages.ts", "export const groups = { steelmaking: { performance: ['station','batching'] } };\n");
  write(root, "src/router/index.ts", "export const routes = [];\n");
  write(root, "checks/pages.json", JSON.stringify({ basis: "需求同时包含公共工位和独立配料站，设置不相关", affectedPages: ["station", "batching"].map(name => ({ path: `src/views/${name}`, expectation: "错误/成功/空结果分别反馈" })), excludedPages: [{ path: "src/views/settings", reason: "设置不属于工位查询" }] }));
  write(root, "checks/verify.cjs", `const fs=require('node:fs');const assert=require('node:assert/strict');const path=require('node:path');
    const input=JSON.parse(fs.readFileSync(0,'utf8'));
    const pages=input.pages.map(page=>{const {feedback}=require(path.resolve(page.path,'feedback.cjs'));
      assert.equal(feedback(new Error('fixture'),[]),'error');assert.equal(feedback(null,[]),'empty');assert.equal(feedback(null,[1]),'success');
      return {path:page.path,status:'passed',assertions:3};});console.log(JSON.stringify({pages}));`);
  const run = args => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8", timeout: 30000 });
    let report;
    try { report = JSON.parse(result.stdout); } catch { /* Rejections may be plain diagnostics. */ }
    return { ...result, report };
  };
  const task = (text = "统一给所有工位页面增加查询反馈", extra = []) => run(["task", text, "--run-id", "scope-test", "--json", ...extra]);
  const check = (target = "src/views", extra = []) => run(["validate", target, "--run-id", "scope-test", "--json", ...extra]);
  const status = () => run(["status", "--run-id", "scope-test", "--json"]).report;
  return { root, run, task, check, status };
}
afterEach(() => { vi.unstubAllEnvs(); roots.splice(0).forEach(root => fs.rmSync(root, { force: true, recursive: true })); });

describe("batch draft selection", () => {
  it("matches validation ownership, ignoring other profiles and their edits without hiding ordinary folders", () => {
    const { root, task, check, status } = fixture();
    const nested = "src/views/subproject";
    const child = nested + "/src/views/detail/index.vue";
    write(root, nested + "/package.json", JSON.stringify({ wlSkills: { kit: { profile: "robot-admin" } } }));
    write(root, child, "<template>子工程</template>");
    const plan = task(undefined, ["--page-scope", "checks/pages.json"]).report;
    expect(plan.changeScope.baseline.pageCount).toBe(3);
    expect(plan.changeScope.separateProjects).toEqual([nested]);
    expect(plan.changeScope.basis).toContain("独立工程未纳入");
    expect(check("src/views", ["--page-verifier", "checks/verify.cjs"]).report.summary.changeScope.behavior.status).toBe("passed");
    write(root, child, "<template>修改子工程</template>");
    expect(status().changeScopeVerification.behavior.status).toBe("passed");
    write(root, "src/views/batching/package.json", JSON.stringify({ name: "new-owner" }));
    const changed = status().changeScopeVerification;
    expect(changed.behavior.status).toBe("skipped");
    expect(changed.problems.join(" ")).toContain("原计划页面已归属独立工程");
    expect(changed.missing).toContain("src/views/batching");
  });

  it("keeps the full local inventory while limiting plans and status to labelled samples", () => {
    const { root, task, status, run } = fixture();
    for (let n = 0; n < 18; n++) write(root, `src/views/workstation-${n}/index.vue`, "<template><div /></template>");
    const plan = task("给所有页面统一补齐查询反馈", ["--detail", "summary"]).report;
    expect(plan.changeScope).toMatchObject({ affectedPagesCount: 21, affectedPagesTruncated: true, baseline: { pageCount: 21 } });
    expect(plan.changeScope.affectedPages).toHaveLength(10);
    expect(plan.changeScope.baseline.pages).toBeUndefined();
    const original = JSON.parse(fs.readFileSync(path.resolve(root, plan.recordPath), "utf8"));
    expect(original.decision.changeScope.baseline.pages).toHaveLength(21);
    expect(original.eventId).toEqual(plan.fullEvidence.eventId);
    const summary = run(["status", "--run-id", plan.runId, "--detail", "summary", "--json"]).report;
    expect(summary.changeScopeVerification).toMatchObject({ missingCount: 21, missingTruncated: true });
    expect(summary.changeScopeVerification.missing).toHaveLength(5);
    expect(summary.notice.summary).toContain("共 21 项");
    expect(status().changeScopeVerification.missing).toHaveLength(21);
  });

  it("does not claim static coverage for an empty selection", () => {
    const { task, status } = fixture();
    task("给所有工位页面统一补齐查询反馈");
    const coverage = status().changeScopeVerification.checks.find(check => check.id === "batch-page-coverage");
    expect(coverage).toMatchObject({ status: "skipped", reason: expect.stringContaining("尚未确定") });
  });

  const domain = "src/views/steelmaking/performance";
  const prompt = "给炼钢所有工位页面统一补齐查询反馈";
  const draft = (root, targets, task = prompt) => attachScope(
    { applicable: true, requiredChecks: [], requiredFiles: [] }, { task, targets }, root,
  ).changeScope;
  const paths = scope => scope.affectedPages.map(item => item.path);

  it("prioritizes a directory over 所有, without losing independent pages or the outside baseline", () => {
    const { root, task, status } = fixture();
    for (const name of ["eaf", "batching"]) write(root, `${domain}/${name}/index.vue`, "<template><div /></template>");
    write(root, `${domain}-other/index.vue`, "<template><div /></template>");
    const result = task(prompt, ["--target", domain]);
    expect(result.status, result.stderr).toBe(0);
    const scope = result.report.decision.changeScope;
    expect(paths(scope)).toEqual([`${domain}/batching`, `${domain}/eaf`]);
    expect(scope.scanRoots).toEqual([domain]);
    expect(scope.baseline.pages).toHaveLength(6);
    expect(status().changeScopeVerification.unclassifiedCount).toBe(0);
    write(root, "src/views/settings/data.ts", "export const unexpected = true;");
    const checked = status().changeScopeVerification;
    expect(checked.problems.join(" ")).toContain("未声明的页面被修改：src/views/settings");
    expect(checked.behavior.status).toBe("skipped");
  });
  it("handles natural workstation language and an explicit target without a page keyword", () => {
    const { task } = fixture();
    const plan = task("给各个工位补上查询反馈", ["--target", "src/views/station"]);
    expect(plan.status, plan.stderr).toBe(0);
    expect(paths(plan.report.decision.changeScope)).toEqual(["src/views/station"]);
    expect(plan.report.decision.requiredChecks).toContain("batch-page-behavior");
  });
  it("resolves the target relative to the actual child project from an aggregate root", () => {
    const { root } = fixture();
    const plan = integration.runTaskAction("task", {
      projectRoot: path.dirname(root), runId: "parent-path", task: "为炼钢模块批量补充页面查询提示",
      targets: [`${path.basename(root)}/src/views/batching/index.vue`],
    });
    expect(paths(plan.decision.changeScope)).toEqual(["src/views/batching"]);
  });
  it("uses the nearest page for individual files, deduplicates overlaps and keeps unmatched input narrow", () => {
    const { root } = fixture();
    write(root, "src/views/station/components/picker/index.vue", "<template><div /></template>");
    const one = draft(root, [".", "src/views/station/index.vue", "src/views/station/data.ts"]);
    expect(paths(one)).toEqual(["src/views/station"]);
    expect(one.scanRoots).toEqual(["src/views/station"]);
    const pair = draft(root, ["src/views/station/components/picker/index.vue", "src/views/batching/data.ts"]);
    expect(paths(pair)).toEqual(["src/views/batching", "src/views/station/components/picker"]);
    expect(paths(draft(root, ["src/components/Workstation.vue"]))).toEqual([]);
    expect(paths(draft(root, ["src/views/missing"]))).toEqual([]);
  });
  it("only preselects all candidates for a root or explicit project-wide request", () => {
    const { root } = fixture();
    expect(paths(draft(root, ["."]))).toHaveLength(3);
    expect(paths(draft(root, [root]))).toHaveLength(3);
    expect(paths(draft(root, [], "统一修改所有页面"))).toHaveLength(3);
    expect(paths(draft(root, [], "优化整个项目的页面"))).toHaveLength(3);
    expect(paths(draft(root, ["src/views/batching"], "统一修改所有页面"))).toEqual(["src/views/batching"]);
    expect(paths(draft(root, []))).toEqual([]);
    expect(paths(draft(root, [], "给炼钢所有页面统一补齐查询反馈"))).toEqual([]);
    expect(paths(draft(root, [], "给所有工位页面补齐查询反馈"))).toEqual([]);
    expect(paths(draft(root, [], "给所有炼钢工位增加查询提示"))).toEqual([]);
  });
  it.each(["给每个工位补上查询提示", "给各个页面完善加载反馈", "为炼钢模块批量补充页面查询提示"])("recognizes page groups: %s", text => {
    expect(scopeKind(text)).toBe("batch-pages");
  });
  it.each(["不要给各个工位补上查询反馈", "修改页面里所有按钮的间距", "页面里给每个字段补上提示", "修复工位页面批量删除问题"])("does not confuse field or row batches with page work: %s", text => {
    expect(scopeKind(text)).toBeNull();
  });
});

describe("distinguishing page-local components from independent pages", () => {
  const owner = "src/views/batching";
  const child = owner + "/components/picker";
  const prompt = "统一为所有页面补齐查询反馈";
  const decision = { applicable: true, requiredChecks: [], requiredFiles: [] };
  const scopeFor = (root, options = {}) => attachScope(decision, { task: prompt, ...options }, root).changeScope;
  const childSource = '<script setup lang="ts">defineProps<{ label: string }>()</script><template><div/></template>';
  function picker(root, page = owner) {
    write(root, page + "/components/picker/index.vue", childSource);
    write(root, page + "/data.ts", 'import Picker from "./components/picker/index.vue"; export const fields = [{ component: Picker }];');
  }
  it("keeps the inventory, checks behavior on the owner, then reopens a changed association", () => {
    const { root, task, check, status } = fixture();
    picker(root);
    write(root, "src/util/pages-dev.ts", 'export const loaders = import.meta.glob("../views/**/*.vue");');
    const draft = scopeFor(root, { targets: ["src/views"] });
    expect(draft.baseline.pages).toContain(child);
    expect(draft.affectedPages.map(page => page.path)).toEqual([owner, "src/views/settings", "src/views/station"]);
    expect(draft.linkedComponents).toEqual([{ path: child, owner, importedBy: owner + "/data.ts" }]);
    const plan = task(prompt, ["--page-scope", "checks/pages.json"]);
    expect(plan.report.decision.changeScope.linkedComponents).toEqual(draft.linkedComponents);
    write(root, child + "/index.vue", childSource.replace("<div/>", "<span/>"));
    const validation = check("src/views", ["--page-verifier", "checks/verify.cjs"]);
    expect(validation.report.summary.changeScope.behavior).toMatchObject({ status: "passed", pageCount: 2 });
    write(root, child + "/data.ts", "export const text = 'renamed';");
    expect(status().changeScopeVerification.behavior.status).toBe("skipped");
    write(root, "src/router/index.ts", `export const routes = [{ component: () => import("@/views/batching/components/picker/index.vue") }];`);
    expect(status().changeScopeVerification.unclassifiedCandidates).toEqual([child]);
  });
  it.each([
    ["src/router/index.ts", 'import Item from "../views/batching/components/picker"; export default [{ component: Item }];'],
    ["routes.json", '{"name":"batching/components/picker/index.vue"}'],
    ["vite/plugins/shared/pages.ts", 'export default { components: [["picker", "选人页面"]] };'],
    ["src/admin.routes.ts", 'export default import.meta.glob("./views/**/index.vue");'],
    [child + "/data.ts", "export const pageDefinition = { name: 'Picker' };"],
    [child + "/index.vue", '<template><div /></template>'],
    [owner + "/data.ts", 'import type Picker from "./components/picker/index.vue";'],
  ])("keeps routed and ambiguous entries, including %s", (file, source) => {
    const { root } = fixture();
    picker(root);
    write(root, file, source);
    const scope = scopeFor(root, { targets: [owner] });
    expect(scope.affectedPages.map(page => page.path).sort()).toEqual([owner, child]);
    expect(scope.linkedComponents).toBeUndefined();
  });
  it("respects explicit requests, declarations, exclusions, and the nearest selected owner", () => {
    const { root } = fixture();
    picker(root);
    for (const targets of [[owner, child], [owner, child + "/index.vue"], [child]]) {
      expect(scopeFor(root, { targets }).affectedPages.map(page => page.path)).toContain(child);
    }
    const pageScope = "checks/picker.json";
    write(root, pageScope, JSON.stringify({ basis: "单独验收子项", scanRoots: [child],
      affectedPages: [{ path: child, expectation: "搜索有反馈" }], excludedPages: [] }));
    const single = scopeFor(root, { pageScope });
    expect(single.affectedPages.map(page => page.path)).toEqual([child]);
    const existing = JSON.parse(fs.readFileSync(path.join(root, "checks/pages.json")));
    existing.excludedPages.push({ path: child, reason: "本次不改动选人" });
    write(root, "checks/excluded.json", JSON.stringify(existing));
    const excluded = scopeFor(root, { pageScope: "checks/excluded.json" });
    expect(excluded.linkedComponents).toBeUndefined();
    write(root, child + "/data.ts", "export const changed = 1;");
    expect(assessScope(root, { decision: { changeScope: excluded } }).problems.join()).toContain("未声明的页面被修改：" + child);
    expect(assessScope(root, { decision: { changeScope: single } }).problems).toEqual([]);
  });
  it("rechecks aliased parent imports and leaves a folder with no verified owner to review", () => {
    const { root } = fixture();
    picker(root);
    write(root, "tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@/*": ["src/*"] } } }));
    write(root, owner + "/data.ts", 'export const fields = [];');
    write(root, owner + "/index.vue", '<script setup>import Picker from "@/views/batching/components/picker/index.vue";</script><template><Picker/></template>');
    const pageScope = "checks/pages.json";
    const declared = scopeFor(root, { pageScope });
    expect(declared.linkedComponents[0].importedBy).toBe(owner + "/index.vue");
    const explicit = scopeFor(root, { pageScope, targets: [child] });
    expect(assessScope(root, { decision: { changeScope: explicit } }).unclassifiedCandidates).toEqual([child]);
    write(root, owner + "/index.vue", "<template><div /></template>");
    expect(assessScope(root, { decision: { changeScope: declared } }).unclassifiedCandidates).toEqual([child]);
    picker(root, "src/views/reports");
    expect(scopeFor(root).affectedPages.map(item => item.path)).toContain("src/views/reports/components/picker");
  });
  it("protects a configured page root without applying private-component inference to RobotAdmin", () => {
    const { root } = fixture();
    const meta = JSON.parse(fs.readFileSync(path.join(root, "package.json")));
    meta.wlSkills.kit.options = { page: { root: "src/features" } };
    write(root, "package.json", JSON.stringify(meta));
    const page = "src/features/stock";
    write(root, page + "/index.vue", "<template><div /></template>");
    picker(root, page);
    const scope = scopeFor(root);
    expect(scope.affectedPages.map(item => item.path)).toContain(page);
    expect(scope.linkedComponents[0].owner).toBe(page);
    const menu = scopeFor(root, { task: "调整菜单顺序" });
    write(root, page + "/data.ts", "export const changed = 1;");
    expect(assessScope(root, { decision: { changeScope: menu } }).changes).toEqual([page + "/data.ts"]);
    meta.wlSkills.kit = { profile: "robot-admin" };
    write(root, "package.json", JSON.stringify(meta));
    picker(root);
    const robot = attachRobotScope(decision, { task: prompt, pageScope: "checks/pages.json" }, root, "batch-pages");
    expect(robot.changeScope.linkedComponents).toBeUndefined();
    expect(assessScope(root, { decision: robot }).unclassifiedCandidates).toEqual([child]);
  });
});

describe("scope supervision through public CLI", () => {
  it("discovers the independent page and keeps static/behavior coverage separate", () => {
    const { task, check, status } = fixture();
    const plan = task(undefined, ["--page-scope", "checks/pages.json"]);
    expect(plan.status, plan.stderr).toBe(0);
    expect(plan.report.decision.changeScope.baseline.pages).toContain("src/views/batching");
    const partial = check("src/views/station");
    expect(partial.report.summary.changeScope.missing).toEqual(["src/views/batching"]);
    expect(status().pendingChecks).toContain("batch-page-coverage");
    const scanned = check();
    expect(scanned.status).toBe(0);
    expect(scanned.report.summary.changeScope.missing).toEqual([]);
    expect(status().pendingChecks).toContain("batch-page-behavior");
    expect(status().validationStatus).not.toBe("passed");
    const verified = check("src/views", ["--page-verifier", "checks/verify.cjs"]);
    expect(verified.status, verified.stderr).toBe(0);
    expect(verified.report.summary.changeScope.behavior.pages).toEqual([
      { path: "src/views/station", status: "passed", assertions: 3 }, { path: "src/views/batching", status: "passed", assertions: 3 },
    ]);
    expect(status().pendingChecks.filter(id => id.startsWith("batch-page"))).toEqual([]);
  });
  it("requires the named browser checks even after a successful static scan and generic page verifier", () => {
    const { root, task, check, status } = fixture();
    const scopeFile = "checks/pages.json";
    const declaration = JSON.parse(fs.readFileSync(path.join(root, scopeFile), "utf8"));
    declaration.affectedPages[0].browserChecks = ["table-no-false-scroll", "table-reaches-last-column"];
    write(root, scopeFile, JSON.stringify(declaration));
    expect(task(undefined, ["--page-scope", scopeFile]).status).toBe(0);
    const staticOnly = check();
    expect(staticOnly.status).toBe(1);
    expect(staticOnly.report.summary.changeScope.behavior.status).toBe("skipped");
    expect(status().pendingChecks).toContain("batch-page-behavior");
    const generic = check("src/views", ["--page-verifier", "checks/verify.cjs"]);
    expect(generic.status).toBe(1);
    expect(generic.report.summary.changeScope.behavior.pages[0]).toMatchObject({
      status: "failed", missingBrowserChecks: declaration.affectedPages[0].browserChecks,
    });
    expect(status().validationStatus).toBe("failed");
    expect(check().report.summary.changeScope.behavior.status).toBe("failed");
  });
  it("checks each browser result independently and invalidates it when a named check is added", () => {
    const { root, task, check, status } = fixture();
    const scopeFile = "checks/pages.json";
    const declaration = JSON.parse(fs.readFileSync(path.join(root, scopeFile), "utf8"));
    declaration.affectedPages[0].browserChecks = ["table-no-false-scroll", "table-reaches-last-column"];
    write(root, scopeFile, JSON.stringify(declaration));
    expect(task(undefined, ["--page-scope", scopeFile]).status).toBe(0);
    write(root, "checks/verify-browser.cjs", `const fs = require('node:fs');
      const {pages} = JSON.parse(fs.readFileSync(0, 'utf8'));
      const browserChecks = JSON.parse(fs.readFileSync('checks/browser-report.json', 'utf8'));
      console.log(JSON.stringify({ pages: pages.map(page => ({path: page.path, status: 'passed', assertions: 3, ...(page.browserChecks ? {browserChecks} : {})})) }));`);
    const verify = () => check("src/views", ["--page-verifier", "checks/verify-browser.cjs"]);
    const first = { id: "table-no-false-scroll", status: "passed" };
    const second = { id: "table-reaches-last-column", status: "passed" };
    write(root, "checks/browser-report.json", JSON.stringify([first, first, second]));
    expect(verify().status).toBe(1);
    write(root, "checks/browser-report.json", JSON.stringify([first, { ...second, id: "table-unrelated-check" }]));
    expect(verify().report.summary.changeScope.behavior.pages[0].browserCheckError).toContain("未知");
    write(root, "checks/browser-report.json", JSON.stringify([first, { ...second, status: "failed" }]));
    const failed = verify();
    expect(failed.status).toBe(1);
    const receipt = checks => checks.map(check => ({ path: "src/views/station", ...check }));
    expect(failed.report.summary.changeScope.behavior.browserChecks).toEqual(receipt([first, { ...second, status: "failed" }]));
    write(root, "checks/browser-report.json", JSON.stringify([first, second]));
    expect(verify().status).toBe(0);
    expect(status().changeScopeVerification.behavior.browserChecks).toEqual(receipt([first, second]));
    expect(check().status).toBe(0);
    declaration.affectedPages[0].browserChecks.push("table-restores-column-preferences");
    write(root, scopeFile, JSON.stringify(declaration));
    expect(task(undefined, ["--page-scope", scopeFile]).status).toBe(0);
    expect(status().pendingChecks).toContain("batch-page-behavior");
    expect(verify().report.summary.changeScope.behavior.pages[0].missingBrowserChecks).toEqual(["table-restores-column-preferences"]);
  });
  it("an actual failed assertion blocks, and changed shared component invalidates prior behavior", () => {
    const { root, task, check, status } = fixture();
    task(undefined, ["--page-scope", "checks/pages.json"]);
    write(root, "src/views/batching/feedback.cjs", "exports.feedback=()=> 'success';\n");
    expect(check("src/views", ["--page-verifier", "checks/verify.cjs"]).status).toBe(1);
    expect(status().validationStatus).toBe("failed");
    write(root, "src/views/batching/feedback.cjs", "exports.feedback = (error, rows) => error ? 'error' : rows.length ? 'success' : 'empty';\n");
    expect(check("src/views", ["--page-verifier", "checks/verify.cjs"]).status).toBe(0);
    write(root, "src/components/Workstation.vue", "<template><div>New component behavior</div></template>");
    expect(status().pendingChecks).toContain("batch-page-behavior");
  });
  it.each([["src/config/query-feedback.json", '{"showFeedback":false}'], ["src/components/Workstation.scss", ".query-feedback { display:none; }"]])("invalidates behavior when shared runtime input %s changes", (file, content) => {
    const { root, task, check, status } = fixture();
    write(root, file, "initial fixture input");
    task(undefined, ["--page-scope", "checks/pages.json"]);
    expect(check("src/views", ["--page-verifier", "checks/verify.cjs"]).status).toBe(0);
    write(root, file, content);
    expect(status().pendingChecks).toContain("batch-page-behavior");
  });
  it("keeps oversized dependency evidence incomplete instead of bypassing the source budget", () => {
    const { root, task, check, status } = fixture();
    write(root, "package-lock.json", " ".repeat(2 * 1024 * 1024 + 1));
    const plan = task(undefined, ["--page-scope", "checks/pages.json"]);
    expect(plan.report.decision.changeScope.baseline.problems.some(problem => problem.includes("package-lock.json"))).toBe(true);
    const result = check("src/views", ["--page-verifier", "checks/verify.cjs"]);
    expect(result.report.summary.changeScope.behavior.status).toBe("skipped");
    expect(status().pendingChecks).toContain("batch-page-inventory");
    expect(status().pendingChecks).toContain("batch-page-behavior");
  });
  it("rejects an oversized verifier before reading or executing it", () => {
    const { root, task, check } = fixture();
    const body = "/*" + "x".repeat(2 * 1024 * 1024) + "*/\nrequire('node:fs').writeFileSync('oversized-verifier-ran','yes');console.log(JSON.stringify({pages:[]}));";
    write(root, "checks/oversized.cjs", body);
    task(undefined, ["--page-scope", "checks/pages.json"]);
    const result = check("src/views", ["--page-verifier", "checks/oversized.cjs"]);
    expect(result.status).toBe(1);
    expect(fs.existsSync(path.join(root, "oversized-verifier-ran"))).toBe(false);
    expect(result.report.summary.changeScope.behavior.status).toBe("failed");
  });
  it("does not launder a newer failed behavior check with an older success and a later static-only scan", () => {
    const { root, task, check, status } = fixture();
    const verifier = fs.readFileSync(path.join(root, "checks/verify.cjs"), "utf8");
    write(root, "checks/verify.cjs", "if(require('node:fs').existsSync('checks/fail.flag'))process.exit(1);\n" + verifier);
    task(undefined, ["--page-scope", "checks/pages.json"]);
    expect(check("src/views", ["--page-verifier", "checks/verify.cjs"]).status).toBe(0);
    write(root, "checks/fail.flag", "simulate a real failed assertion with unchanged source/script");
    expect(check("src/views/station", ["--page-verifier", "checks/verify.cjs"]).status).toBe(1);
    const staticOnly = check("src/views/station");
    expect(staticOnly.status).toBe(1);
    expect(staticOnly.report.summary.changeScope.behavior.status).toBe("failed");
    expect(status().validationStatus).toBe("failed");
    fs.unlinkSync(path.join(root, "checks/fail.flag"));
    expect(check("src/views/station", ["--page-verifier", "checks/verify.cjs"]).status).toBe(0);
  });
  it("refuses zero-assertion/partial results and no-scope verifier requests", () => {
    const { root, task, check } = fixture();
    task(undefined, ["--page-scope", "checks/pages.json"]);
    write(root, "checks/invalid.cjs", "console.log(JSON.stringify({pages:[{path:'src/views/station',status:'passed',assertions:0}]}));");
    expect(check("src/views", ["--page-verifier", "checks/invalid.cjs"]).status).toBe(1);
    task("修改一个页面文字", ["--target", "src/views/station"]);
    const noScope = check("src/views", ["--page-verifier", "checks/verify.cjs"]);
    expect(noScope.status).toBe(1);
    expect(noScope.report.issues.some(issue => issue.text.includes("未运行脚本"))).toBe(true);
  });
  it("keeps a previous preset's batch verifier and assessments out of the active profile", () => {
    const { root, task, check, status } = fixture();
    const old = task(undefined, ["--page-scope", "checks/pages.json"]);
    expect(old.report.decision.changeScope.kind).toBe("batch-pages");
    const packageFile = path.join(root, "package.json");
    const metadata = JSON.parse(fs.readFileSync(packageFile, "utf8"));
    metadata.wlSkills.kit.profile = "robot-admin";
    write(root, "package.json", JSON.stringify(metadata));
    write(root, "checks/foreign-verifier.cjs", "require('node:fs').writeFileSync('unexpected-verifier-ran', 'yes');");
    const previous = status();
    expect(previous.kitProfile).toMatchObject({ id: "robot-admin", valid: true });
    expect(previous.planStale).toBe(true);
    expect(previous.changeScopeVerification).toBeUndefined();
    const result = check("src/views", ["--page-verifier", "checks/foreign-verifier.cjs"]);
    expect(result.status).toBe(1);
    expect(result.report.issues).toContainEqual(expect.objectContaining({ rule: "batch-page-behavior", text: expect.stringContaining("未运行脚本") }));
    expect(fs.existsSync(path.join(root, "unexpected-verifier-ran"))).toBe(false);
  });
  it.each([
    ["src/views/station/index.vue", "<template><div>unauthorized page edit</div></template>"],
    ["pages/station/index.vue", "<template><div>unauthorized page edit</div></template>"],
    ["pages.json", "{\"pages\":[]}"],
    ["vite/plugins/shared/pages.ts", "export default ['flat-station','flat-batching'];"],
    ["src/router/index.ts", "export const routes = ['/new-path'];"],
    ["routes/index.ts", "export const routes = ['/new-path'];"],
  ])("menu-only task catches changes in %s through validate and live status", (file, content) => {
    const { root, task, check, status } = fixture();
    const plan = task("调整菜单顺序");
    expect(plan.report.decision.selectedSkills).toEqual(["menu-sync"]);
    write(root, file, content);
    expect(status().changeScopeVerification.changes).toContain(file);
    expect(status().validationStatus).toBe("failed");
    expect(status().notice.validationStatus).toBe("failed");
    expect(status().notice.summary).toContain("菜单排序越界");
    expect(status().notice.usageChain.find(stage => stage.stage === "validation").status).toBe("failed");
    expect(status().tools).toHaveLength(0);
    expect(check().status).toBe(1);
  });
  it("catches moved pages, while explicit local menu order data remains outside protected registrations", () => {
    const { root, task, status } = fixture();
    write(root, "src/menu-order.json", "{\"station\":1}");
    task("调整菜单顺序");
    write(root, "src/menu-order.json", "{\"station\":2}");
    expect(status().changeScopeVerification.checks[0].status).toBe("passed");
    fs.renameSync(path.join(root, "src/views/station"), path.join(root, "src/views/renamed-station"));
    expect(status().validationStatus).toBe("failed");
  });
  it("routes a natural drag request and enforces the same menu source boundary", () => {
    const { root, task, status } = fixture();
    const file = "vite/plugins/shared/pages.ts";
    const planned = task("把采购菜单拖到第一位");
    expect(planned.report.decision.selectedSkills).toEqual(["menu-sync"]);
    expect(planned.report.decision.changeScope.kind).toBe("menu-order");
    expect(planned.report.notice.action).toMatchObject({ mode: "apply", checksAllowed: true, businessWritesAuthorized: false });
    expect(planned.report.decision.requiredChecks).toContain("menu-source-scope");
    write(root, file, "export const groups = ['batching','station'];");
    expect(status().changeScopeVerification.changes).toContain(file);
    expect(status().validationStatus).toBe("failed");
  });
  it("does not lift explicit tool prohibitions when interpreting natural ordering", () => {
    const planned = integration.decideTask({ task: "把采购菜单拖到第一位，不要调用任何工具", targets: [] });
    expect(planned.selectedSkills).toEqual(["menu-sync"]);
    expect(planned.action).toMatchObject({ mode: "apply", checksAllowed: false, businessWritesAuthorized: false });
  });
  it.each([
    "把采购菜单拖拽到生产菜单后面",
    "采购菜单调到第2项",
    "采购菜单排在仓储菜单之后",
    "把商品菜单往上拖两位",
    "把采购菜单拖到第一位，不要调整页面注册",
    "不用多解释，把采购菜单移到首位",
  ])("recognizes explicit menu movement: %s", (taskText) => {
    expect(scopeKind(taskText)).toBe("menu-order");
  });
  it.each([
    "不要把采购菜单拖到第一位",
    "采购菜单先不要拖到第一位",
    "采购菜单不拖到第一位",
    "只修改菜单页里拖拽排序功能，把第一项作为默认选中项",
    "在导航栏组件中将按钮拖到第一位",
    "调整采购菜单的字体顺序",
    "将炉次确认排在实际转移前",
  ])("keeps prohibited, UI and unclassified scope separate: %s", (taskText) => {
    expect(scopeKind(taskText)).toBeNull();
  });
  it("reports data-only changes in an excluded independent page", () => {
    const { root, task, check, status } = fixture();
    task(undefined, ["--page-scope", "checks/pages.json"]);
    write(root, "src/views/settings/data.ts", "export const unrelated = true;");
    expect(check().report.summary.changeScope.problems.some(problem => problem.includes("settings"))).toBe(true);
    expect(status().pendingChecks).toContain("batch-page-inventory");
  });
  it("does not reuse behavior results after changing the declared expectations", () => {
    const { root, task, check, status } = fixture();
    task(undefined, ["--page-scope", "checks/pages.json"]);
    expect(check("src/views", ["--page-verifier", "checks/verify.cjs"]).status).toBe(0);
    const declaration = JSON.parse(fs.readFileSync(path.join(root, "checks/pages.json"), "utf8"));
    declaration.affectedPages[0].expectation += "，并校验超时";
    write(root, "checks/pages.json", JSON.stringify(declaration));
    task(undefined, ["--page-scope", "checks/pages.json"]);
    expect(status().pendingChecks).toContain("batch-page-behavior");
  });
  it("declared verifier dependencies are bound to the receipt and invalidate later status", () => {
    const { root, task, check, status } = fixture();
    const manifestPath = "checks/pages.json";
    const value = JSON.parse(fs.readFileSync(path.join(root, manifestPath), "utf8"));
    value.verifierInputs = ["checks/result.json"];
    value.affectedPages[0].browserChecks = ["current-page-feedback"];
    write(root, manifestPath, JSON.stringify(value));
    write(root, "checks/result.json", '{"pass":true}');
    write(root, "checks/use-input.cjs", "const input = JSON.parse(require('fs').readFileSync(0,'utf8'));\n"
      + "const result = require('./result.json').pass ? 'passed' : 'failed';\n"
      + "console.log(JSON.stringify({pages:input.pages.map((p)=>({path:p.path,status:result,assertions:1,browserChecks:p.browserChecks?.map(id=>({id,status:result}))}))}));\n");
    task(undefined, ["--page-scope", manifestPath]);
    const verifier = ["--page-verifier", "checks/use-input.cjs"];
    const first = check("src/views", verifier);
    expect(first.status, first.stderr).toBe(0);
    const recorded = first.report.summary.changeScope.behavior.invocation.inputs;
    expect(recorded).toEqual([{ path: "checks/result.json", sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    expect(status().changeScopeVerification.behavior.status).toBe("passed");

    write(root, "checks/result.json", '{"pass":false}');
    const stale = status();
    expect(stale.changeScopeVerification.behavior).toMatchObject({ status: "skipped", reason: expect.stringContaining("声明依赖已改变") });
    expect(stale.pendingChecks).toContain("batch-page-behavior");
    expect(check("src/views").status).toBe(1);
    const failed = check("src/views", verifier);
    expect(failed.status).toBe(1);
    expect(failed.report.summary.changeScope.behavior.status).toBe("failed");

    write(root, "checks/result.json", '{"pass":true}');
    expect(status().changeScopeVerification.behavior.status).toBe("skipped");
    expect(check("src/views", verifier).status).toBe(0);
  });
  it("rejects unavailable verifier inputs before executing and changed dependencies during execution", () => {
    const { root, task, check } = fixture();
    const manifestPath = "checks/pages.json";
    const value = JSON.parse(fs.readFileSync(path.join(root, manifestPath), "utf8"));
    value.verifierInputs = ["checks/result.json"];
    write(root, manifestPath, JSON.stringify(value));
    write(root, "checks/change-input.cjs", "const fs=require('fs'); const input=JSON.parse(fs.readFileSync(0,'utf8'));\n"
      + "fs.writeFileSync('checks/was-run','yes'); fs.writeFileSync('checks/result.json','changed');\n"
      + "console.log(JSON.stringify({pages:input.pages.map(p=>({path:p.path,status:'passed',assertions:1}))}));\n");
    task(undefined, ["--page-scope", manifestPath]);
    const verifier = ["--page-verifier", "checks/change-input.cjs"];
    const blocked = check("src/views", verifier);
    expect(blocked.status).toBe(1);
    expect(blocked.report.summary.changeScope.behavior.reason).toContain("验证依赖缺失");
    expect(fs.existsSync(path.join(root, "checks/was-run"))).toBe(false);
    write(root, "checks/result.json", "before");
    const during = check("src/views", verifier);
    expect(during.status).toBe(1);
    expect(during.report.summary.changeScope.behavior.reason).toContain("验证依赖改变");
    expect(fs.existsSync(path.join(root, "checks/was-run"))).toBe(true);
  });
  it("bounds verifier dependency declarations and rejects project escapes", () => {
    const { root, task } = fixture();
    const manifest = "checks/pages.json";
    const value = JSON.parse(fs.readFileSync(path.join(root, manifest), "utf8"));
    for (const inputs of [["../outside.cjs"], ["checks/result.json", "checks/./result.json"], Array.from({ length: 65 }, (_, index) => "checks/file-" + index)]) {
      value.verifierInputs = inputs;
      write(root, manifest, JSON.stringify(value));
      expect(task(undefined, ["--page-scope", manifest]).status).toBe(1);
    }
  });
  it("a manifest omitting the independent page cannot clear inventory or behavior even after full static scan", () => {
    const { root, task, check, status } = fixture();
    const declaration = JSON.parse(fs.readFileSync(path.join(root, "checks/pages.json"), "utf8"));
    declaration.affectedPages = declaration.affectedPages.filter(page => !page.path.endsWith("/batching"));
    write(root, "checks/pages.json", JSON.stringify(declaration));
    task("统一给所有工位页面增加查询反馈，包括独立配料站", ["--page-scope", "checks/pages.json"]);
    const result = check("src/views", ["--page-verifier", "checks/verify.cjs"]);
    expect(result.report.summary.changeScope.unclassifiedCandidates).toEqual(["src/views/batching"]);
    expect(result.report.summary.changeScope.behavior.status).toBe("skipped");
    expect(status().pendingChecks).toContain("batch-page-inventory");
    expect(status().pendingChecks).toContain("batch-page-behavior");
    expect(status().validationStatus).not.toBe("passed");
  });
  it("allows explicitly justified scan roots while retaining outside candidates in the baseline", () => {
    const { root, task, check, status } = fixture();
    write(root, "checks/narrow.json", JSON.stringify({ basis: "本次仅改选定station组，其他业务域不属于本轮需求", scanRoots: ["src/views/station"], affectedPages: [{ path: "src/views/station", expectation: "查询成功/错误/空结果分别反馈" }], excludedPages: [] }));
    const planned = task("统一给选定工位页面增加查询反馈", ["--page-scope", "checks/narrow.json"]);
    expect(planned.report.decision.changeScope.baseline.pages).toContain("src/views/batching");
    const result = check("src/views/station", ["--page-verifier", "checks/verify.cjs"]);
    expect(result.report.summary.changeScope.unclassifiedCount).toBe(0);
    expect(status().pendingChecks.filter(id => id.startsWith("batch-page"))).toEqual([]);
  });
  it("honors a registered page that the user explicitly named outside a narrow root", () => {
    const { root, task, check, status } = fixture();
    const file = "checks/narrow.json";
    write(root, "vite/plugins/shared/pages.ts", 'export const pages = [{name:"batching/index.vue",label:"配料站实绩管理"}];');
    const manifest = { basis: "先检查工位目录", scanRoots: ["src/views/station"],
      affectedPages: [{ path: "src/views/station", expectation: "查询成功显示提示" }], excludedPages: [] };
    write(root, file, JSON.stringify(manifest));
    const prompt = "统一给工位页面添加查询反馈，包括独立配料站";
    const planned = task(prompt, ["--page-scope", file]);
    expect(planned.report.decision.changeScope.explicitPageWitnesses).toContainEqual({ page: "src/views/batching", witness: "配料站" });
    expect(status().changeScopeVerification.outsideWitnesses).toEqual([{ page: "src/views/batching", witness: "配料站" }]);
    expect(check("src/views/station", ["--page-verifier", "checks/verify.cjs"]).report.summary.changeScope.behavior.status).toBe("skipped");
    manifest.excludedPages.push({ path: "src/views/batching", reason: "经确认独立配料站在另一个任务同期验收" });
    write(root, file, JSON.stringify(manifest));
    expect(task(prompt, ["--page-scope", file]).status).toBe(0);
    expect(check("src/views/station", ["--page-verifier", "checks/verify.cjs"]).report.summary.changeScope.behavior.status).toBe("passed");
  });
  it("requires classification of outside pages with direct imports of a changed shared file", () => {
    const { root, task, status } = fixture();
    const file = "checks/narrow.json";
    write(root, "tsconfig.json", '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}');
    write(root, "src/views/batching/data.ts", 'import Workstation from "@/components/Workstation.vue";\nexport { Workstation };');
    write(root, file, JSON.stringify({ basis: "只修改工位查询，但需留意共有组件",
      scanRoots: ["src/views/station"], affectedPages: [{ path: "src/views/station", expectation: "手动查询成功有提示" }], excludedPages: [] }));
    expect(task("统一给工位页面增加查询反馈", ["--page-scope", file]).status).toBe(0);
    expect(status().changeScopeVerification.outsideWitnesses).toBeUndefined();
    write(root, "src/components/Workstation.vue", "<template><div>New shared lookup</div></template>");
    expect(status().changeScopeVerification.outsideWitnesses).toEqual([
      { page: "src/views/batching", witness: "直接引用 src/components/Workstation.vue" },
    ]);
    expect(status().pendingChecks).toContain("batch-page-inventory");
  });
  it("bounds returned candidates but keeps the complete local baseline", () => {
    const { root, task } = fixture();
    for (let index = 0; index < 210; index++) write(root, `src/views/extra-${index}/index.vue`, "<template><div>extra</div></template>");
    const planned = task();
    const { baseline } = planned.report.decision.changeScope;
    expect(baseline.pages).toHaveLength(200);
    expect(baseline.pageCount).toBe(213);
    expect(baseline.files).toBeUndefined();
    const stored = JSON.parse(fs.readFileSync(path.join(root, planned.report.recordPath), "utf8"));
    expect(stored.decision.changeScope.baseline.pages).toHaveLength(213);
    expect(Object.keys(stored.decision.changeScope.baseline.files).length).toBeGreaterThan(213);
  });
  it("keeps ordinary single-page and explicitly negated work outside the extra workflow", () => {
    const { task } = fixture();
    expect(task("修改单个页面文字").report.decision.changeScope).toBeUndefined();
    expect(scopeKind("不要调整菜单顺序，只修改页面文字")).toBeNull();
  });
  it.each(["批量增加查询反馈菜单", "给所有工位菜单增加一个权限标识"])("does not impose page checks on the already selected backend workflow: %s", taskText => {
    const { task } = fixture();
    const planned = task(taskText).report;
    expect(planned.decision.backendWorkflow).toBeDefined();
    expect(planned.decision.changeScope).toBeUndefined();
    expect(planned.decision.requiredChecks.some(check => check.startsWith("batch-page-"))).toBe(false);
  });
  it("forwards the declared page scope through the existing protocol context without widening execute", () => {
    const { root, run } = fixture();
    const envelope = input => {
      write(root, "request.json", JSON.stringify({ protocolVersion: 1, projectRoot: root, ...input }));
      return run(["protocol", "request", "--input-file", "request.json", "--json"]);
    };
    const planned = envelope({ operation: "task", task: "统一给所有工位页面增加查询反馈", targets: ["src/views"], runId: "protocol-scope", context: { pageScope: "checks/pages.json" } });
    expect(planned.status, planned.stderr).toBe(0);
    expect(planned.report.result.decision.changeScope.file).toBe("checks/pages.json");
    const checked = envelope({ operation: "execute", runId: "protocol-scope", executorId: "validate", parameters: { targets: ["src/views"] } });
    expect(checked.status, JSON.stringify(checked.report)).toBe(0);
    expect(JSON.parse(checked.report.result.execution.stdout).summary.changeScope.behavior.status).toBe("skipped");
    const status = envelope({ operation: "status", runId: "protocol-scope" });
    expect(status.report.result.pendingChecks).toContain("batch-page-behavior");
    expect(checked.report.result.integration.validationStatus).not.toBe("passed");
    const topLevel = envelope({ operation: "task", task: "统一给所有工位页面增加查询反馈", runId: "invalid-top", pageScope: "checks/pages.json" });
    expect(topLevel.status).toBe(2);
    expect(topLevel.report.error.code).toBe("invalid-input");
    const invalidExecute = envelope({ operation: "execute", runId: "protocol-scope", executorId: "validate", parameters: { targets: ["src/views"], pageVerifier: "checks/verify.cjs" } });
    expect(invalidExecute.status).toBe(2);
  });
});

describe("MCP guarded menu ordering without business requests", () => {
  it.each([
    [[{ id: "one", orderNum: 2, path: "changed" }]], [[{ orderNum: 1 }]], [[{ id: "one", orderNum: 1 }, { id: "one", orderNum: 2 }]],
  ])("rejects extra fields before querying backend: %j", async (items) => {
    const result = await handleMenuUpsert({ orderOnly: true, items }, {});
    expect(result.structuredContent.state).toBe("blocked");
  });
  it("automatically applies narrow mode for a matching task and blocks source drift before handler", async () => {
    const { root } = fixture();
    vi.stubEnv("WL_PROJECT_ROOT", root);
    integration.runTaskAction("task", { projectRoot: root, task: "调整菜单顺序", runId: "scope-mcp" });
    const descriptor = HANDLERS.wls_menu_upsert;
    const prior = { handle: descriptor.handle, needsBackendConfig: descriptor.needsBackendConfig };
    let input;
    descriptor.needsBackendConfig = false;
    descriptor.handle = args => { input = args; return { text: "Local fixture", structuredContent: { ok: true, state: "ready", mode: "preview", planHash: "a".repeat(64) } }; };
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      await dispatchTool(1, "wls_menu_upsert", { items: [{ id: "one", orderNum: 2 }], runId: "scope-mcp" });
      expect(input.orderOnly).toBe(true);
      input = null;
      write(root, "vite/plugins/shared/pages.ts", "export default ['flat'];");
      await dispatchTool(2, "wls_menu_upsert", { items: [{ id: "one", orderNum: 3 }], runId: "scope-mcp" });
      expect(input).toBeNull();
      expect(JSON.parse(stdout.mock.calls.at(-1)[0]).result.isError).toBe(true);
    } finally { Object.assign(descriptor, prior); stdout.mockRestore(); }
  });
  it("cannot evade an active menu-order task by inventing an unselected runId", async () => {
    const { root } = fixture();
    vi.stubEnv("WL_PROJECT_ROOT", root);
    integration.runTaskAction("task", { projectRoot: root, task: "调整菜单顺序", runId: "active-menu-order" });
    write(root, "vite/plugins/shared/pages.ts", "export default ['unauthorized-flat'];");
    const descriptor = HANDLERS.wls_menu_upsert;
    const prior = { handle: descriptor.handle, needsBackendConfig: descriptor.needsBackendConfig };
    const handle = vi.fn(() => ({ text: "Fixture only", structuredContent: { ok: true, state: "ready", mode: "preview", planHash: "a".repeat(64) } }));
    descriptor.handle = handle; descriptor.needsBackendConfig = false;
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      await dispatchTool(3, "wls_menu_upsert", { items: [{ id: "one", orderNum: 3, path: "unapproved" }], runId: "new-unselected-run" });
      expect(handle).not.toHaveBeenCalled();
      expect(JSON.parse(stdout.mock.calls.at(-1)[0]).result.isError).toBe(true);
    } finally { Object.assign(descriptor, prior); stdout.mockRestore(); }
  });
  it("requires the explicit runId for menu writes with an active scope", async () => {
    const { root } = fixture();
    vi.stubEnv("WL_PROJECT_ROOT", root);
    integration.runTaskAction("task", { projectRoot: root, task: "调整菜单顺序", runId: "implicit-menu-order" });
    const descriptor = HANDLERS.wls_menu_upsert;
    const prior = { handle: descriptor.handle, needsBackendConfig: descriptor.needsBackendConfig };
    const received = [];
    descriptor.needsBackendConfig = false;
    descriptor.handle = args => { received.push(args); return { text: "Fixture only", structuredContent: { ok: true, state: "ready", mode: "preview", planHash: "a".repeat(64) } }; };
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      await dispatchTool(4, "wls_menu_upsert", { items: [{ id: "one", orderNum: 2 }] });
      await dispatchTool(5, "wls_menu_upsert", { items: [{ id: "one", orderNum: 3 }] });
      expect(received).toHaveLength(0);
      await dispatchTool(6, "wls_menu_upsert", { runId: "implicit-menu-order", items: [{ id: "one", orderNum: 3 }] });
      expect(received.map(input => input.runId)).toEqual(["implicit-menu-order"]);
      expect(received.every(input => input.orderOnly === true)).toBe(true);
    } finally { Object.assign(descriptor, prior); stdout.mockRestore(); }
  });
});
