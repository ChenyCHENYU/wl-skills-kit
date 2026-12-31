"use strict";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import apiContract from "../lib/api-contract.js";
import astRules from "../lib/ast-rules.js";

const { DEFAULT_PROFILE, buildStandaloneContract, renderApiMarkdown } = apiContract;
const { runAstRules } = astRules;

function project(size) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wl-kit-ast-profile-"));
  const profile = structuredClone(DEFAULT_PROFILE);
  profile.profileId = "custom-page20";
  profile.transport.pagination.defaultSize = 20;
  profile.transport.pagination.maxSize = 1000;
  const files = {
    "package.json": JSON.stringify({ wlSkills: { kit: { profile: "wl-jh" } } }),
    ".wl-skills/contracts/wl-delivery-profile.v1.json": JSON.stringify(profile),
    "src/views/profile-case/index.vue": `<template><div /></template><script setup lang="ts">const ready = true;</script>`,
    "src/views/profile-case/data.ts": `export const page = { current: 1, size: ${size} };`,
  };
  for (const [relative, content] of Object.entries(files)) {
    const absolute = path.join(root, relative);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content, "utf8");
  }
  return root;
}

describe("K15 使用项目 Profile", () => {
  it("项目默认 20 通过，硬编码回基线 10 反而报告漂移", () => {
    const validRoot = project(20);
    const driftRoot = project(10);
    try {
      expect(runAstRules(validRoot, "src/views").issues.filter((item) => item.rule === "K15")).toEqual([]);
      expect(runAstRules(driftRoot, "src/views").issues.some((item) => item.rule === "K15")).toBe(true);
    } finally {
      fs.rmSync(validRoot, { recursive: true, force: true });
      fs.rmSync(driftRoot, { recursive: true, force: true });
    }
  });
});

