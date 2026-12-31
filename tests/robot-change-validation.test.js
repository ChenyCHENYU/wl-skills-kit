import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const bin = fileURLToPath(new URL("../bin/wl-skills.js", import.meta.url));
const roots = [];
const page = "src/views/users/index.vue";
const otherPage = "src/views/roles/index.vue";
const body = `<template><main>查询结果</main></template>
<script setup lang="ts">
defineOptions({ name: 'UserPage' })
</script>`;

function write(root, relative, source) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, source);
}

function compliantPage(file) {
  return `<!--
 * @Author: Fixture
 * @Date: 2026-12-09 12:00:00
 * @LastEditors: Fixture
 * @LastEditTime: 2026-12-09 12:00:00
 * @FilePath: ${file}
 * @Description: 查询页检查夹具
 * Copyright (c) 2026 by Fixture.
-->
${body}`;
}

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kit-robot-diff-")));
  roots.push(root);
  write(root, "package.json", JSON.stringify({
    dependencies: { vue: "^3", "@agile-team/wl-skills-kit": "2.34.0" }, wlSkills: { kit: { profile: "robot-admin" } },
  }));
  write(root, "AGENTS.md", "# RobotAdmin\n");
  write(root, "src/types/auto-imports.d.ts", "export {}\ndeclare global {\n  const ref: typeof import('vue').ref\n}\n");
  write(root, page, compliantPage(page));
  return root;
}

function git(root, ...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 10000 });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

function commitFixture(root, description) {
  git(root, "add", ".");
  git(root, "-c", "user.name=Kit Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null", "commit", "-qm", description);
  return git(root, "rev-parse", "HEAD");
}

function run(root, ...args) {
  const result = spawnSync(process.execPath, [bin, ...args, "--json"], { cwd: root, encoding: "utf8", timeout: 12000 });
  return { exit: result.status, ...JSON.parse(result.stdout) };
}

afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true });
});

