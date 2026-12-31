import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { toolchainSources, pageConfig } from "../lib/page-toolchain.js";
import { draftTarget } from "../lib/page-codegen-check.js";

let project;
afterEach(() => project && fs.rmSync(project, { recursive: true, force: true }));

describe("PC 项目的配置入口", () => {
  it.each(["js", "ts", "cjs", "mjs", "cts", "mts"])("识别 .%s 并保留原入口，不加载脚本", ext => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "kit-tools-"));
    const entry = "eslint.config." + ext;
    fs.writeFileSync(path.join(project, entry), "throw new Error('must not execute')");
    fs.writeFileSync(path.join(project, ".prettierrc"), "{}");
    expect(toolchainSources(project)).toEqual({ eslint: [entry], legacy: [], prettier: [".prettierrc"] });
  });

  it("并存时保留所有入口，不把静态命中当作已生效", () => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "kit-tools-"));
    for (const name of ["eslint.config.js", "eslint.config.cjs"]) fs.writeFileSync(path.join(project, name), "");
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ eslintConfig: {}, prettier: {} }));
    expect(toolchainSources(project)).toEqual({
      eslint: ["eslint.config.js", "eslint.config.cjs"],
      legacy: ["package.json#eslintConfig"],
      prettier: ["package.json#prettier"],
    });
  });
});

const templateConfig = { eslintConfig: "eslint.config.js", prettierConfig: ".prettierrc", prettierVersion: "3.3.0" };

describe("生成前按源码真实位置匹配工具配置", () => {
  it.each(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "vue"])("允许 src 下任意源码目录的 .%s 草稿", ext => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "kit-source-"));
    for (const dir of ["views/page", "components/form", "shared", "util"]) {
      const file = `src/${dir}/example.${ext}`;
      expect(draftTarget(project, file)).toBe(path.join(project, file));
    }
    expect(fs.readdirSync(project)).toEqual([]);
  });

  it("拒绝未支持类型、非源码路径及跨目录别名", () => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "kit-source-"));
    for (const file of ["scripts/setup.js", "src-old/a.ts", "src/../outside.ts", "src/a.json", "src/a.ts.bak", "../a.js"]) {
      expect(() => draftTarget(project, file)).toThrow();
    }
    fs.mkdirSync(path.join(project, "src/views"), { recursive: true });
    fs.symlinkSync(path.join(project, "src/views"), path.join(project, "src/alias"), "junction");
    expect(() => draftTarget(project, "src/alias/data.ts")).toThrow(/实际路径/);
  });
});

it("只使用已登记项目自己的页面配置，普通项目不套用默认预设", () => {
  expect(pageConfig({})).toBeNull();
  expect(pageConfig({ type: "module", robotStandards: { vuePage: 1 } })).toEqual({
    eslintConfig: "eslint.config.mjs", prettierConfig: ".prettierrc.cjs", prettierVersion: "3.10.3",
  });
  expect(pageConfig({ robotStandards: { vuePage: 1, vuePageConfig: templateConfig } })).toEqual(templateConfig);
});

it.each([
  { eslintConfig: "../eslint.config.js" }, { prettierConfig: ".wrong" }, { prettierVersion: "^3" },
  { command: "untrusted" }, { prettierConfig: undefined },
])("拒绝不完整或越界的页面基线 %j", fields => {
  const vuePageConfig = { ...templateConfig, ...fields };
  expect(() => pageConfig({ robotStandards: { vuePage: 1, vuePageConfig } })).toThrow(/vuePageConfig/);
});

it("未启用页面基线时不能单独登记覆盖配置", () => {
  expect(() => pageConfig({ robotStandards: { vuePageConfig: templateConfig } })).toThrow(/vuePageConfig/);
});

it("从已声明的二进制入口拦截被遮蔽的草稿，失败时不输出源码、不覆盖文件", () => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), "kit-page-check-"));
  const robotStandards = { vuePage: 1, vuePageConfig: templateConfig };
  fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ robotStandards }));
  for (const name of ["eslint.config.js", ".prettierrc", ".eslintrc.json"]) {
    fs.writeFileSync(path.join(project, name), "throw Error('should not load')");
  }
  const target = "src/views/orders/data.ts";
  fs.mkdirSync(path.dirname(path.join(project, target)), { recursive: true });
  fs.writeFileSync(path.join(project, target), "export const saved = 1;");
  const entry = path.resolve(import.meta.dirname, "..", require("../package.json").bin["wl-page-check"]);
  const result = spawnSync(process.execPath, [entry, target], { cwd: project, encoding: "utf8", input: "draft" });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("多个入口");
  expect(fs.readFileSync(path.join(project, target), "utf8")).toBe("export const saved = 1;");
});

it("已登记的页面在多入口时先拒绝，不能执行工程配置", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-multi-config-"));
  try {
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ robotStandards: { vuePage: 1 } }));
    for (const f of ["eslint.config.mjs", "eslint.config.js", ".prettierrc.js"]) {
      fs.writeFileSync(path.join(root, f), "throw Error('should not load')");
    }
    expect(() => require("../lib/page-codegen-check").pageChecker(root)).toThrow(/多个入口/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("帮助不依赖项目，错误参数和缺少工具时不输出草稿", () => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), "kit-page-help-"));
  const entry = path.resolve(import.meta.dirname, "..", require("../package.json").bin["wl-page-check"]);
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], {
    cwd: project, encoding: "utf8", input: "private draft", timeout: 5000,
  });
  for (const flag of ["--help", "-h"]) {
    const result = run(flag);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("wl-page-check src/views/");
    expect(result.stderr).toBe("");
  }
  expect(run().stderr).toContain("用法");
  expect(run("--unknown").stderr).toContain("用法");
  expect(run("src/views/a.vue").stderr).toContain("项目根目录");
  fs.writeFileSync(path.join(project, "package.json"), "{}");
  const failure = run("src/views/a.vue");
  expect(failure.status).toBe(1);
  expect(failure.stderr).toContain("安装开发依赖");
  expect(failure.stdout).toBe("");
  expect(fs.readdirSync(project)).toEqual(["package.json"]);
});
