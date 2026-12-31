"use strict";

const { buildPageBlueprint, readPageBlueprint, summarizeBlueprint, validatePageBlueprint, writePageBlueprint } = require("./page-blueprint");
const { searchBlueprints, diffBlueprintFiles } = require("./blueprint-registry");
const { auditPageBlueprint } = require("./blueprint-audit");

module.exports = function run({ command, positional, args, readOption, pageRoot, TARGET_DIR, dryRun }) {
  function templateAction() {
    return positional.slice(1).find((value) => ["extract", "mirror", "validate", "search", "diff", "audit"].includes(value)) || "extract";
  }

  function runTemplateMirror() {
    const { buildPageMirror, writePageMirror } = require("./page-mirror");
    const spec = buildPageMirror(TARGET_DIR, readOption("path"), { bundle: args.includes("--bundle"), domain: readOption("domain") });
    const written = args.includes("--confirm") && !dryRun
      ? writePageMirror(TARGET_DIR, spec, readOption("output")) : null;
    if (args.includes("--json")) {
      console.log(JSON.stringify({ state: written ? "written" : "preview", outputPath: written, mirror: spec }, null, 2));
    } else {
      console.log(`  ✔ 已从真实实现提取页面镜像：${spec.page}，${spec.mirror.sources.length} 份源码证据`);
      console.log(written ? `  已写入：${written}` : "  预览不写入；--confirm 写入镜像，--bundle 同时携带本地依赖源码");
    }
  }

  function reportBlueprint(blueprint, extra = {}) {
    const payload = { ...extra, summary: summarizeBlueprint(blueprint), blueprint };
    if (args.includes("--json")) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    const { summary } = payload;
    console.log("  ✔ 页面蓝图预览（不含业务代码）");
    console.log(`  blueprintId: ${summary.blueprintId}`);
    console.log(`  domain/scene: ${summary.domain}/${summary.scene}`);
    console.log(`  mode: ${summary.mode}`);
    console.log(`  slots: query=${summary.querySlots}, columns=${summary.columnSlots}, toolbar=${summary.toolbarSlots}, operations=${summary.operationSlots}`);
    console.log(`  dependencies: api=${summary.apiOperations}, dict=${summary.dictionarySlots}`);
    console.log(`  quality: ${summary.qualityScore}`);
  }

  function runTemplate() {
    try {
      const action = templateAction();
      const inputPath = readOption("path") || pageRoot();
      const actions = {
        mirror: runTemplateMirror,
        validate: runTemplateValidate,
        search: runTemplateSearch,
        diff: runTemplateDiff,
        audit: runTemplateAudit,
      };
      if (Object.hasOwn(actions, action)) return actions[action](inputPath);
      const jsonOutput = args.includes("--json");
      const blueprint = buildPageBlueprint(TARGET_DIR, inputPath, {
        domain: readOption("domain"),
        scene: readOption("scene"),
      });
      if (args.includes("--confirm") && !dryRun) {
        const written = writePageBlueprint(TARGET_DIR, blueprint, readOption("output"));
        reportBlueprint(blueprint, { ok: true, state: "written", outputPath: written });
        if (!jsonOutput) console.log(`  ✔ 已写入：${written}`);
        return;
      }
      reportBlueprint(blueprint, { ok: true, state: "preview" });
      if (!jsonOutput) console.log("  ℹ 传 --confirm 才写入蓝图；传 --json 获取完整机器可读结果");
    } catch (error) {
      console.error(`  ✖ 页面蓝图失败：${error.message}`);
      process.exitCode = 1;
    }
  }

  function runTemplateValidate(inputPath) {
    const blueprint = readPageBlueprint(TARGET_DIR, inputPath);
    if (blueprint.role === "mirror") return reportMirrorValidation(blueprint);
    const errors = validatePageBlueprint(blueprint);
    reportBlueprint(blueprint, { ok: errors.length === 0, errors });
    if (errors.length) process.exitCode = 1;
  }

  function reportMirrorValidation(mirror) {
    const { inspectPageMirror } = require("./page-mirror");
    const errors = inspectPageMirror(TARGET_DIR, mirror);
    if (args.includes("--json")) console.log(JSON.stringify({ ok: !errors.length, state: errors.length ? "stale" : "valid", errors }, null, 2));
    else console.log(errors.length ? `  镜像需要重新提取：${errors.join("；")}` : "  ✔ 镜像源码证据与真实实现一致");
    if (errors.length) process.exitCode = 1;
  }

  function runTemplateSearch() {
    const result = searchBlueprints(TARGET_DIR, {
      scanPath: readOption("path") || undefined,
      domain: readOption("domain"), scene: readOption("scene"), mode: readOption("mode"),
      component: readOption("component"), minQuality: readOption("min-quality"),
      query: readOption("query"), limit: readOption("limit", "20"),
      includeBlueprint: args.includes("--include-blueprint"),
    });
    if (args.includes("--json")) return console.log(JSON.stringify(result, null, 2));
    console.log(`  ✔ Blueprint 检索完成：命中 ${result.total} 个，返回 ${result.returned} 个${result.truncated ? "（结果已截断）" : ""}`);
    for (const item of result.items) console.log(`  - ${item.path}: ${item.blueprintId}, quality=${item.summary.qualityScore}`);
  }

  function runTemplateDiff() {
    const result = diffBlueprintFiles(TARGET_DIR, readOption("left"), readOption("right"));
    if (args.includes("--json")) console.log(JSON.stringify(result, null, 2));
    else console.log(result.equal ? "  ✔ 两份 Blueprint 结构一致" : `  ⚠ Blueprint 差异：${result.changedCount} 处`);
    if (!result.equal && args.includes("--strict")) process.exitCode = 1;
  }

  function runTemplateAudit(inputPath) {
    const blueprint = readPageBlueprint(TARGET_DIR, inputPath);
    const result = auditPageBlueprint(blueprint);
    if (args.includes("--json")) console.log(JSON.stringify({ ok: result.ok, state: result.ok ? "audited" : "invalid", audit: result }, null, 2));
    else console.log(result.ok ? `  ✔ Blueprint 脱敏与质量门禁通过：${result.score} 分` : `  ✖ Blueprint 门禁失败：${result.errors.join("；")}`);
    if (!result.ok) process.exitCode = 1;
  }

  function runSnapshot() {
    try {
      const snapshot = require("./project-snapshot").buildProjectSnapshot(TARGET_DIR, {
        scanPath: readOption("path") || pageRoot(),
        limit: readOption("limit", "200"),
      });
      if (args.includes("--json")) {
        console.log(JSON.stringify(snapshot, null, 2));
        return;
      }
      console.log(`  ✔ 项目快照完成：${snapshot.pageCount} 个页面，成功 ${snapshot.returnedCount - snapshot.failedCount}，失败 ${snapshot.failedCount}${snapshot.truncated ? "（结果已截断）" : ""}`);
      for (const page of snapshot.pages) {
        if (!page.ok) {
          console.log(`  - ${page.path}: 失败（${page.error}）`);
          continue;
        }
        const { summary } = page;
        console.log(`  - ${page.path}: ${summary.mode}, slots=${summary.querySlots}/${summary.columnSlots}/${summary.toolbarSlots}/${summary.operationSlots}, api=${summary.apiOperations}, dict=${summary.dictionarySlots}`);
      }
    } catch (error) {
      console.error(`  ✖ 项目快照失败：${error.message}`);
      process.exitCode = 1;
    }
  }

  return command === "snapshot" ? runSnapshot() : runTemplate();
};