describe("RobotAdmin staged fix guidance", () => {
  it("prints RobotAdmin fixes for staged file header, button icon and route errors", () => {
    const root = fixture();
    git(root, "init", "-qb", "fixture");
    write(root, page, body.replace("查询结果", '\n<NButton @click="run">查询</NButton>\n'));
    write(root, "src/assets/data/dynamicRouter.json", JSON.stringify({
      data: [{ name: "missing", path: "/missing", component: "/missing/index" }],
    }));
    git(root, "add", ".");
    const result = spawnSync(process.execPath, [bin, "validate", "--pre-commit"], { cwd: root, encoding: "utf8", timeout: 12000 });
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toContain(`${page}:2`);
    expect(result.stdout).toMatch(/ROBOT-FILE-HEADER[\s\S]*按项目 AGENTS\.md 补齐文件头/);
    expect(result.stdout).toMatch(/ROBOT-BUSINESS-BUTTON-ICON[\s\S]*与操作含义一致的 #icon 或 renderIcon/);
    expect(result.stdout).toMatch(/ROBOT-ROUTE-COMPONENT[\s\S]*核对 component 对应的 src\/views 实际页面入口/);
    expect(result.stdout).toContain(path.join("profiles", "robot-admin", "standards", "frontend.md"));
    expect(result.stdout).toContain("重新暂存相关文件，并运行 wl-skills validate --pre-commit 复验");
    expect(result.stdout).not.toMatch(/未知规则|自动修复/);
  });
});

describe("RobotAdmin merge-diff gate", () => {
  it("checks the HEAD-side Git merge diff and leaves unchanged historical headers alone", () => {
    const root = fixture();
    git(root, "init", "-qb", "fixture");
    write(root, otherPage, body);
    const mergeBase = commitFixture(root, "baseline");
    git(root, "switch", "-qc", "target");
    write(root, otherPage, body.replace("查询结果", "目标支线上的修订"));
    const base = commitFixture(root, "target only");
    git(root, "switch", "-q", "fixture");
    write(root, page, compliantPage(page).replace("查询结果", "当前分支查询结果"));
    const head = commitFixture(root, "changed page");
    const result = run(root, "validate", "--strict", "--profile-base", base, "--changed-from", base);
    expect(result.exit).toBe(0);
    expect(result.issues).toEqual([]);
    expect(result.summary.changeRange).toEqual({ base, mergeBase, head, changedCount: 1, checkedCount: 1, deletedCount: 0 });
    expect(result.summary.checkedFiles).not.toContain(otherPage);
    expect(result.checks).toContainEqual(expect.objectContaining({ id: "robot-diff-scope", status: "passed", evidencePaths: [page] }));
  });

  it("stops a bad changed page even though independent historical scanning remains advisory", () => {
    const root = fixture();
    git(root, "init", "-qb", "fixture");
    const base = commitFixture(root, "baseline");
    write(root, page, body.replace("查询结果", '<NButton @click="run">查询</NButton>'));
    commitFixture(root, "violations");
    const broad = run(root, "validate", "--strict");
    expect(broad).toMatchObject({ exit: 0, validationStatus: "partial", issues: [] });
    const diff = run(root, "validate", "--strict", "--changed-from", base);
    expect(diff.exit).toBe(1);
    expect(diff.issues.filter(issue => issue.dir === page).map(issue => issue.rule)).toEqual(expect.arrayContaining([
      "ROBOT-FILE-HEADER", "ROBOT-BUSINESS-BUTTON-ICON",
    ]));
  });

  it("does not accept changed Vue files when static policy prerequisites are missing", () => {
    const root = fixture();
    git(root, "init", "-qb", "fixture");
    const base = commitFixture(root, "baseline");
    write(root, page, compliantPage(page).replace("查询结果", "改动结果"));
    fs.unlinkSync(path.join(root, "src/types/auto-imports.d.ts"));
    commitFixture(root, "missing declarations");
    const result = run(root, "validate", "--changed-from", base);
    expect(result.exit).toBe(1);
    expect(result.issues).toContainEqual(expect.objectContaining({ rule: "ROBOT_DIFF_POLICY_EVIDENCE" }));
    expect(result.checks).toContainEqual(expect.objectContaining({ id: "robot-diff-scope", status: "failed" }));
    expect(result.validationStatus).toBe("failed");
  });

  it("checks missing local route targets when a page was deleted", () => {
    const root = fixture();
    git(root, "init", "-qb", "fixture");
    write(root, "src/assets/data/dynamicRouter.json", JSON.stringify({ data: [{ name: "users", path: "/users", component: "/users/index" }] }));
    const base = commitFixture(root, "baseline");
    fs.unlinkSync(path.join(root, page));
    commitFixture(root, "deleted page");
    const result = run(root, "validate", "--changed-from", base);
    expect(result.exit).toBe(1);
    expect(result.issues).toContainEqual(expect.objectContaining({ rule: "ROBOT-ROUTE-COMPONENT" }));
    expect(result.summary.changeRange.deletedCount).toBe(1);
  });

  it("skips unrelated committed changes and refuses an uncommitted check of a changed range", () => {
    const root = fixture();
    git(root, "init", "-qb", "fixture");
    const base = commitFixture(root, "baseline");
    write(root, "README.md", "pure documentation");
    commitFixture(root, "docs only");
    const result = run(root, "validate", "--changed-from", base);
    expect(result.exit).toBe(0);
    expect(result.checks).toContainEqual(expect.objectContaining({ id: "robot-diff-scope", status: "skipped" }));
    write(root, page, body);
    const dirty = run(root, "validate", "--changed-from", base);
    expect(dirty.exit).toBe(1);
    expect(dirty.issues[0].text).toMatch(/HEAD 一致/);
  });
});

describe("RobotAdmin explicit batch page scope", () => {
  const task = "批量调整用户与角色页面的查询反馈";

  it("gives a usable needs-context result for missing approval scope or a missing manifest", () => {
    const root = fixture();
    for (const flags of [[], ["--page-scope", "not-existing.json"]]) {
      const result = run(root, "route", task, "--target", page, ...flags);
      expect(result).toMatchObject({ status: "needs-context", ready: false, requiredChecks: [] });
      expect(result.reason).toMatch(/批量页面|--page-scope/);
    }
  });

  it.each([
    ["批量修复查询反馈", "src/views/users"],
    ["帮我把这几个查询失败的提示都修一下", "src/views"],
    ["这几个地方都优化一下", "src/views/users"],
    ["统一给字典管理页面补上查询反馈", "src/views/users"],
  ])("uses RobotAdmin page context for shorthand: %s", (text, target) => {
    const result = run(fixture(), "route", text, "--target", target);
    expect(result).toMatchObject({ status: "needs-context", ready: false, requiredChecks: [] });
    expect(result.reason).toContain("批量页面任务需要声明");
  });

  it("validates a declared manifest independently of task phrasing and optional targets", () => {
    const root = fixture();
    const manifest = "checks/pages.json";
    const missing = run(root, "route", "调整一下", "--page-scope", manifest);
    expect(missing.reason).toContain("未找到项目内的 --page-scope");
    write(root, manifest, JSON.stringify({
      basis: "团队确认用户页的查询反馈",
      affectedPages: [{ path: page, expectation: "查询结果" }],
      excludedPages: [],
    }));
    const planned = run(root, "route", "调整一下", "--page-scope", manifest);
    expect(planned.changeScope).toMatchObject({ kind: "batch-pages", affectedPagesCount: 1 });
    expect(planned.requiredChecks).toContain("batch-page-coverage");
  });

  it.each([
    "批量删除列表里的用户",
    "批量删除页面里的所有用户",
    "把所有用户都删除",
    "给所有工位菜单新增权限",
    "补上查询反馈，同时批量删除一些字典",
  ])("does not turn a business operation into a page scope: %s", (text) => {
    const result = run(fixture(), "route", text, "--target", page, "--page-scope", "not-existing.json");
    expect(result).toMatchObject({ status: "gap", ready: false });
    expect(result.reason).toContain("拆分业务操作与页面修改");
    expect(result.changeScope).toBeUndefined();
  });

  it.each([
    "不要批量修改页面，只修复查询反馈",
    "不批量修改页面，只修复查询反馈",
    "不是要批量，只修改当前页面",
  ])("keeps a prohibited batch out of scope: %s", (text) => {
    const root = fixture();
    const result = run(root, "route", text, "--target", page);
    expect(result.status).toBe("baseline");
    expect(result.changeScope).toBeUndefined();
    const conflicting = run(root, "route", text, "--target", page, "--page-scope", "not-existing.json");
    expect(conflicting.reason).toContain("明确排除了批量改动");
  });

  it("does not require a change manifest for a batch inspection", () => {
    const result = run(fixture(), "route", "先批量扫描查询反馈", "--target", page);
    expect(result).toMatchObject({ ready: true, action: { mode: "inspect" } });
    expect(result.changeScope).toBeUndefined();
  });

  it("tracks both declared pages and only records a verifier that actually runs against their current source", () => {
    const root = fixture();
    write(root, otherPage, compliantPage(otherPage));
    write(root, "bun.lock", JSON.stringify({ lockfileVersion: 1 }));
    write(root, "checks/page-scope.json", JSON.stringify({
      basis: "两处查询页均有查询反馈", affectedPages: [
        { path: path.posix.dirname(page), expectation: "查询结果" },
        { path: path.posix.dirname(otherPage), expectation: "查询结果" },
      ], excludedPages: [],
    }));
    const script = "checks/check-page.cjs";
    write(root, script, `const fs = require("node:fs");
const assertion = JSON.parse(fs.readFileSync(0, "utf8"));
const pages = assertion.pages.map(page => ({
  path: page.path,
  status: fs.readFileSync(page.path + "/index.vue", "utf8").includes(page.expectation) ? "passed" : "failed",
  assertions: 1,
}));
console.log(JSON.stringify({ pages }));`);
    const runId = "robot-batch-verify";
    const planned = run(root, "task", "批量修复查询反馈", "--target", "src/views", "--page-scope", "checks/page-scope.json", "--run-id", runId);
    expect(planned.ready).toBe(true);
    expect(planned.requiredChecks).toEqual(expect.arrayContaining(["batch-page-inventory", "batch-page-coverage", "batch-page-behavior"]));
    expect(planned.changeScope.affectedPagesCount).toBe(2);
    const first = run(root, "validate", path.posix.dirname(page), "--run-id", runId);
    expect(first.summary.changeScope.missing).toEqual([path.posix.dirname(otherPage)]);
    const full = run(root, "validate", "src/views", "--run-id", runId, "--page-verifier", script);
    expect(full.exit, JSON.stringify(full.issues)).toBe(0);
    expect(full.summary.changeScope.behavior.status).toBe("passed");
    expect(full.summary.changeScope.missing).toEqual([]);
    const status = run(root, "status", "--run-id", runId);
    expect(status.changeScopeVerification.checks).toEqual([
      expect.objectContaining({ id: "batch-page-inventory", status: "passed" }),
      expect.objectContaining({ id: "batch-page-coverage", status: "passed" }),
      expect.objectContaining({ id: "batch-page-behavior", status: "passed" }),
    ]);
    write(root, "bun.lock", JSON.stringify({ lockfileVersion: 1, workspaces: { "": { name: "new-resolution" } } }));
    const lockChanged = run(root, "status", "--run-id", runId);
    expect(lockChanged.changeScopeVerification.behavior.status).toBe("skipped");
    write(root, otherPage, compliantPage(otherPage).replace("查询结果", "缺少预期文字"));
    const invalid = run(root, "validate", "src/views", "--run-id", runId, "--page-verifier", script);
    expect(invalid.exit).toBe(1);
    expect(invalid.issues).toContainEqual(expect.objectContaining({ rule: "batch-page-behavior", text: "逐页功能断言未通过：src/views/roles" }));
  });
});
