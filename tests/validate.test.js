"use strict";

/**
 * tests/validate.test.js - validate command end-to-end integration tests
 *
 * Closes the "dog food" gap: the AST/regex engines scan src/views, but the kit
 * repo has no src/views. These tests build a temp project and run the real CLI
 * binary end-to-end, covering regex checks (agGrid/cid/defineColumns/renderOps)
 * and AST checks (K3 el-table / K13 cyclomatic complexity), plus the compliant
 * path and the project-level exemption config.
 *
 * NOTE: assertions use ASCII-only patterns. The validate CLI prints Chinese
 * messages; we match on ASCII substrings guaranteed to appear alongside.
 */

import { afterEach, describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import apiContract from "../lib/api-contract.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "bin", "wl-skills.js");

// 全量并行回归时 Windows 进程启动会明显变慢，避免 5s 默认值造成假失败。
vi.setConfig({ testTimeout: 30000 });

function makeProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wl-validate-e2e-"));
}

function runValidate(cwd, extraArgs = []) {
  return spawnSync("node", [CLI, "validate", "src/views", ...extraArgs], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, FORCE_COLOR: "0" },
    timeout: 30000,
  });
}

function runGit(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", timeout: 30000 });
}

function commitFixture(root) {
  expect(runGit(root, ["init"]).status).toBe(0);
  expect(runGit(root, ["add", "."]).status).toBe(0);
  expect(runGit(root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "-m", "baseline"]).status).toBe(0);
}

// A compliant list page: BaseTable + agGrid + cid + defineColumns + AbstractPageQueryHook
const COMPLIANT_INDEX =
  '<template>\n' +
  '  <BaseTable ref="tableRef" render-type="agGrid" cid="acme-ok" :data="list" :columns="columns" />\n' +
  '  <jh-pagination />\n' +
  '</template>\n' +
  '<script setup lang="ts">\n' +
  'import { tableRef, list, columns } from "./data";\n' +
  '</script>\n';
const COMPLIANT_DATA =
  'import { AbstractPageQueryHook } from "@jhlc/common-core";\n' +
  'import { defineColumns } from "@agile-team/wl-skills-ui/runtime";\n' +
  'const API_CONFIG = { list: "/acme/list" } as const;\n' +
  'export function createPage() {\n' +
  '  const Page = new (class extends AbstractPageQueryHook {\n' +
  '    constructor() { super({ url: { list: API_CONFIG.list } }) }\n' +
  '    columnsDef() { return defineColumns([{ label: "name", name: "name" }]) }\n' +
  '  })()\n' +
  '  return Page.create() as any\n' +
  '}\n' +
  'export const { tableRef, list, columns } = createPage()\n';