describe("K9 配置驱动页面的机器契约", () => {
  function bindingFixture(root) {
    const page = path.join(root, "src/views/profile-case");
    fs.writeFileSync(path.join(page, "data.ts"), 'export const pageDefinition = {dataset: dataset({resource:"actual/records", fields:[field("piece_no","物件号",{query:true})]})};');
    const profile = JSON.parse(fs.readFileSync(path.join(root, ".wl-skills/contracts/wl-delivery-profile.v1.json"), "utf8"));
    const contract = (contractId = "records", resource = "actual/records") => {
      const value = buildStandaloneContract({ contractId, service: "pl", resource, module: "demo", permissionPrefix: "demo_record", entity: "DemoRecord", description: "实绩记录", profile });
      value.completion.contractStatus = "confirmed";
      value.models.pageRequest.push({ name: "pieceNo", description: "物件号", required: false, type: "string" });
      return value;
    };
    return { page, contract, check: strict => runAstRules(root, "src/views", { strict }).issues.filter(item => item.rule === "K9") };
  }

  it("验证 data.ts 的实际查询字段，镜像与普通 Markdown 无法代替机器契约", () => {
    const root = project(20);
    const page = path.join(root, "src/views/profile-case");
    const check = (strict = false) => runAstRules(root, "src/views", { strict }).issues.filter((item) => item.rule === "K9");
    try {
      fs.writeFileSync(path.join(page, "data.ts"), `
        export const pageDefinition = {
          dataset: dataset({
            resource: "actual/records",
            fields: [
              field("piece_no", "物件号", { query: true }),
              field("summary", "展示摘要"),
              field("local", "本地筛选", { query: true, contractField: false }),
              field("dynamic", "动态字段", { query: true, ...override }),
            ],
          }),
        };
      `);
      fs.writeFileSync(path.join(page, "page-spec.json"), JSON.stringify({ role: "mirror" }));
      expect(check()).toEqual([expect.objectContaining({ level: "warn", text: expect.stringContaining("接口契约待验") })]);
      fs.writeFileSync(path.join(page, "api.md"), "# 查询\nPOST /pl/actual/records/queryPage\n");
      expect(check(true)).toEqual([expect.objectContaining({ level: "error", text: expect.stringContaining("接口契约待验") })]);

      const profile = JSON.parse(fs.readFileSync(path.join(root, ".wl-skills/contracts/wl-delivery-profile.v1.json"), "utf8"));
      const contract = buildStandaloneContract({ contractId: "demo-record", service: "pl", resource: "actual/records", module: "demo", permissionPrefix: "demo_record", entity: "DemoRecord", description: "实绩记录", profile });
      contract.completion.contractStatus = "confirmed";
      const identity = { name: "pieceNo", description: "物件号", required: false, type: "string" };
      contract.models[contract.operations.page.requestModel].push(identity);
      fs.writeFileSync(path.join(page, "api.md"), renderApiMarkdown(contract));
      expect(check(true)).toEqual([]);

      identity.name = "materialCode";
      fs.writeFileSync(path.join(page, "api.md"), renderApiMarkdown(contract));
      expect(check()).toEqual([expect.objectContaining({ level: "warn", text: expect.stringContaining("piece_no") })]);

      fs.writeFileSync(path.join(page, "api.md"), '```wl-api-contract\n{"broken":\n```\n');
      expect(check()).toEqual([expect.objectContaining({ level: "error", text: expect.stringContaining("JSON 解析失败") })]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("唯一适用的分页机器契约通过，错资源、重复绑定、禁用查询与缺失模型分别报告", () => {
    const root = project(20);
    try {
      const { page, contract, check } = bindingFixture(root);
      const cases = [
        [[contract("other-contract", "actual/other")], "实际 0 个"],
        [[contract("nested-contract", "archive/actual/records")], "实际 0 个"],
        [[contract(), contract("other-contract")], "实际 2 个"],
        [[contract()], null],
      ];
      const disabled = contract();
      disabled.operations.page.implemented = false;
      cases.push([[disabled], "未声明可用"]);
      const incomplete = contract();
      incomplete.operations.page.requestModel = "missingRequest";
      cases.push([[incomplete], "requestModel"]);
      const unrelatedEndpoint = contract();
      unrelatedEndpoint.operations.page.externalPath = "/pl/actual/other/queryPage";
      unrelatedEndpoint.frontend.apiConfig.list = unrelatedEndpoint.operations.page.externalPath;
      for (const [contracts, reason] of cases) {
        fs.writeFileSync(path.join(page, "api.md"), contracts.map(value => renderApiMarkdown(value)).join("\n"));
        if (!reason) {
          expect(check(true)).toEqual([]);
          continue;
        }
        expect(check(false)).toEqual([expect.objectContaining({ check: "api-contract-binding", level: "warn", text: expect.stringContaining(reason) })]);
        expect(check(true)).toEqual([expect.objectContaining({ check: "api-contract-binding", level: "error", text: expect.stringContaining(reason) })]);
      }
      const nestedQuery = contract();
      nestedQuery.operations.page.externalPath = "/pl/actual/records/archive/queryPage";
      nestedQuery.frontend.apiConfig.list = nestedQuery.operations.page.externalPath;
      for (const invalid of [unrelatedEndpoint, nestedQuery]) {
        fs.writeFileSync(path.join(page, "api.md"), renderApiMarkdown(invalid));
        expect(check(false)).toEqual([expect.objectContaining({ check: "api-contract-binding", level: "warn", text: expect.stringContaining("分页查询路径") })]);
        expect(check(true)).toEqual([expect.objectContaining({ check: "api-contract-binding", level: "error", text: expect.stringContaining("分页查询路径") })]);
      }
      const wrongGateway = contract();
      wrongGateway.transport.externalBasePath = "/gateway/pl/actual/records";
      for (const operation of Object.values(wrongGateway.operations)) operation.externalPath = "/gateway" + operation.externalPath;
      for (const name of Object.keys(wrongGateway.frontend.apiConfig)) wrongGateway.frontend.apiConfig[name] = "/gateway" + wrongGateway.frontend.apiConfig[name];
      fs.writeFileSync(path.join(page, "api.md"), renderApiMarkdown(wrongGateway));
      expect(check(true)).toEqual([expect.objectContaining({ check: "api-contract-binding", level: "error", text: expect.stringContaining("外部基址") })]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("使用页面显式的契约文件，文件内容变化使旧 AST 缓存失效", () => {
    const root = project(20);
    try {
      const { page, contract, check } = bindingFixture(root);
      fs.writeFileSync(path.join(page, "page-spec.json"), JSON.stringify({ apiContract: "interface.md" }));
      fs.writeFileSync(path.join(page, "api.md"), renderApiMarkdown(contract("other-contract", "actual/other")));
      const custom = path.join(page, "interface.md");
      fs.writeFileSync(custom, renderApiMarkdown(contract()));
      expect(check(true)).toEqual([]);
      fs.writeFileSync(custom, renderApiMarkdown(contract("other-contract", "actual/other")));
      expect(check(true)).toEqual([expect.objectContaining({ check: "api-contract-binding", text: expect.stringContaining("实际 0 个") })]);
      fs.writeFileSync(path.join(page, "data.ts"), 'export { pageDefinition } from "./shared-definition";');
      expect(check(false)).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("真实 CLI 回执在非严格模式标记待验证，严格模式明确阻断", () => {
    const root = project(20);
    try {
      const { page, contract } = bindingFixture(root);
      fs.writeFileSync(path.join(page, "index.scss"), "");
      fs.writeFileSync(path.join(page, "api.md"), renderApiMarkdown(contract("other-contract", "actual/other")));
      const cli = path.resolve(import.meta.dirname, "../bin/wl-skills.js");
      const run = (...args) => {
        const result = spawnSync(process.execPath, [cli, ...args, "--run-id", "api-binding-proof", "--json"], { cwd: root, encoding: "utf8" });
        return { status: result.status, report: JSON.parse(result.stdout) };
      };
      const nonStrict = run("validate", "src/views/profile-case");
      expect(nonStrict.status).toBe(0);
      expect(nonStrict.report.validationStatus).toBe("partial");
      expect(nonStrict.report.checks).toContainEqual(expect.objectContaining({ id: "api-contract-binding", status: "unverified" }));
      const recorded = run("status");
      expect(recorded.report.tools.find(tool => tool.tool === "validate").checks).toContainEqual(expect.objectContaining({ id: "api-contract-binding", status: "unverified" }));
      const strict = run("validate", "src/views/profile-case", "--strict");
      expect(strict.status).toBe(1);
      expect(strict.report.checks).toContainEqual(expect.objectContaining({ id: "api-contract-binding", status: "failed" }));
      fs.writeFileSync(path.join(page, "api.md"), renderApiMarkdown(contract()));
      const repaired = run("validate", "src/views/profile-case", "--strict");
      expect(repaired.status, JSON.stringify(repaired.report.issues)).toBe(0);
      expect(repaired.report.issues.some(issue => issue.check === "api-contract-binding")).toBe(false);
      expect(repaired.report.checks).toContainEqual(expect.objectContaining({ id: "api-contract-binding", status: "passed", evidencePaths: ["src/views/profile-case/api.md"] }));
      const cached = run("validate", "src/views/profile-case", "--strict");
      expect(cached.report.summary.astCacheHits).toBe(1);
      expect(cached.report.checks).toContainEqual(expect.objectContaining({ id: "api-contract-binding", status: "passed" }));

      const profileFile = path.join(root, ".wl-skills/contracts/wl-delivery-profile.v1.json");
      const actualProfile = JSON.parse(fs.readFileSync(profileFile, "utf8"));
      actualProfile.transport.operations.page.path = "differentPage";
      fs.writeFileSync(profileFile, JSON.stringify(actualProfile));
      expect(run("status").report).toMatchObject({ stale: true, validationStatus: "stale" });
      const changed = run("validate", "src/views/profile-case");
      expect(changed.status).toBe(1);
      expect(changed.report.summary.astCacheHits).toBe(0);
      expect(changed.report.checks).toContainEqual(expect.objectContaining({ id: "api-contract-binding", status: "failed", reason: expect.stringContaining("AC012") }));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("绑定内置 Profile 时创建项目覆盖会使原收据过期", () => {
    const root = project(20);
    try {
      const page = path.join(root, "src/views/profile-case");
      const profileFile = path.join(root, ".wl-skills/contracts/wl-delivery-profile.v1.json");
      fs.unlinkSync(profileFile);
      const cli = path.resolve(import.meta.dirname, "../bin/wl-skills.js");
      const run = (...args) => JSON.parse(spawnSync(process.execPath, [cli, ...args, "--run-id", "default-profile-proof", "--json"], { cwd: root, encoding: "utf8" }).stdout);
      fs.writeFileSync(path.join(page, "index.scss"), "");
      run("validate", "src/views/profile-case");
      expect(run("status").stale).toBe(false);
      fs.writeFileSync(profileFile, JSON.stringify(DEFAULT_PROFILE));
      expect(run("status").stale).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("以 index.vue 为目标的成功回执绑定实际页范围，新增契约选择器会使 K9 过期", () => {
    const root = project(20);
    try {
      const { page, contract } = bindingFixture(root);
      fs.writeFileSync(path.join(page, "index.scss"), "");
      fs.writeFileSync(path.join(page, "api.md"), renderApiMarkdown(contract()));
      const cli = path.resolve(import.meta.dirname, "../bin/wl-skills.js");
      const run = (...args) => JSON.parse(spawnSync(process.execPath, [cli, ...args, "--run-id", "page-contract-selector", "--json"], { cwd: root, encoding: "utf8" }).stdout);
      const target = "src/views/profile-case/index.vue";
      expect(run("validate", target, "--strict").checks).toContainEqual(expect.objectContaining({ id: "api-contract-binding", status: "passed" }));
      expect(run("status").tools[0]).toMatchObject({ targets: ["src/views/profile-case"], summary: { requestedTarget: target } });
      fs.writeFileSync(path.join(page, "interface.md"), renderApiMarkdown(contract("other-contract", "actual/other")));
      fs.writeFileSync(path.join(page, "page-spec.json"), JSON.stringify({ apiContract: "interface.md" }));
      expect(run("status")).toMatchObject({ stale: true, validationStatus: "stale" });
      expect(run("validate", target, "--strict").checks).toContainEqual(expect.objectContaining({ id: "api-contract-binding", status: "failed" }));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
