import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, describe, it, expect, vi } from "vitest";
import { runSafeFix, fixContent } from "../lib/safe-fix.js";

const bin = fileURLToPath(new URL("../bin/wl-skills.js", import.meta.url));
const folder = "src/views/orders";
const target = folder + "/index.vue";
const run = "order-fix";
const roots = [];
const page = '<template><section>测试</section></template>  \n<script setup lang="ts">defineOptions({ name: "OrderList" })</script>';
function setup(profile = "robot-admin", source = page) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-repair-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    dependencies: { vue: "^3", "@agile-team/wl-skills-kit": "2.35.0" }, wlSkills: { kit: { profile } },
  }));
  fs.mkdirSync(path.join(root, folder), { recursive: true });
  fs.writeFileSync(path.join(root, target), source);
  return root;
}
function cli(root, ...args) {
  const result = spawnSync(process.execPath, [bin, ...args, "--run-id", run, "--json"], { cwd: root, encoding: "utf8" });
  return { exit: result.status, ...JSON.parse(result.stdout) };
}
const read = root => fs.readFileSync(path.join(root, target), "utf8");
afterEach(() => {
  vi.restoreAllMocks();
  while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true });
});

describe("repair and recheck", () => {
  it("previews without writing, then runs the actual page validator under the same task and detects later drift", () => {
    const root = setup();
    const plan = cli(root, "task", "修复页面表单", "--target", folder);
    expect(plan.decision.action.mode).toBe("apply");
    const preview = cli(root, "fix", "--target", target, "--dry-run");
    expect(preview).toMatchObject({ exit: 0, phase: "preview", fixedCount: 2, validationStatus: "unverified" });
    expect(read(root)).toBe(page);
    const applied = cli(root, "fix", "--target", target, "--plan-hash", preview.planHash);
    expect(applied).toMatchObject({ exit: 0, runId: run, validationStatus: "partial", requestedTarget: target, scanPath: folder,
      summary: { repair: { mechanical: "passed", changedFiles: 1, outsidePageChecks: [] } } });
    expect(applied.checks).toContainEqual(expect.objectContaining({ id: "validate", status: "passed" }));
    expect(cli(root, "status").tools.at(-1)).toMatchObject({ tool: "validate", summary: { invokedAs: "fix", repair: { phase: "after-fix" } } });
    expect(cli(root, "fix", folder).repair.fixedCount).toBe(0);
    fs.appendFileSync(path.join(root, target), "<!-- drift -->");
    expect(cli(root, "status")).toMatchObject({ stale: true });
  });
  it("preserves the source if the reviewed plan, scope, option or task no longer matches", () => {
    const root = setup();
    const preview = cli(root, "fix", folder, "--dry-run");
    fs.appendFileSync(path.join(root, target), "  ");
    expect(cli(root, "fix", folder, "--plan-hash", preview.planHash)).toMatchObject({ exit: 1, message: expect.stringContaining("计划") });
    expect(cli(root, "fix", folder, "--dry-run=false").exit).toBe(1);
    cli(root, "task", "只检查表单，不要修改代码", "--target", folder);
    expect(cli(root, "fix", folder).exit).toBe(1);
    cli(root, "task", "修复表单", "--target", target);
    expect(cli(root, "fix", folder).exit).toBe(1);
    expect(read(root)).toBe(page + "  ");
  });
  it("rejects empty operands and rechecks even when a plain CLI run can no longer rewrite anything", () => {
    const root = setup("robot-admin", page.replace("测试", '<C_Table row-key="" :row-data="rows" />'));
    for (const operand of ["", "   "]) expect(cli(root, "fix", operand).exit).toBe(1);
    expect(read(root)).toContain("</template>  ");
    expect(cli(root, "fix", folder).repair.fixedCount).toBe(2);
    const rerun = spawnSync(process.execPath, [bin, "fix", folder], { cwd: root, encoding: "utf8", env: { ...process.env, WL_TASK_RUN_ID: "" } });
    expect(rerun.stdout).toContain("未发现可自动修复的机械偏差");
    expect(rerun.status).toBe(1);
  });
  it("does not confuse a successful rewrite with residual validation failures", () => {
    const root = setup("robot-admin", page.replace("测试", '<BaseTable /><C_Table row-key="" :row-data="rows" />'));
    const result = cli(root, "fix", folder);
    expect(result).toMatchObject({ exit: 1, validationStatus: "failed", repair: { fixedCount: 2 } });
    expect(read(root)).toContain("<BaseTable />");
    expect(cli(root, "status").validationStatus).toBe("failed");
  });
  it("reports missing coverage and treats strict warnings as failures on the receipt too", () => {
    const root = setup("wl-jh", page.replace("测试", "<BaseTable />"));
    fs.writeFileSync(path.join(root, folder, "theme.scss"), ".a {}");
    const result = cli(root, "fix", folder, "--strict");
    expect(result).toMatchObject({ exit: 1, validationStatus: "failed", summary: { repair: { outsidePageChecks: [folder + "/theme.scss"] } } });
    expect(result.checks).toContainEqual(expect.objectContaining({ id: "strict-warnings", status: "failed" }));
  });
  it("limits changes to actual template tags and simple scoped style selectors", () => {
    const note = '<c_formModal v-bind="config" />';
    const source = ['<template><!-- ' + note + ' --><div><c_formModal :showRequiredToggle="false" /></div></template>',
      '<script setup>const example = "::v-deep .row"</script>',
      '<style scoped>/*\n::v-deep .comment { }\n*/\n::v-deep .real { }\n/deep/ .x .y { }</style>',
      '<style>::v-deep .global { }</style>', ''].join("\n");
    expect(fixContent(source, ".vue", { enableFormToggle: true }).content).toBe(source.replace("::v-deep .real", ":deep(.real)"));
    const literal = 'const text = ' + String.fromCharCode(96) + 'hello  \nworld' + String.fromCharCode(96) + '\n';
    expect(fixContent(literal, ".ts").content).toBe(literal);
  });
  it("does not infer optional fields from dynamic or unrelated arrays", () => {
    const source = '<template><c_formModal v-bind="config" /></template>\n';
    const root = setup("wl-jh", source);
    const fields = Array.from({length: 12}, (_, i) => ({name:"x" + i, required: Boolean(i % 2)}));
    for (const items of ["getItems(), other: " + JSON.stringify(fields), "[...extras, " + JSON.stringify(fields).slice(1)]) {
      fs.writeFileSync(path.join(root, folder, "data.ts"), "const config = { formItems: " + items + " };\n");
      expect(runSafeFix(root, folder).fixedCount).toBe(0);
    }
    expect(read(root)).toBe(source);
  });
  it("restores only unchanged replacements after a write error", () => {
    const root = setup();
    const other = path.join(root, folder, "z.ts");
    fs.writeFileSync(other, "const x = 1");
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to === other) throw new Error("simulated failure");
      return rename(from, to);
    });
    expect(() => runSafeFix(root, folder)).toThrow("本次写入已撤销");
    expect(read(root)).toBe(page);
    expect(fs.readFileSync(other, "utf8")).toBe("const x = 1");
  });
});
