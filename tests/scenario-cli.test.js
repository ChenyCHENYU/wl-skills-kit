"use strict";

/**
 * tests/scenario-cli.test.js — wl-skills scenario CLI 黑盒冒烟
 *
 * 覆盖：validate（合法/非法）、render 预览不写盘（安全默认）、
 * render --confirm 真实落盘、extract 从 canonical 页面提取并落盘 JSON。
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compileScenario } from "../lib/scenario-compiler.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(__dirname, "..", "bin", "wl-skills.js");

function fixtureDoc() {
  return {
    kind: "wl-scenario",
    schemaVersion: 1,
    templateId: "universal.list",
    domain: "sale",
    pattern: "list",
    renderTrack: "codegen",
    page: "客户档案",
    pageId: "CUST_CLI_001",
    dir: "src/views/sale/customer-cli",
    serviceShort: "sale",
    resourceName: "customer",
    tableCid: "cust-cli01",
    query: [{ name: "companyName", label: "公司名称", type: "input" }],
    columns: [{ name: "companyName", label: "公司名称", minWidth: 150 }],
    toolbar: [{ label: "新增", color: "primary" }],
    operations: [
      { label: "编辑", action: "edit" },
      { label: "删除", action: "del" },
    ],
    formSections: [
      {
        name: "base",
        label: "基本信息",
        fields: [{ name: "companyName", label: "公司名称", required: true }],
      },
    ],
    features: {},
  };
}

function runCli(cwd, cliArgs) {
  return execFileSync(process.execPath, [BIN, ...cliArgs], {
    cwd,
    encoding: "utf8",
    stderr: "pipe",
  });
}

function runCliFail(cwd, cliArgs) {
  try {
    runCli(cwd, cliArgs);
    return null;
  } catch (error) {
    return { stdout: error.stdout || "", status: error.status };
  }
}

describe("wl-skills scenario CLI", () => {
  let tmpRoot;

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wl-scenario-cli-"));
    const scenarioPath = path.join(tmpRoot, "customer.scenario.json");
    fs.writeFileSync(scenarioPath, JSON.stringify(fixtureDoc(), null, 2));
  });

  afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("validate 合法 scenario 通过", () => {
    const out = runCli(tmpRoot, ["scenario", "validate", "--input", "customer.scenario.json"]);
    expect(out).toContain("✔ scenario 结构合法");
  });

  it("validate 非法 scenario 退出非零并给出错误", () => {
    const bad = { ...fixtureDoc(), pageId: "" };
    const badPath = path.join(tmpRoot, "bad.scenario.json");
    fs.writeFileSync(badPath, JSON.stringify(bad));
    const result = runCliFail(tmpRoot, ["scenario", "validate", "--input", "bad.scenario.json"]);
    expect(result).not.toBeNull();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("缺少 pageId");
  });

  it("render 默认预览不写盘，--confirm 才落盘四件套", () => {
    const preview = runCli(tmpRoot, [
      "scenario", "render", "--input", "customer.scenario.json",
    ]);
    expect(preview).toContain("预览（track=codegen）");
    expect(preview).toContain("默认不写入");
    const outDir = path.join(tmpRoot, "src", "views", "sale", "customer-cli");
    expect(fs.existsSync(path.join(outDir, "data.ts"))).toBe(false);

    const applied = runCli(tmpRoot, [
      "scenario", "render", "--input", "customer.scenario.json", "--confirm",
    ]);
    expect(applied).toContain("已生成");
    for (const name of ["data.ts", "index.vue", "index.scss", "page-spec.json"]) {
      expect(fs.existsSync(path.join(outDir, name))).toBe(true);
    }
    const spec = JSON.parse(fs.readFileSync(path.join(outDir, "page-spec.json"), "utf8"));
    expect(spec.pageId).toBe("CUST_CLI_001");
  });

  it("render 产物与编译器输出一致（CLI 只做 IO 不改内容）", () => {
    const outDir = path.join(tmpRoot, "src", "views", "sale", "customer-cli");
    const compiled = compileScenario(fixtureDoc());
    const written = fs.readFileSync(path.join(outDir, "data.ts"), "utf8");
    expect(written).toBe(compiled.files["data.ts"]);
  });

  it("pre-commit selects a page when only its referenced scenario JSON is staged", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "wl-scenario-staged-"));
    try {
      fs.writeFileSync(path.join(root, "customer.scenario.json"), JSON.stringify(fixtureDoc()));
      runCli(root, ["scenario", "render", "--input", "customer.scenario.json", "--confirm"]);
      expect(spawnSync("git", ["init"], { cwd: root }).status).toBe(0);
      expect(spawnSync("git", ["add", "."], { cwd: root }).status).toBe(0);
      expect(spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "-m", "baseline"], { cwd: root }).status).toBe(0);
      const changed = fixtureDoc();
      changed.page = "更新后的客户档案";
      fs.writeFileSync(path.join(root, "customer.scenario.json"), JSON.stringify(changed));
      expect(spawnSync("git", ["add", "customer.scenario.json"], { cwd: root }).status).toBe(0);
      const result = runCliFail(root, ["validate", "src/views", "--pre-commit"]);
      expect(result).not.toBeNull();
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("W1");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("extract 从 canonical 页面提取并落盘 JSON", () => {
    const out = runCli(tmpRoot, [
      "scenario", "extract", "--page", "src/views/sale/customer-cli",
      "--output", "extracted.scenario.json", "--confirm",
    ]);
    expect(out).toContain("已提取");
    const extracted = JSON.parse(
      fs.readFileSync(path.join(tmpRoot, "extracted.scenario.json"), "utf8"),
    );
    // 语义投影一致（placeholder 属编译默认值，提取时会显式捕获，属预期增益）
    expect(extracted.query.map((q) => [q.name, q.label, q.type])).toEqual([["companyName", "公司名称", "input"]]);
    expect(extracted.operations.map((op) => op.action)).toEqual(["edit", "del"]);
    expect(extracted.tableCid).toBe("cust-cli01");
  });

  it("用真实 CLI 升级、提取并逐字校验版本 2，同时拒绝旧产物和新版串用", () => {
    const dir = "src/views/sale/customer-revision";
    const input = "customer-revision.scenario.json";
    const inputPath = path.join(tmpRoot, input);
    const legacy = { ...fixtureDoc(), dir };
    fs.writeFileSync(inputPath, JSON.stringify(legacy));
    runCli(tmpRoot, ["scenario", "render", "--input", input, "--confirm"]);
    expect(runCli(tmpRoot, ["scenario", "verify", "--input", input, "--page", dir])).toContain("零漂移");

    fs.writeFileSync(inputPath, JSON.stringify({ ...legacy, renderRevision: 2 }));
    expect(runCliFail(tmpRoot, ["scenario", "verify", "--input", input, "--page", dir]).status).toBe(1);
    runCli(tmpRoot, ["scenario", "render", "--input", input, "--confirm", "--force"]);
    runCli(tmpRoot, ["scenario", "extract", "--page", dir, "--output", "extracted-revision.scenario.json"]);
    const extracted = JSON.parse(fs.readFileSync(path.join(tmpRoot, "extracted-revision.scenario.json"), "utf8"));
    expect(extracted).toMatchObject({ renderRevision: 2, tableCid: legacy.tableCid });
    fs.writeFileSync(inputPath, JSON.stringify(extracted));
    expect(runCli(tmpRoot, ["scenario", "verify", "--input", input, "--page", dir])).toContain("零漂移");
  });

  it("未知子命令退出非零", () => {
    const result = runCliFail(tmpRoot, ["scenario", "unknown"]);
    expect(result).not.toBeNull();
    expect(result.status).toBe(1);
  });

  it("verify：产物未被手改时零漂移通过", () => {
    const out = runCli(tmpRoot, [
      "scenario", "verify", "--input", "customer.scenario.json",
      "--page", "src/views/sale/customer-cli",
    ]);
    expect(out).toContain("字节级一致（零漂移）");
  });

  it("verify：产物被手改后报告漂移并退出非零", () => {
    const dataTs = path.join(tmpRoot, "src", "views", "sale", "customer-cli", "data.ts");
    const original = fs.readFileSync(dataTs, "utf8");
    fs.writeFileSync(dataTs, original.replace("minWidth: 150", "minWidth: 180"));
    const result = runCliFail(tmpRoot, [
      "scenario", "verify", "--input", "customer.scenario.json",
      "--page", "src/views/sale/customer-cli",
    ]);
    expect(result).not.toBeNull();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("data.ts");
    expect(result.stdout).toContain("漂移");
    fs.writeFileSync(dataTs, original);
  });

  it("verify：产物缺失时报告 missing 并退出非零", () => {
    const result = runCliFail(tmpRoot, [
      "scenario", "verify", "--input", "customer.scenario.json",
      "--page", "src/views/sale/not-exists",
    ]);
    expect(result).not.toBeNull();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("产物缺失");
  });

  it("render 落盘的 page-spec 携带 scenarioRef（相对页面目录）", () => {
    const spec = JSON.parse(
      fs.readFileSync(
        path.join(tmpRoot, "src", "views", "sale", "customer-cli", "page-spec.json"),
        "utf8",
      ),
    );
    expect(spec.scenarioRef).toBe("../../../../customer.scenario.json");
    expect(
      fs.existsSync(path.resolve(tmpRoot, "src/views/sale/customer-cli", spec.scenarioRef)),
    ).toBe(true);
  });

  it("validate 自动核对 scenarioRef：无漂移时零 W1，手改产物后报 W1 漂移", () => {
    const pageDir = path.join(tmpRoot, "src", "views", "sale", "customer-cli");
    // 裸临时项目可能有其他 warn/error（与 W1 无关），只断言 W1 出现/消失
    const tolerant = (cliArgs) => runCliFail(tmpRoot, cliArgs)?.stdout ?? "";
    expect(tolerant(["validate", "--json"])).not.toContain("W1");

    const dataTs = path.join(pageDir, "data.ts");
    const original = fs.readFileSync(dataTs, "utf8");
    fs.writeFileSync(dataTs, original.replace("minWidth: 150", "minWidth: 999"));
    const drifted = tolerant(["validate", "--json"]);
    expect(drifted).toContain("W1");
    expect(drifted).toContain("漂移");
    fs.writeFileSync(dataTs, original);
    expect(tolerant(["validate", "--json"])).not.toContain("W1");
  });

  it("自动 W1 不读取子工程场景，并以 CI 批准的预设拒绝同工程的外来生成器", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "wl-scenario-ownership-"));
    const wl = fixtureDoc();
    const input = "work.scenario.json";
    const specFile = path.join(root, wl.dir, "page-spec.json");
    const claim = (profile) => fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      devDependencies: { "@agile-team/wl-skills-kit": "*", vue: "^3.4.0" }, wlSkills: { kit: { profile } },
    }));
    const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const validate = (...args) => {
      const result = runCliFail(root, ["validate", wl.dir, "--json", ...args]);
      expect(result?.status).toBe(1);
      return JSON.parse(result.stdout);
    };
    try {
      claim("wl-jh");
      fs.writeFileSync(path.join(root, input), JSON.stringify(wl));
      runCli(root, ["scenario", "render", "--input", input, "--confirm"]);
      const spec = JSON.parse(fs.readFileSync(specFile, "utf8"));
      git("init");
      git("add", "package.json");
      git("status", "--short", "--branch");
      git("branch", "--show-current");
      git("worktree", "list", "--porcelain");
      git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "-m", "approve WL preset");
      const approved = git("rev-parse", "HEAD");

      const childInput = "nested/foreign.scenario.json";
      fs.mkdirSync(path.join(root, "nested"));
      fs.writeFileSync(path.join(root, "nested/package.json"), JSON.stringify({ name: "nested", private: true }));
      fs.writeFileSync(path.join(root, childInput), "broken JSON that the validator must not read");
      fs.writeFileSync(specFile, JSON.stringify({ ...spec, scenarioRef: path.relative(wl.dir, childInput) }));
      const nested = validate();
      expect(nested.summary.checkedFiles).not.toContain(childInput);
      expect(nested.issues.filter(issue => issue.rule === "W1")).toEqual([
        expect.objectContaining({ text: expect.stringContaining("另一个项目边界") }),
      ]);
      const alias = "linked.scenario.json";
      fs.symlinkSync(childInput, path.join(root, alias));
      fs.writeFileSync(specFile, JSON.stringify({ ...spec, scenarioRef: path.relative(wl.dir, alias) }));
      const linked = validate();
      expect(linked.summary.checkedFiles).not.toContain(alias);
      expect(linked.issues.filter(issue => issue.rule === "W1")).toEqual([
        expect.objectContaining({ text: expect.stringContaining("另一个项目边界") }),
      ]);

      const foreign = JSON.parse(fs.readFileSync(new URL("../profiles/robot-admin/templates/list.scenario.example.json", import.meta.url), "utf8"));
      fs.writeFileSync(path.join(root, input), JSON.stringify({ ...foreign, dir: wl.dir }));
      fs.writeFileSync(specFile, JSON.stringify(spec));
      claim("robot-admin");
      const ci = validate("--profile-base", approved);
      expect(ci.summary.profile.id).toBe("wl-jh");
      expect(ci.issues.some(issue => issue.rule === "PROFILE_BINDING")).toBe(true);
      expect(ci.issues.filter(issue => issue.rule === "W1")).toEqual([
        expect.objectContaining({ text: "场景使用 robot-admin 生成器，当前项目预设为 wl-jh" }),
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    ["edited", "漂移"],
    ["deleted", "不存在"],
  ])("W1 回执在页外 Scenario 源 %s 后过期", (mutation, reason) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "wl-scenario-receipt-"));
    const scope = `src/views/sale/scenario-freshness-${mutation}`;
    const input = `checks/scenario-freshness-${mutation}.json`;
    const source = path.join(root, input);
    const doc = { ...fixtureDoc(), dir: scope, renderRevision: 2, toolbar: [], operations: [], formSections: [] };
    try {
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
        devDependencies: { "@agile-team/wl-skills-kit": "*", vue: "^3.4.0" }, wlSkills: { kit: { profile: "wl-jh" } },
      }));
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, JSON.stringify(doc));
      runCli(root, ["scenario", "render", "--input", input, "--confirm"]);

      const receiptArgs = ["--run-id", `scenario-freshness-${mutation}`, "--json"];
      const validate = ["validate", scope, ...receiptArgs];
      const checked = JSON.parse(runCli(root, validate));
      expect(checked.issues.some(issue => issue.rule === "W1")).toBe(false);
      expect(checked.summary.checkedFiles).toContain(input);
      const status = () => JSON.parse(runCli(root, ["status", ...receiptArgs]));
      expect(status()).toMatchObject({
        stale: false,
        tools: [expect.objectContaining({ checkedFiles: expect.arrayContaining([expect.objectContaining({ path: input, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) })]) })],
      });

      if (mutation === "deleted") fs.unlinkSync(source);
      else fs.writeFileSync(source, JSON.stringify({ ...doc, columns: [{ ...doc.columns[0], label: "合同公司" }] }));
      expect(status()).toMatchObject({ stale: true, validationStatus: "stale" });
      const rerun = runCliFail(root, validate);
      expect(rerun?.status).toBe(1);
      expect(JSON.parse(rerun.stdout).issues).toContainEqual(expect.objectContaining({ rule: "W1", text: expect.stringContaining(reason) }));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("from-spec：page-spec 引导为 scenario JSON 并可渲染", () => {
    const specPath = path.join(tmpRoot, "page-spec.input.json");
    fs.writeFileSync(specPath, JSON.stringify({
      schemaVersion: 1,
      pageId: "FS_CLI_001",
      page: "引导测试页 <批次> {{汇总}}",
      dir: "src/views/bench/fromspec",
      mode: "LIST",
      query: [{ name: "code", label: "编码" }],
      columns: [{ name: "code", label: "编码" }],
      toolbar: [{ label: "新增", color: "primary" }],
      operations: [{ label: "编辑" }, { label: "删除" }],
      formSections: [{ name: "main", label: "基本信息", fields: [{ name: "code", label: "编码" }] }],
      apiConfig: { list: "/bench/record/search" },
      deliveryProfile: { method: "get", current: 1, size: 10 },
      features: {},
    }));
    const out = runCli(tmpRoot, [
      "scenario", "from-spec", "--input", "page-spec.input.json",
      "--service", "bench", "--resource", "record", "--table-cid", "fs-cli001",
      "--output", "fromspec.scenario.json", "--confirm",
    ]);
    expect(out).toContain("已生成");
    const doc = JSON.parse(fs.readFileSync(path.join(tmpRoot, "fromspec.scenario.json"), "utf8"));
    expect(doc.pattern).toBe("list");
    expect(doc.renderTrack).toBe("codegen");
    expect(doc.renderRevision).toBe(2);
    expect(doc.generator).toEqual({ profile: "wl-jh", revision: 3 });
    const rendered = runCli(tmpRoot, [
      "scenario", "render", "--input", "fromspec.scenario.json",
      "--output", "src/views/bench/fromspec", "--confirm",
    ]);
    expect(rendered).toContain("已生成");
    const dataTs = fs.readFileSync(
      path.join(tmpRoot, "src", "views", "bench", "fromspec", "data.ts"), "utf8",
    );
    expect(dataTs).toContain('list: "/bench/record/search"');
    expect(dataTs).toContain('import { RequestMethod } from "@jhlc/types/src/request-type";');
    expect(dataTs).toContain("requestMethod: RequestMethod.get");
    expect(dataTs).not.toContain("/bench/record/export");
    const page = "src/views/bench/fromspec";
    expect(fs.readFileSync(path.join(tmpRoot, page, "index.vue"), "utf8")).toContain("&#60;批次&#62; &#123;&#123;汇总&#125;&#125;");
    const extracted = JSON.parse(runCli(tmpRoot, ["scenario", "extract", "--page", page, "--json"]));
    expect(extracted.generator).toEqual(doc.generator);
    expect(extracted.apiConfig.list).toBe("/bench/record/search");
    fs.writeFileSync(path.join(tmpRoot, "fromspec.scenario.json"), JSON.stringify(extracted));
    expect(JSON.parse(runCli(tmpRoot, ["scenario", "verify", "--input", "fromspec.scenario.json", "--page", page, "--json"])).ok).toBe(true);
    expect(dataTs).toContain('export const TABLE_CID = "fs-cli001"');
  });

  it("草稿指出缺失的真实操作和表单，确认生成不会落盘", () => {
    const doc = { ...fixtureDoc(), formSections: [], dir: "src/views/bench/incomplete" };
    fs.writeFileSync(path.join(tmpRoot, "incomplete-spec.json"), JSON.stringify({
      ...doc,
      mode: "LIST",
      toolbar: [{ label: "新增", color: "primary" }, { label: "补发订单" }],
    }));
    const converted = JSON.parse(runCli(tmpRoot, [
      "scenario", "from-spec", "--input", "incomplete-spec.json",
      "--service", "bench", "--resource", "record", "--table-cid", "bench-incomplete", "--json",
    ]));
    expect(converted.toolbar[1].handler).toContain("TODO");
    fs.writeFileSync(path.join(tmpRoot, "incomplete.json"), JSON.stringify(converted));
    const input = ["--input", "incomplete.json", "--json"];
    const validation = JSON.parse(runCli(tmpRoot, ["scenario", "validate", ...input]));
    expect(validation).toMatchObject({ ok: true, ready: false });
    expect(validation.gaps).toEqual(expect.arrayContaining([expect.stringContaining("补发订单"), expect.stringContaining("formSections")]));
    const failure = runCliFail(tmpRoot, ["scenario", "render", ...input, "--confirm"]);
    expect(failure.status).toBe(1);
    expect(JSON.parse(failure.stdout).errors).toEqual(validation.gaps);
    expect(fs.existsSync(path.join(tmpRoot, doc.dir))).toBe(false);
  });

  it("新版列表模板列出渲染器无法保真的表单控件", () => {
    const doc = { ...fixtureDoc(), generator: { profile: "wl-jh", revision: 2 } };
    doc.formSections[0].fields.push({ name: "active", label: "启用", type: "select", defaultValue: false });
    const input = "form-controls.json";
    fs.writeFileSync(path.join(tmpRoot, input), JSON.stringify(doc));
    const result = JSON.parse(runCli(tmpRoot, ["scenario", "validate", "--input", input, "--json"]));
    expect(result).toMatchObject({ ok: true, ready: false, gaps: [expect.stringContaining("启用")] });
  });

  it("缺少删除端点和日期终点时不写入，补齐后可生成和逐字复验", () => {
    const doc = { ...fixtureDoc(), dir: "src/views/partial", generator: { profile: "wl-jh", revision: 3 },
      serviceShort: undefined, resourceName: undefined, apiConfig: { list: "/sales/list" },
      query: [{ name: "dates", label: "日期", type: "dateRange", startName: "from" }],
      operations: [{ label: "删除", action: "del" }], formSections: [], toolbar: [] };
    const input = ["--input", "partial.json", "--json"];
    const save = () => fs.writeFileSync(path.join(tmpRoot, "partial.json"), JSON.stringify(doc));
    save();
    const result = JSON.parse(runCli(tmpRoot, ["scenario", "validate", ...input]));
    expect(result.ready).toBe(false);
    expect(result.gaps).toEqual(expect.arrayContaining([expect.stringContaining("apiConfig.remove"), expect.stringContaining("endName")]));
    const render = ["scenario", "render", ...input, "--confirm"];
    expect(runCliFail(tmpRoot, render)?.status).toBe(1);
    expect(fs.existsSync(path.join(tmpRoot, doc.dir))).toBe(false);
    doc.query[0].endName = "to";
    doc.apiConfig.remove = "/sales/remove/{id}";
    save();
    expect(JSON.parse(runCli(tmpRoot, render)).ok).toBe(true);
    expect(JSON.parse(runCli(tmpRoot, ["scenario", "verify", ...input, "--page", doc.dir])).ok).toBe(true);
  });

  it("主从表的未实现操作生成前可见，旧产物仍能按原生成器复验", () => {
    const dir = "src/views/bench/master";
    const doc = {
      ...fixtureDoc(),
      pattern: "master-detail",
      dir,
      subTables: [{ name: "details", label: "明细", resource: "detail", columns: [{ name: "code", label: "编码" }], operations: [{ label: "修改" }] }],
    };
    const input = "master.json";
    fs.writeFileSync(path.join(tmpRoot, input), JSON.stringify(doc));
    const renderRef = path.relative(path.join(tmpRoot, dir), path.join(tmpRoot, input)).replace(/\\/g, "/");
    const legacy = compileScenario(doc, { scenarioRef: renderRef });
    expect(legacy.ok).toBe(true);
    fs.mkdirSync(path.join(tmpRoot, dir), { recursive: true });
    for (const [file, content] of Object.entries(legacy.files)) fs.writeFileSync(path.join(tmpRoot, dir, file), content);
    const check = JSON.parse(runCli(tmpRoot, ["scenario", "validate", "--input", input, "--json"]));
    expect(check.gaps).toEqual(expect.arrayContaining([expect.stringContaining("主从表"), expect.stringContaining("operations")]));
    expect(runCli(tmpRoot, ["scenario", "verify", "--input", input, "--page", dir])).toContain("零漂移");
  });

  it("生成与提取均拒绝通过 force 覆盖自己的输入", () => {
    const dir = "src/views/bench/same-target";
    const input = `${dir}/page-spec.json`;
    fs.mkdirSync(path.join(tmpRoot, dir), { recursive: true });
    const original = JSON.stringify({ ...fixtureDoc(), dir });
    fs.writeFileSync(path.join(tmpRoot, input), original);
    const failed = runCliFail(tmpRoot, ["scenario", "render", "--input", input, "--confirm", "--force", "--json"]);
    expect(failed.status).toBe(1);
    expect(failed.stdout).toContain("不能覆盖输入文件");
    expect(fs.readFileSync(path.join(tmpRoot, input), "utf8")).toBe(original);
    expect(fs.existsSync(path.join(tmpRoot, dir, "data.ts"))).toBe(false);
    const extract = runCliFail(tmpRoot, ["scenario", "extract", "--page", "src/views/sale/customer-cli", "--output", "src/views/sale/customer-cli/data.ts", "--force", "--json"]);
    expect(extract.status).toBe(1);
    expect(extract.stdout).toContain("不能覆盖输入文件");
  });

  it("from-spec 缺编译参数时报错退出", () => {
    const result = runCliFail(tmpRoot, [
      "scenario", "from-spec", "--input", "page-spec.input.json",
    ]);
    expect(result).not.toBeNull();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("tableCid");
  });
});
