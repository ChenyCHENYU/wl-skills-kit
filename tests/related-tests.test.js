import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { runTaskAction } = require("../lib/task-integration");
const { withRelatedTests } = require("../lib/project/related-tests.cjs");
const roots = [];
const page = "app/warehouse/orders";
const task = "检查页面列表加载状态";
const notice = { nextActions: [] };
const decision = { status: "matched", action: { checksAllowed: true }, requiredChecks: ["validate"] };

function write(root, file, content) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

function project(profile = "wl-jh") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kit-related-tests-")));
  roots.push(root);
  write(root, "package.json", JSON.stringify({ dependencies: { vue: "^3.5.0", "@agile-team/wl-skills-kit": "*" },
    wlSkills: { kit: { profile } }, scripts: { test: "touch test-executed" } }));
  write(root, page + "/index.vue", '<template><div /></template><script setup lang="ts">import { load } from "./custom-load"</script>');
  write(root, page + "/custom-load.ts", "export const load = 1");
  return root;
}

function related(result) {
  return result.notice.nextActions.find(action => action.code === "review-related-tests");
}

afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

describe("optional static test references across Kit profiles", () => {
  it.each(["wl-jh", "robot-admin"])("keeps %s native checks unchanged and never runs a discovered test", profile => {
    const projectRoot = project(profile);
    const input = { projectRoot, task, targets: [page], runId: "related-pages" };
    const before = runTaskAction("route", input);
    expect(related(before)).toBeUndefined();
    const file = "scripts/tests/order-state.test.mjs";
    write(projectRoot, file, 'import fs from "node:fs"; fs.writeFileSync(new URL("../../test-executed", import.meta.url), "bad");\n' +
      'const ref = new URL(\n  "../../app/warehouse/orders/custom-load.ts",\n  import.meta.url\n);');
    const plan = runTaskAction("task", input);
    expect(related(plan)).toMatchObject({ status: "unverified", files: [file], message: expect.stringContaining("未执行") });
    expect(related(runTaskAction("route", { ...input, targets: [page + "/index.vue"] }))).toEqual(related(plan));
    expect([plan.requiredChecks, plan.projectVerification, plan.ready]).toEqual([before.requiredChecks, before.projectVerification, true]);
    const receipt = runTaskAction("status", input);
    expect(related(receipt)).toBeUndefined();
    expect(receipt).toMatchObject({ validationStatus: "unverified", pendingChecks: ["validate"], tools: [] });
    expect(fs.existsSync(path.join(projectRoot, "test-executed"))).toBe(false);
  });

  it("uses the exact selected source and distinguishes unrelated same-name modules, type imports, comments and strings", () => {
    const projectRoot = project("robot-admin");
    const input = { projectRoot, task, targets: [page] };
    const valid = "tests/业务联动.test.ts";
    write(projectRoot, valid, 'import { load } from "../app/warehouse/orders/custom-load"');
    const nearby = page + "/__tests__/load.spec.ts";
    write(projectRoot, nearby, 'import { load } from "../custom-load.ts"');
    write(projectRoot, page + "/unrelated.ts", "export const other = true");
    write(projectRoot, "app/factory/orders/custom-load.ts", "export const load = 0");
    write(projectRoot, "tests/same-name.spec.ts", 'import { load } from "../app/factory/orders/custom-load"');
    write(projectRoot, "tests/unrelated.test.ts", 'import { other } from "../app/warehouse/orders/unrelated"');
    write(projectRoot, "tests/comments.test.mjs", '/* new URL("../app/warehouse/orders/custom-load.ts", import.meta.url) */\n' +
      'const message = `import { load } from "../app/warehouse/orders/custom-load"`');
    write(projectRoot, "tests/incorrect-url.test.ts", 'const x = new URL("../app/warehouse/orders/custom-load.ts", base)');
    write(projectRoot, "tests/broken.test.ts", 'import { load } from "../app/warehouse/orders/custom-load"; !');
    write(projectRoot, "tests/types.test.ts", 'import type { Foo } from "../app/warehouse/orders/custom-load";\n' +
      'import { type Bar } from "../app/warehouse/orders/custom-load"');
    expect(related(runTaskAction("route", input)).files).toEqual([nearby, valid]);
    input.targets = [page + "/unrelated.ts"];
    expect(related(runTaskAction("route", input)).files).toEqual(["tests/unrelated.test.ts"]);
    write(projectRoot, page + "/custom-load.js", "export const load = 2");
    input.targets = [page + "/custom-load.ts"];
    expect(related(runTaskAction("route", input)).files).toEqual([nearby]);
    input.targets = [page];
    expect(related(runTaskAction("route", input))).toBeUndefined();
  });

  it("does not borrow a test or target from a different project or follow symlinks", () => {
    const projectRoot = project();
    const other = project();
    const input = { projectRoot, targets: [page] };
    const test = 'import { load } from "../app/warehouse/orders/custom-load"';
    write(projectRoot, "tests/package.json", "{}");
    write(projectRoot, "tests/nested.test.ts", test);
    fs.mkdirSync(path.join(projectRoot, "test"));
    fs.symlinkSync(write(other, "test/link.test.ts", test), path.join(projectRoot, "test/link.test.ts"));
    write(other, "scripts/tests/external.test.ts", 'import { load } from "../../app/warehouse/orders/custom-load"');
    fs.symlinkSync(path.join(other, "scripts"), path.join(projectRoot, "scripts"), "dir");
    expect(withRelatedTests(notice, decision, input)).toBe(notice);
    fs.symlinkSync(path.join(other, page), path.join(projectRoot, "foreign"), "dir");
    write(projectRoot, "test/foreign.test.ts", 'import { load } from "../foreign/custom-load"');
    for (const target of ["foreign", path.join(other, page), "tests/nested.test.ts"]) {
      expect(withRelatedTests(notice, decision, { projectRoot, targets: [target] })).toBe(notice);
    }
  });

  it("ignores broad, unready and backend tasks without hiding any existing actions", () => {
    const projectRoot = project();
    const input = { projectRoot, targets: [page] };
    write(projectRoot, "test/existing.test.ts", 'import { load } from "../app/warehouse/orders/custom-load"');
    for (const targets of [[], ["."], ["app"], [page, "a", "b", "c"]]) {
      expect(withRelatedTests(notice, decision, { projectRoot, targets })).toBe(notice);
    }
    for (const change of [{ status: "gap" }, { status: "ambiguous" }, { action: { checksAllowed: false } },
      { backendWorkflow: {} }, { requiredChecks: [] }]) {
      expect(withRelatedTests(notice, { ...decision, ...change }, input)).toBe(notice);
    }
    expect(related(runTaskAction("route", { ...input, task: task + "，别运行检查" }))).toBeUndefined();
  });

  it("limits suggestions and skips large files without losing a small direct reference", () => {
    const projectRoot = project();
    const input = { projectRoot, targets: [page] };
    const source = 'import { load } from "../app/warehouse/orders/custom-load"';
    write(projectRoot, "tests/big.spec.ts", source + "\n" + " ".repeat(524288));
    write(projectRoot, "tests/small.spec.ts", source);
    expect(withRelatedTests(notice, decision, input).nextActions[0].files).toEqual(["tests/small.spec.ts"]);
    for (const letter of ["A", "B", "C"]) write(projectRoot, "tests/" + letter + ".test.ts", source);
    expect(withRelatedTests(notice, decision, input).nextActions[0].files).toHaveLength(3);
  });
});