function writePage(root, relDir, indexVue, dataTs) {
  const dir = path.join(root, relDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.vue"), indexVue);
  if (dataTs !== undefined) fs.writeFileSync(path.join(dir, "data.ts"), dataTs);
  return dir;
}

// 完整模块契约与页面引用共同作为基线，坏模块用于证明增量检查不会串扫兄弟模块。
function writeDictionaryModule(root, name, { invalid = false } = {}) {
  const relDir = `src/views/produce/${name}`;
  const contract = {
    schemaVersion: 1,
    module: { code: name, name: `${name}模块` },
    dictionaries: [{
      code: `${name}_status`,
      name: "状态",
      order: { field: "STR_KEY", direction: "asc" },
      items: [{ value: "0", label: "停用" }],
      sources: ["page/api.md"],
    }],
  };
  const reference = invalid ? "unregistered_status" : contract.dictionaries[0].code;
  const pageDir = writePage(root, `${relDir}/page`, COMPLIANT_INDEX,
    `${COMPLIANT_DATA}\nexport const status = { dictCode: "${reference}" };\n`);
  const moduleDir = path.dirname(pageDir);
  const stored = structuredClone(contract);
  if (invalid) stored.dictionaries[0].items[0].label = "错误名称";
  fs.writeFileSync(path.join(moduleDir, "dicts.ts"),
    `export const MODULE_DICTIONARIES = ${JSON.stringify(stored)} as const\n`);
  fs.writeFileSync(path.join(pageDir, "api.md"),
    ["```dict-contract", JSON.stringify(contract), "```"].join("\n"));
  return { relDir, moduleDir, pageDir, contract };
}

const LONG_WORKBENCH_INDEX =
  '<template>\n' +
  '  <div class="app-container app-page-container long-workbench">\n' +
  '    <BaseTable render-type="agGrid" cid="long-one" :data="[]" :columns="columns" :height="300" />\n' +
  '    <BaseTable render-type="agGrid" cid="long-two" :data="[]" :columns="columns" :height="260" />\n' +
  '    <BaseTable render-type="agGrid" cid="long-three" :data="[]" :columns="columns" height="240" />\n' +
  '  </div>\n' +
  '</template>\n' +
  '<script setup lang="ts">\n' +
  'import { columns } from "./data";\n' +
  '</script>\n';

const LONG_WORKBENCH_DATA =
  'import { defineColumns } from "@agile-team/wl-skills-ui/runtime";\n' +
  'export const columns = defineColumns([{ label: "name", name: "name" }]);\n';

function writeLongWorkbench(root, scss, indexVue = LONG_WORKBENCH_INDEX) {
  const pageDir = writePage(root, "src/views/acme/long-workbench", indexVue, LONG_WORKBENCH_DATA);
  fs.writeFileSync(path.join(pageDir, "index.scss"), scss);
  return pageDir;
}

const SPLIT_GRID_INDEX =
  '<template>\n' +
  '  <div class="app-container app-page-container split-grid-page">\n' +
  '    <el-tabs class="split-grid-page__tabs">\n' +
  '      <el-tab-pane>\n' +
  '        <div class="split-grid-page__split">\n' +
  '          <jh-drag-row :top-height="320">\n' +
  '            <template #top><SteelListPanel /></template>\n' +
  '            <template #bottom><SteelListPanel /></template>\n' +
  '          </jh-drag-row>\n' +
  '        </div>\n' +
  '      </el-tab-pane>\n' +
  '    </el-tabs>\n' +
  '  </div>\n' +
  '</template>\n' +
  '<style scoped lang="scss">\n' +
  '@import "@/components/layout/split-grid.scss";\n' +
  '</style>\n';

const SPLIT_GRID_STYLES =
  '.split-grid-page { height: 100%; min-height: 0; display: flex; flex-direction: column; }\n' +
  '.split-grid-page__tabs { min-height: 0; display: flex; flex: 1; flex-direction: column; }\n' +
  '.split-grid-page__tabs :deep(.el-tabs__content) { min-height: 0; flex: 1; }\n' +
  '.split-grid-page__tabs :deep(.el-tab-pane) { height: 100%; min-height: 0; }\n' +
  '.split-grid-page__split { min-height: 0; flex: 1; }\n' +
  '.split-grid-page__split :deep(.drager_row) { height: 100%; }\n';

function writeSplitGrid(root, sharedStyles) {
  writePage(root, "src/views/acme/split-grid", SPLIT_GRID_INDEX);
  const sharedDir = path.join(root, "src/components/layout");
  fs.mkdirSync(sharedDir, { recursive: true });
  fs.writeFileSync(path.join(sharedDir, "split-grid.scss"), sharedStyles);
}

describe("validate end-to-end integration", () => {
  it("有效旧表格写法只给建议，JSON 报告与退出码一致", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/json", '<template><el-table /></template>', "export const value = 1\n");
    const result = runValidate(root, ["--json"]);
    const report = JSON.parse(result.stdout);
    expect(result.status).toBe(0);
    expect(report.ok).toBe(true);
    expect(report.summary.errors).toBe(0);
    expect(report.issues.some((issue) => issue.rule === "K3" && issue.level === "warn")).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit fails closed outside a Git worktree", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/page", COMPLIANT_INDEX, COMPLIANT_DATA);
    const result = runValidate(root, ["--pre-commit"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Git/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit keeps dependency-only changes outside the page gate", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/page", COMPLIANT_INDEX, COMPLIANT_DATA);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { vue: "3.4.0" }, wlSkills: { kit: { profile: "wl-jh" } } }));
    expect(runGit(root, ["init"]).status).toBe(0);
    expect(runGit(root, ["add", "package.json"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/跳过页面检测/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit selects staged page-spec.json and validates its structure", () => {
    const root = makeProject();
    const dir = writePage(root, "src/views/acme/spec", COMPLIANT_INDEX, COMPLIANT_DATA);
    commitFixture(root);
    fs.writeFileSync(path.join(dir, "page-spec.json"), "{invalid");
    expect(runGit(root, ["add", "src/views/acme/spec/page-spec.json"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/S0|page-spec/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit blocks an unstaged page dependency read by a staged page", () => {
    const root = makeProject();
    const dir = writePage(root, "src/views/acme/dirty", COMPLIANT_INDEX, COMPLIANT_DATA);
    commitFixture(root);
    fs.writeFileSync(path.join(dir, "index.vue"), COMPLIANT_INDEX + "<!-- staged -->\n");
    expect(runGit(root, ["add", "src/views/acme/dirty/index.vue"]).status).toBe(0);
    fs.writeFileSync(path.join(dir, "data.ts"), COMPLIANT_DATA + "// unstaged\n");
    const result = runValidate(root, ["--pre-commit"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/data\.ts/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit rescans contracts for a staged Delivery Profile and rejects a working-tree-only override", () => {
    const root = makeProject();
    try {
      const page = "src/views/acme/contract";
      const dir = writePage(root, page, "<template><div /></template>",
        'export const pageDefinition = { dataset: dataset({resource: "actual/records", fields: []}) };');
      fs.writeFileSync(path.join(dir, "index.scss"), "");
      const profilePath = path.join(root, apiContract.DELIVERY_PROFILE_RESOURCE);
      fs.mkdirSync(path.dirname(profilePath), { recursive: true });
      const original = structuredClone(apiContract.DEFAULT_PROFILE);
      fs.writeFileSync(profilePath, JSON.stringify(original));
      const contract = apiContract.buildStandaloneContract({ contractId: "records", service: "pl", resource: "actual/records",
        module: "acme", permissionPrefix: "pl_records", profile: original });
      contract.completion.contractStatus = "confirmed";
      fs.writeFileSync(path.join(dir, "api.md"), apiContract.renderApiMarkdown(contract));
      commitFixture(root);

      const changed = structuredClone(original);
      changed.transport.operations.page.path = "alternatePage";
      fs.writeFileSync(profilePath, JSON.stringify(changed));
      expect(runGit(root, ["add", "--", apiContract.DELIVERY_PROFILE_RESOURCE]).status).toBe(0);
      const staged = runValidate(root, ["--pre-commit", "--strict"]);
      expect(staged.status).toBe(1);
      expect(staged.stdout).toContain("AC012 operations.page.externalPath");

      expect(runGit(root, ["restore", "--staged", "--", apiContract.DELIVERY_PROFILE_RESOURCE]).status).toBe(0);
      fs.appendFileSync(path.join(dir, "index.vue"), "\n<!-- staged -->");
      expect(runGit(root, ["add", "--", page + "/index.vue"]).status).toBe(0);
      const unstaged = runValidate(root, ["--pre-commit", "--strict"]);
      expect(unstaged.status).toBe(1);
      expect(unstaged.stderr).toContain(apiContract.DELIVERY_PROFILE_RESOURCE);
      expect(unstaged.stderr).toContain("未暂存或未跟踪");

      fs.writeFileSync(profilePath, JSON.stringify(original));
      const clean = runValidate(root, ["--pre-commit", "--strict"]);
      expect(clean.status, clean.stdout + clean.stderr).toBe(0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("pre-commit distinguishes an ignored custom Profile from an equivalent expanded-install copy", () => {
    const root = makeProject();
    try {
      const rel = "src/views/acme/profile";
      const dir = writePage(root, rel, "<template><div /></template>", "export const enabled = true;");
      fs.writeFileSync(path.join(root, ".gitignore"), apiContract.DELIVERY_PROFILE_RESOURCE + "\n");
      commitFixture(root);
      fs.appendFileSync(path.join(dir, "index.vue"), "\n<!-- staged -->");
      expect(runGit(root, ["add", "--", rel + "/index.vue"]).status).toBe(0);
      const profilePath = path.join(root, apiContract.DELIVERY_PROFILE_RESOURCE);
      fs.mkdirSync(path.dirname(profilePath), { recursive: true });
      fs.writeFileSync(profilePath, JSON.stringify(apiContract.DEFAULT_PROFILE, null, 2));
      expect(runValidate(root, ["--pre-commit"]).status).toBe(0);

      const changed = structuredClone(apiContract.DEFAULT_PROFILE);
      changed.transport.operations.page.path = "alternatePage";
      fs.writeFileSync(profilePath, JSON.stringify(changed));
      const result = runValidate(root, ["--pre-commit"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(apiContract.DELIVERY_PROFILE_RESOURCE);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("pre-commit includes staged deletions in page selection", () => {
    const root = makeProject();
    const dir = writePage(root, "src/views/acme/deleted", COMPLIANT_INDEX, COMPLIANT_DATA);
    commitFixture(root);
    fs.rmSync(path.join(dir, "data.ts"));
    expect(runGit(root, ["add", "-u"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit", "--strict"]);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/data\.ts/);
    expect(result.stdout + result.stderr).not.toMatch(/跳过页面检测/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit blocks deleting only the page entrypoint", () => {
    const root = makeProject();
    const dir = writePage(root, "src/views/acme/entry", COMPLIANT_INDEX, COMPLIANT_DATA);
    commitFixture(root);
    fs.rmSync(path.join(dir, "index.vue"));
    expect(runGit(root, ["add", "-u"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/index\.vue/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit permits deleting the entire page directory", () => {
    const root = makeProject();
    const dir = writePage(root, "src/views/acme/removed", COMPLIANT_INDEX, COMPLIANT_DATA);
    commitFixture(root);
    fs.rmSync(dir, { recursive: true, force: true });
    expect(runGit(root, ["add", "-u"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    expect(result.status).toBe(0);
    fs.rmSync(root, { recursive: true, force: true });
  });
  it("pre-commit 遇到纯文档变更时应跳过页面检测", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/existing", COMPLIANT_INDEX, COMPLIANT_DATA);
    fs.mkdirSync(path.join(root, "docs"), { recursive: true });
    fs.writeFileSync(path.join(root, "docs", "test-plan.md"), "# Test plan\n");
    expect(runGit(root, ["init"]).status).toBe(0);
    expect(runGit(root, ["add", "docs/test-plan.md"]).status).toBe(0);

    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(0);
    expect(output).toMatch(/staged/);
    expect(output).not.toMatch(/index\.vue/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("默认 optional 不要求未接入 mock 的页面生成 mock", () => {
    const root = makeProject();
    const pageDir = writePage(root, "src/views/acme/no-mock", COMPLIANT_INDEX, COMPLIANT_DATA);
    fs.writeFileSync(path.join(pageDir, "index.scss"), "");
    fs.writeFileSync(path.join(pageDir, "api.md"), "# API\n");
    const result = runValidate(root);
    expect(result.stdout + result.stderr).not.toMatch(/mock 中未发现|无 mock 文件|mockPolicy=required/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("disabled 完全跳过 mock 架构和端点检查", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/disabled", COMPLIANT_INDEX, COMPLIANT_DATA);
    fs.mkdirSync(path.join(root, "mock"), { recursive: true });
    fs.writeFileSync(path.join(root, "mock", "partial.ts"), "export default {}\n");
    fs.writeFileSync(
      path.join(root, ".wl-skills-validate.json"),
      JSON.stringify({ mockPolicy: "disabled" }),
    );
    const result = runValidate(root);
    expect(result.stdout + result.stderr).not.toMatch(/mock\/_utils|mock 中未发现|mockPolicy=required/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("required 对缺失 mock 的 API 页面执行阻断", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/required", COMPLIANT_INDEX, COMPLIANT_DATA);
    fs.writeFileSync(
      path.join(root, ".wl-skills-validate.json"),
      JSON.stringify({ mockPolicy: "required" }),
    );
    const result = runValidate(root);
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).toMatch(/mockPolicy=required/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("required mock endpoint matching rejects a longer prefix match", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/required", COMPLIANT_INDEX, COMPLIANT_DATA);
    fs.mkdirSync(path.join(root, "mock"));
    fs.writeFileSync(path.join(root, "mock", "_utils.ts"), "export const ok = 1\n");
    fs.writeFileSync(path.join(root, "mock", "api.ts"), 'export default { "/dev-api/acme/list-all": {} }\n');
    fs.writeFileSync(path.join(root, ".wl-skills-validate.json"), JSON.stringify({ mockPolicy: "required" }));
    const result = runValidate(root);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("/dev-api/acme/list");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("optional 只校验已显式接入 mock 的页面", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/one", COMPLIANT_INDEX, COMPLIANT_DATA);
    writePage(
      root,
      "src/views/acme/two",
      COMPLIANT_INDEX.replace("acme-ok", "acme-two"),
      COMPLIANT_DATA.replaceAll("/acme/list", "/acme/two/list"),
    );
    fs.mkdirSync(path.join(root, "mock", "acme"), { recursive: true });
    fs.writeFileSync(path.join(root, "mock", "_utils.ts"), "export const ok = () => 1\n");
    fs.writeFileSync(
      path.join(root, "mock", "acme", "one.ts"),
      'export default { "/dev-api/acme/list": {} }\n',
    );
    const result = runValidate(root);
    expect(result.stdout + result.stderr).not.toMatch(/\/dev-api\/acme\/two\/list/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("普通模式 warn 不阻断，strict 模式仍阻断", () => {
    const root = makeProject();
    writePage(
      root,
      "src/views/acme/warn-only",
      "<template><div/></template><script setup lang=\"ts\"></script>",
      "export const value = 1;",
    );
    const normal = runValidate(root);
    expect(normal.status).toBe(0);
    expect(normal.stdout + normal.stderr).toMatch(/warn 不阻断/);
    const strict = runValidate(root, ["--strict"]);
    expect(strict.status).not.toBe(0);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("显式排除非页面入口，并按脚本去重运行集中定义语义校验", () => {
    const root = makeProject();
    const pageDir = writePage(
      root,
      "src/views/acme/page",
      "<template><div/></template><script setup lang=\"ts\"></script>",
      [
        'import { taskDefinition as pageDefinition } from "@/views/acme/definitions";',
        "export { pageDefinition };",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(pageDir, "index.scss"), "");
    fs.writeFileSync(path.join(pageDir, "api.md"), "# API\n");
    fs.writeFileSync(path.join(pageDir, "page-spec.json"), JSON.stringify({
      page: "任务",
      features: { definitionSource: "src/views/acme/definitions" },
    }));
    const secondPageDir = writePage(
      root,
      "src/views/acme/second-page",
      "<template><div/></template><script setup lang=\"ts\"></script>",
      [
        'import { secondDefinition as pageDefinition } from "@/views/acme/other-definitions";',
        "export { pageDefinition };",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(secondPageDir, "index.scss"), "");
    fs.writeFileSync(path.join(secondPageDir, "api.md"), "# API\n");
    fs.writeFileSync(path.join(secondPageDir, "page-spec.json"), JSON.stringify({
      page: "任务二",
      features: { definitionSource: "src/views/acme/other-definitions" },
    }));
    writePage(
      root,
      "src/views/acme/style",
      "<template><span/></template><script setup lang=\"ts\"></script>",
    );
    fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "scripts", "validate-definitions.js"),
      'require("fs").appendFileSync("definition-validator-runs.txt", "x");\nprocess.exit(0);\n',
    );
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      scripts: { "validate:definitions": "node scripts/validate-definitions.js" },
      wlSkills: { kit: { profile: "wl-jh" } },
    }));
    fs.writeFileSync(path.join(root, ".wl-skills-validate.json"), JSON.stringify({
      excludePagePaths: ["src/views/acme/style"],
      definitionValidators: [
        { source: "src/views/acme/definitions", script: "validate:definitions" },
        { source: "src/views/acme/other-definitions", script: "validate:definitions" },
      ],
    }));

    const result = runValidate(root);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(0);
    expect(output).toMatch(/定义语义校验已通过/);
    expect(fs.readFileSync(path.join(root, "definition-validator-runs.txt"), "utf8")).toBe("x");
    expect(output).not.toMatch(/src\/views\/acme\/style/);
    expect(output).not.toMatch(/未解析到对应实现/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("集中定义缺少语义校验器时以 D3 提示，strict 模式阻断", () => {
    const root = makeProject();
    const pageDir = writePage(
      root,
      "src/views/acme/delegated",
      "<template><div/></template><script setup lang=\"ts\"></script>",
      [
        'import { pageDefinition } from "@/views/acme/definitions";',
        "export { pageDefinition };",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(pageDir, "api.md"), "# API\n");
    fs.writeFileSync(path.join(pageDir, "page-spec.json"), JSON.stringify({
      page: "集中定义页",
      features: { definitionSource: "src/views/acme/definitions" },
      query: [{ name: "status", type: "dict", dictCode: "task_status" }],
    }));

    const normal = runValidate(root);
    expect(normal.status, normal.stdout + normal.stderr).toBe(0);
    expect(normal.stdout + normal.stderr).toMatch(/D3|禁止按字段名猜字典/);
    const strictResult = runValidate(root, ["--strict"]);
    expect(strictResult.status).not.toBe(0);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("compliant list page: no K3/K13 errors in output", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/ok", COMPLIANT_INDEX, COMPLIANT_DATA);
    fs.mkdirSync(path.join(root, "mock"), { recursive: true });
    fs.writeFileSync(path.join(root, "mock", "_utils.ts"), "export const ok = () => 1\n");
    fs.writeFileSync(path.join(root, "mock", "acme.ts"), 'export default { "/dev-api/acme/list": {} }\n');

    const res = runValidate(root);
    const out = res.stdout + res.stderr;
    // Page was detected
    expect(out).toMatch(/src\/views\/acme\/ok/);
    // No K3 error (el-table replacement) and no K13 error (complexity)
    expect(out).not.toMatch(/el-table/);
    expect(out).not.toMatch(/big\(\)/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("K3: list page uses el-table without BaseTable -> reports error", () => {
    const root = makeProject();
    writePage(
      root,
      "src/views/acme/bad",
      '<template><el-table><el-table-column label="x" prop="x"/></el-table><jh-pagination/></template>\n' +
        '<script setup lang="ts">const list: any[] = []</script>\n',
    );
    const res = runValidate(root);
    const out = res.stdout + res.stderr;
    // K3 issue text mentions el-table and BaseTable
    expect(out).toMatch(/el-table/);
    expect(out).toMatch(/BaseTable/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("K13: high cyclomatic complexity function -> reports error", () => {
    const root = makeProject();
    // 12 nested ifs -> complexity 13 > 10
    const ifs = "if(1){".repeat(12) + "}".repeat(12);
    writePage(
      root,
      "src/views/acme/cmplx",
      '<template><BaseTable render-type="agGrid" cid="c" :data="[]" :columns="[]"/><jh-pagination/></template>\n' +
        '<script setup lang="ts">function big(){' + ifs + '}</script>\n',
    );
    const res = runValidate(root);
    const out = res.stdout + res.stderr;
    // K13 issue text includes the function name; fix box includes "K13"
    expect(out).toMatch(/big\(\)/);
    expect(out).toMatch(/K13/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("regex: BaseTable missing render-type + cid + defineColumns -> reports error", () => {
    const root = makeProject();
    writePage(
      root,
      "src/views/acme/regex",
      '<template><BaseTable :data="list" :columns="columns"/></template>\n' +
        '<script setup lang="ts">import { list, columns } from "./data"</script>\n',
      'const API_CONFIG = { list: "/acme/list" } as const;\n' +
        'export const list: any[] = [];\nexport const columns: any[] = [];\n',
    );
    const res = runValidate(root);
    const out = res.stdout + res.stderr;
    expect(out).toMatch(/render-type/);
    expect(out).toMatch(/cid/);
    expect(out).toMatch(/defineColumns/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("project-level exemption: K3 exempted for designer dir -> no el-table error", () => {
    const root = makeProject();
    fs.writeFileSync(
      path.join(root, ".wl-skills-validate.json"),
      JSON.stringify({
        exemptions: [
          { paths: ["src/views/designer"], rules: ["K3"], reason: "form designer" },
        ],
      }),
    );
    writePage(
      root,
      "src/views/designer/p",
      '<template><el-table><el-table-column label="x" prop="x"/></el-table></template>\n' +
        '<script setup lang="ts"></script>\n',
    );
    const res = runValidate(root);
    const out = res.stdout + res.stderr;
    // K3 exempted: el-table should NOT appear in issue output (only in K3 message)
    expect(out).not.toMatch(/el-table/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("D1: api.md dictionary contract must be aggregated into module dicts.ts", () => {
    const root = makeProject();
    const moduleDir = path.join(root, "src", "views", "acme", "module");
    writePage(root, "src/views/acme/module/page", COMPLIANT_INDEX, COMPLIANT_DATA);
    const pageContract = {
      schemaVersion: 1,
      module: { code: "acme", name: "示例模块" },
      dictionaries: [{
        code: "status",
        name: "状态",
        order: { field: "STR_KEY", direction: "asc" },
        items: [{ value: "0", label: "停用" }],
        sources: [],
      }],
    };
    fs.writeFileSync(
      path.join(moduleDir, "dicts.ts"),
      `export const MODULE_DICTIONARIES = ${JSON.stringify({
        ...pageContract,
        dictionaries: [{
          ...pageContract.dictionaries[0],
          items: [{ value: "0", label: "错误名称" }],
          sources: ["page/api.md"],
        }],
      })} as const\n`,
    );
    fs.writeFileSync(
      path.join(moduleDir, "page", "api.md"),
      ["```dict-contract", JSON.stringify(pageContract), "```"].join("\n"),
    );
    const res = runValidate(root);
    const out = res.stdout + res.stderr;
    expect(out).toMatch(/dicts\.ts/);
    expect(out).toMatch(/value=0/);
    expect(res.status).not.toBe(0);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("D2: runtime dictionary reference must be registered in module contract", () => {
    const root = makeProject();
    const moduleDir = path.join(root, "src", "views", "acme", "module");
    writePage(
      root,
      "src/views/acme/module/page",
      COMPLIANT_INDEX,
      `${COMPLIANT_DATA}\nexport const status = { dictCode: "unknownStatus" };\n`,
    );
    const pageContract = {
      schemaVersion: 1,
      module: { code: "acme", name: "示例模块" },
      dictionaries: [{
        code: "knownStatus",
        name: "已知状态",
        order: { field: "STR_KEY", direction: "asc" },
        items: [{ value: "0", label: "停用" }],
        sources: [],
      }],
    };
    fs.writeFileSync(
      path.join(moduleDir, "dicts.ts"),
      `export const MODULE_DICTIONARIES = ${JSON.stringify({
        ...pageContract,
        dictionaries: [{
          ...pageContract.dictionaries[0],
          sources: ["page/api.md"],
        }],
      })} as const\n`,
    );
    fs.writeFileSync(
      path.join(moduleDir, "page", "api.md"),
      ["```dict-contract", JSON.stringify(pageContract), "```"].join("\n"),
    );
    const res = runValidate(root);
    const out = res.stdout + res.stderr;
    expect(res.status).not.toBe(0);
    expect(out).toMatch(/unknownStatus/);
    expect(out).toMatch(/D2/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("C1: page import of a catalog component must be materialized", () => {
    const root = makeProject();
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ dependencies: { vue: "3.2.0", "@jhlc/common-core": "3.1.0" }, wlSkills: { kit: { profile: "wl-jh" } } }),
    );
    const index = COMPLIANT_INDEX.replace(
      'import { tableRef, list, columns } from "./data";',
      'import { tableRef, list, columns } from "./data";\n' +
        'import c_formModal from "@/components/local/c_formModal/index.vue";',
    );
    writePage(root, "src/views/acme/component", index, COMPLIANT_DATA);
    const result = runValidate(root);
    const output = result.stdout + result.stderr;
    expect(result.status).not.toBe(0);
    expect(output).toMatch(/C1/);
    expect(output).toMatch(/component ensure/);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("pre-commit 字典契约增量范围", () => {
  const roots = [];
  function project() {
    const root = makeProject();
    roots.push(root);
    return root;
  }
  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  it.each([
    { sibling: "pm", upgrade: false },
    { sibling: "pm", upgrade: true },
    { sibling: "steelmaking-other", upgrade: false },
  ])("staged 页面不扫描未修改的 $sibling 字典，依赖升级 $upgrade", ({ sibling, upgrade }) => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    writeDictionaryModule(root, sibling, { invalid: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { report: "2.19.1" }, wlSkills: { kit: { profile: "wl-jh" } } }));
    commitFixture(root);
    fs.appendFileSync(path.join(current.pageDir, "index.vue"), "<!-- report adjustment -->\n");
    const staged = [`${current.relDir}/page/index.vue`];
    if (upgrade) {
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { report: "file:vendor/report-2.20.0.tgz" }, wlSkills: { kit: { profile: "wl-jh" } } }));
      fs.mkdirSync(path.join(root, "vendor"));
      fs.writeFileSync(path.join(root, "vendor/report-2.20.0.tgz"), "offline archive fixture");
      staged.push("package.json", "vendor/report-2.20.0.tgz");
    }
    expect(runGit(root, ["add", ...staged]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(0);
    expect(output).toMatch(/字典契约 1/);
    expect(output).not.toMatch(/unregistered_status|value=0|D1|D2/);
  });

  it("真实暂存字典删项仍阻断未修改页面的契约与引用", () => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    writeDictionaryModule(root, "pm", { invalid: true });
    commitFixture(root);
    const next = { ...current.contract, dictionaries: [] };
    fs.writeFileSync(path.join(current.moduleDir, "dicts.ts"),
      `export const MODULE_DICTIONARIES = ${JSON.stringify(next)} as const\n`);
    expect(runGit(root, ["add", `${current.relDir}/dicts.ts`]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/D1/);
    expect(output).toMatch(/D2/);
    expect(output).toMatch(/steelmaking_status/);
    expect(output).not.toMatch(/unregistered_status/);
  });

  it("真实暂存页面契约变更仍执行模块D1校验", () => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    writeDictionaryModule(root, "pm", { invalid: true });
    commitFixture(root);
    current.contract.dictionaries[0].items[0].label = "启用";
    fs.writeFileSync(path.join(current.pageDir, "api.md"),
      ["```dict-contract", JSON.stringify(current.contract), "```"].join("\n"));
    expect(runGit(root, ["add", `${current.relDir}/page/api.md`]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/D1/);
    expect(output).toMatch(/value=0/);
    expect(output).not.toMatch(/unregistered_status/);
  });

  it("暂存页面新增未登记字典引用仍阻断D2", () => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    commitFixture(root);
    fs.appendFileSync(path.join(current.pageDir, "data.ts"),
      'export const material = { dictCode: "missing_material" };\n');
    expect(runGit(root, ["add", `${current.relDir}/page/data.ts`]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/D2/);
    expect(output).toMatch(/missing_material/);
  });

  it("非precommit全量仍报告未修改模块的D1和D2", () => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    writeDictionaryModule(root, "pm", { invalid: true });
    commitFixture(root);
    fs.appendFileSync(path.join(current.pageDir, "index.vue"), "<!-- report adjustment -->\n");
    expect(runGit(root, ["add", `${current.relDir}/page/index.vue`]).status).toBe(0);
    const result = runValidate(root);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/D1/);
    expect(output).toMatch(/D2/);
    expect(output).toMatch(/unregistered_status/);
    expect(output).toMatch(/produce\/pm\/dicts\.ts/);
  });

  it("暂存删除dicts.ts但现存页面仍引用时阻断", () => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    commitFixture(root);
    fs.rmSync(path.join(current.moduleDir, "dicts.ts"));
    expect(runGit(root, ["add", "-u"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/D1|D2/);
    expect(output).toMatch(/dicts\.ts/);
  });

  it("完整删除模块不会因已删除契约或无关坏模块阻断", () => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    writeDictionaryModule(root, "pm", { invalid: true });
    commitFixture(root);
    fs.rmSync(current.moduleDir, { recursive: true });
    expect(runGit(root, ["add", "-u"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(0);
    expect(output).not.toMatch(/unregistered_status|value=0/);
  });

  it("暂存删除最后的dict-contract页面文档时明确阻断D1", () => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    commitFixture(root);
    fs.rmSync(path.join(current.pageDir, "api.md"));
    expect(runGit(root, ["add", "-u"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/D1/);
    expect(output).toMatch(/api\.md|dict-contract/);
  });

  it("仅暂存共享字典引用时不扩大页面范围且仍阻断D2", () => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    const shared = path.join(current.moduleDir, "shared.ts");
    fs.writeFileSync(shared, "export const material = 1;\n");
    fs.appendFileSync(path.join(current.pageDir, "data.ts"),
      'import { material } from "../shared";\nexport const sharedMaterial = material;\n');
    commitFixture(root);
    fs.writeFileSync(shared, 'export const material = { dictCode: "missing_material" };\n');
    expect(runGit(root, ["add", `${current.relDir}/shared.ts`]).status).toBe(0);
    const runId = "staged-shared-dictionary";
    const result = runValidate(root, ["--pre-commit", "--run-id", runId]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/页面目录: 0/);
    expect(output).toMatch(/D2/);
    expect(output).toMatch(/missing_material/);
    expect(output).not.toMatch(/未发现包含 index|跳过页面检测/);
    const status = spawnSync(process.execPath, [CLI, "status", "--run-id", runId, "--json"], { cwd: root, encoding: "utf8" });
    const receipt = JSON.parse(status.stdout);
    expect(receipt.validationStatus).toBe("failed");
    expect(receipt.tools[0].checks).toContainEqual(expect.objectContaining({ id: "dictionary-contract", status: "failed", reason: expect.stringContaining("D2") }));
    expect(receipt.tools[0].checkedFiles).toContainEqual(expect.objectContaining({ path: `${current.relDir}/dicts.ts` }));
  });

  it.each(["../../pm/dicts", "@/views/produce/pm/dicts"])("暂存页面通过 %s 导入的跨模块字典也应校验", (source) => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    writeDictionaryModule(root, "pm", { invalid: true });
    commitFixture(root);
    fs.appendFileSync(path.join(current.pageDir, "data.ts"),
      `import { MODULE_DICTIONARIES } from "${source}";\nexport const importedModule = MODULE_DICTIONARIES.module.code;\n`);
    expect(runGit(root, ["add", `${current.relDir}/page/data.ts`]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/D1/);
    expect(output).toMatch(/produce\/pm\/dicts\.ts/);
    expect(output).toMatch(/value=0/);
  });

  it.each(["dicts.ts", "page/api.md", "shared.ts"])("相关字典校验依赖 %s 有未暂存修改时阻断", (file) => {
    const root = project();
    const current = writeDictionaryModule(root, "steelmaking");
    fs.writeFileSync(path.join(current.moduleDir, "shared.ts"), "export const material = 1;\n");
    fs.appendFileSync(path.join(current.pageDir, "data.ts"),
      'import { material } from "../shared";\nexport const sharedMaterial = material;\n');
    commitFixture(root);
    fs.appendFileSync(path.join(current.pageDir, "index.vue"), "<!-- report adjustment -->\n");
    expect(runGit(root, ["add", `${current.relDir}/page/index.vue`]).status).toBe(0);
    fs.appendFileSync(path.join(current.moduleDir, file), "\n// unstaged change\n");
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(1);
    expect(output).toMatch(/未暂存|未跟踪/);
    expect(output).toContain(`${current.relDir}/${file}`);
  });
});

describe("pre-commit 共享模块误报修复（2.18.2）", () => {
  it("暂存文件另有未暂存改动时阻断，避免校验工作区而提交旧内容", () => {
    const root = makeProject();
    const dir = writePage(root, "src/views/acme/partial", COMPLIANT_INDEX, COMPLIANT_DATA);
    expect(runGit(root, ["init"]).status).toBe(0);
    expect(runGit(root, ["add", "src/views/acme/partial/index.vue"]).status).toBe(0);
    fs.writeFileSync(path.join(dir, "index.vue"), COMPLIANT_INDEX + "<!-- later change -->\n");
    const result = runValidate(root, ["--pre-commit"]);
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).toMatch(/暂存文件仍有未暂存修改/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("仅 staged src/views 下无 index.vue 的共享目录时应跳过而非阻断", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/existing", COMPLIANT_INDEX, COMPLIANT_DATA);
    const sharedDir = path.join(root, "src/views/acme/shared");
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.writeFileSync(path.join(sharedDir, "runtime.ts"), "export const x = 1;\n");
    expect(runGit(root, ["init"]).status).toBe(0);
    expect(runGit(root, ["add", "src/views/acme/shared/runtime.ts"]).status).toBe(0);

    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(0);
    expect(output).toMatch(/跳过页面检测/);
    expect(output).toMatch(/definitionValidators/);
    expect(output).not.toMatch(/未发现包含 index/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("共享目录与页面文件同时 staged 时页面仍正常校验", () => {
    const root = makeProject();
    writePage(root, "src/views/acme/mixed", COMPLIANT_INDEX, COMPLIANT_DATA);
    const sharedDir = path.join(root, "src/views/acme/shared");
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.writeFileSync(path.join(sharedDir, "runtime.ts"), "export const x = 1;\n");
    expect(runGit(root, ["init"]).status).toBe(0);
    expect(runGit(root, ["add", "."]).status).toBe(0);

    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(0);
    expect(output).not.toMatch(/跳过页面检测|未发现包含 index/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("全量（非 pre-commit）无页面时仍保留错误信号", () => {
    const root = makeProject();
    fs.mkdirSync(path.join(root, "src/views/empty"), { recursive: true });
    const result = runValidate(root);
    const output = result.stdout + result.stderr;
    expect(result.status, output).not.toBe(0);
    expect(output).toMatch(/未发现包含 index/);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("K20 长工作台滚动所有权", () => {
  it("阻断多个固定高度表格被 app-page-container 裁切", () => {
    const root = makeProject();
    writeLongWorkbench(root,
      "/* .long-workbench { overflow: auto; } */\n.long-workbench { min-height: 600px; }\n");
    const result = runValidate(root);
    const output = result.stdout + result.stderr;
    expect(result.status, output).not.toBe(0);
    expect(output).toMatch(/K20/);
    expect(output).toMatch(/overflow:auto\/scroll/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("根容器本地样式声明纵向滚动后通过", () => {
    const root = makeProject();
    writeLongWorkbench(root, ".long-workbench { min-height: 0; overflow-y: auto; }\n");
    const result = runValidate(root);
    const output = result.stdout + result.stderr;
    expect(output).not.toMatch(/K20/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("递归识别通过 @/ 引入的共享 SCSS", () => {
    const root = makeProject();
    writeLongWorkbench(root, '@import "@/components/layout/long-page.scss";\n');
    const sharedDir = path.join(root, "src/components/layout");
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.writeFileSync(path.join(sharedDir, "long-page.scss"), ".long-workbench { overflow: auto; }\n");
    const result = runValidate(root);
    const output = result.stdout + result.stderr;
    expect(output).not.toMatch(/K20/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("jh-drag 分栏页面不套用长工作台规则", () => {
    const root = makeProject();
    const splitIndex = LONG_WORKBENCH_INDEX
      .replace('<div class="app-container app-page-container long-workbench">',
        '<div class="app-container app-page-container long-workbench"><jh-drag-row>')
      .replace("  </div>\n</template>", "    </jh-drag-row></div>\n</template>");
    writeLongWorkbench(root, ".long-workbench { min-height: 600px; }\n", splitIndex);
    const result = runValidate(root);
    expect(result.stdout + result.stderr).not.toMatch(/K20/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit 能从仅暂存的共享 SCSS 反查受影响页面", () => {
    const root = makeProject();
    writeLongWorkbench(root, '@import "@/components/layout/long-page.scss";\n');
    const sharedDir = path.join(root, "src/components/layout");
    fs.mkdirSync(sharedDir, { recursive: true });
    const sharedFile = path.join(sharedDir, "long-page.scss");
    fs.writeFileSync(sharedFile, ".long-workbench { overflow: auto; }\n");
    expect(runGit(root, ["init"]).status).toBe(0);
    expect(runGit(root, ["add", "."]).status).toBe(0);
    expect(runGit(root, ["-c", "user.name=wl-skills", "-c", "user.email=wl-skills@example.com",
      "commit", "-m", "baseline"]).status).toBe(0);
    const baseline = runValidate(root);
    expect(baseline.stdout + baseline.stderr).not.toMatch(/K20/);
    fs.writeFileSync(sharedFile, ".long-workbench { min-height: 600px; }\n");
    expect(runGit(root, ["add", "src/components/layout/long-page.scss"]).status).toBe(0);

    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).not.toBe(0);
    expect(output).toMatch(/K20/);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("K21 Tabs 分栏表格高度链", () => {
  it("阻断缺少高度传递的 Tabs + jh-drag + AG Grid 页面", () => {
    const root = makeProject();
    writeSplitGrid(root, ".split-grid-page { min-height: calc(100vh - 132px); }\n");
    const result = runValidate(root);
    const output = result.stdout + result.stderr;
    expect(result.status, output).not.toBe(0);
    expect(output).toMatch(/K21/);
    expect(output).toMatch(/height:100%/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("识别 SFC style 引入的共享 SCSS，完整高度链通过", () => {
    const root = makeProject();
    writeSplitGrid(root, SPLIT_GRID_STYLES);
    const result = runValidate(root);
    expect(result.stdout + result.stderr).not.toMatch(/K21/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("pre-commit 能从 SFC 引入的共享 SCSS 反查高度链回退", () => {
    const root = makeProject();
    writeSplitGrid(root, SPLIT_GRID_STYLES);
    expect(runGit(root, ["init"]).status).toBe(0);
    expect(runGit(root, ["add", "."]).status).toBe(0);
    expect(runGit(root, ["-c", "user.name=wl-skills", "-c", "user.email=wl-skills@example.com",
      "commit", "-m", "baseline"]).status).toBe(0);
    const sharedFile = path.join(root, "src/components/layout/split-grid.scss");
    fs.writeFileSync(sharedFile, ".split-grid-page { min-height: calc(100vh - 132px); }\n");
    expect(runGit(root, ["add", "src/components/layout/split-grid.scss"]).status).toBe(0);
    const result = runValidate(root, ["--pre-commit"]);
    const output = result.stdout + result.stderr;
    expect(result.status, output).not.toBe(0);
    expect(output).toMatch(/K21/);
    fs.rmSync(root, { recursive: true, force: true });
  });
});


describe("写法建议和真实缺陷的门禁边界", () => {
  it("识别经组合函数和相对导入调用的 defineColumns", () => {
    const root = makeProject();
    try {
      writePage(root, "src/views/acme/composables", COMPLIANT_INDEX, 'import { useBaseTable } from "../../../composables/useBaseTable"; export function usePage() { return { columns: useBaseTable().columns([]) }; }');
      fs.mkdirSync(path.join(root, "src/composables"), { recursive: true });
      fs.writeFileSync(path.join(root, "src/composables/useBaseTable.ts"), 'import { defineColumns } from "@agile-team/wl-skills-ui/runtime"; export const useBaseTable = () => ({ columns: (value) => defineColumns(value) });');
      const result = runValidate(root, ["--json"]);
      const report = JSON.parse(result.stdout);
      expect(result.status).toBe(0);
      expect(report.issues.some((issue) => issue.text.includes("建议通过 defineColumns"))).toBe(false);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it("原生控件和组合函数可兼容，空动作仍阻断", () => {
    const root = makeProject();
    try {
      writePage(root, "src/views/acme/empty-action", '<template><el-select /><el-table /></template>', 'export function usePage() { return { toolbar: [{ label: "保存", onClick: () => {} }] }; }');
      const result = runValidate(root, ["--json"]);
      const report = JSON.parse(result.stdout);
      expect(result.status).toBe(1);
      expect(report.issues.some((issue) => issue.level === "error" && issue.text.includes("空 onClick"))).toBe(true);
      expect(report.issues.filter((issue) => ["K3", "K5", "K10"].includes(issue.rule)).every((issue) => issue.level !== "error")).toBe(true);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
