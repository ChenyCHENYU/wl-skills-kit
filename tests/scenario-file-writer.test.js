"use strict";

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { writeScenarioFiles } = require("../lib/scenario-file-writer");

function makeProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wl-scenario-writer-"));
}

describe("scenario file transaction", () => {
  it("restores overwritten files and removes newly created files after a partial failure", () => {
    const root = makeProject();
    const page = path.join(root, "page");
    fs.mkdirSync(page);
    fs.writeFileSync(path.join(page, "data.ts"), "original");
    let installs = 0;
    const io = {
      ...fs,
      linkSync(source, target) {
        if (source.includes(".tmp.") && ++installs === 2) throw new Error("injected failure");
        return fs.linkSync(source, target);
      },
    };
    expect(() => writeScenarioFiles(root, [
      { name: "page/data.ts", content: "changed" },
      { name: "new/index.vue", content: "new" },
    ], { force: true, fs: io })).toThrow("injected failure");
    expect(fs.readFileSync(path.join(page, "data.ts"), "utf8")).toBe("original");
    expect(fs.existsSync(path.join(root, "new"))).toBe(false);
    expect(fs.readdirSync(page)).toEqual(["data.ts"]);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("preflights every collision before changing files", () => {
    const root = makeProject();
    fs.writeFileSync(path.join(root, "existing.ts"), "original");
    expect(() => writeScenarioFiles(root, [
      { name: "new.ts", content: "new" },
      { name: "existing.ts", content: "changed" },
    ])).toThrow(/--force/);
    expect(fs.readdirSync(root)).toEqual(["existing.ts"]);
    fs.rmSync(root, { recursive: true, force: true });
  });
});


it("preserves a new file that appears between staging and publication", () => {
  const root = makeProject();
  const target = path.join(root, "index.vue");
  try {
    const io = { ...fs, linkSync(source, destination) {
      if (destination === target) fs.writeFileSync(target, "concurrent code", { flag: "wx" });
      return fs.linkSync(source, destination);
    } };
    expect(() => writeScenarioFiles(root, [{ name: "index.vue", content: "generated" }], { fs: io })).toThrow("已保留现有文件");
    expect(fs.readFileSync(target, "utf8")).toBe("concurrent code");
    expect(fs.readdirSync(root)).toEqual(["index.vue"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

it("retains edits made after collision checks even during explicit overwrite", () => {
  const root = makeProject();
  const target = path.join(root, "data.ts");
  fs.writeFileSync(target, "original");
  try {
    const io = { ...fs, renameSync(source, destination) {
      if (source === target) fs.writeFileSync(target, "later edit");
      return fs.renameSync(source, destination);
    } };
    expect(() => writeScenarioFiles(root, [{ name: "data.ts", content: "generated" }], { fs: io, force: true })).toThrow("备份内容与生成前校验不一致");
    expect(fs.readFileSync(target, "utf8")).toBe("later edit");
    expect(fs.readdirSync(root)).toEqual(["data.ts"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