describe("single-page validation dependency evidence", () => {
  it.each(["wl-jh", "robot-admin"])("tracks %s script inputs without executing them or enlarging the task", profile => {
    const root = project(profile);
    const { taskOptions } = require("../lib/task-integration");
    write(root, page + "/index.vue", `<script setup lang="ts">
      import { submit } from "./data";
      import type { Payload } from "@/contracts/command";
      import { init } from "../../init";
      import "./nested/stale";
      import "./linked";
      // import "./unused";
    </script>`);
    write(root, page + "/data.ts", 'import { update } from "@/api/save"; export const submit = update');
    write(root, "src/contracts/command.ts", "export type Payload = string;");
    write(root, "src/api/save.ts", 'throw new Error("validation must not execute this file");');
    write(root, "app/init.ts", "export const init = 0;");
    write(root, page + "/nested/package.json", "{}");
    write(root, page + "/nested/stale.ts", "");
    write(root, page + "/unused.ts", "");
    fs.symlinkSync(path.join(root, page, "unused.ts"), path.join(root, page, "linked.ts"));
    const target = page + "/index.vue";
    for (const tool of ["validate", "wls_validate_page"]) {
      const opts = taskOptions(root, { targets: [target], tool });
      expect(opts.targets).toEqual([target]);
      expect(opts.configFiles).toEqual(expect.arrayContaining([page + "/data.ts", "src/contracts/command.ts", "src/api/save.ts", "app/init.ts"]));
      expect(opts.configFiles.join(",")).not.toMatch(/nested|linked|unused/);
    }
    expect(taskOptions(root, { targets: [target], tool: "scenario-render" }).configFiles).not.toContain("src/api/save.ts");
  });
});
