import { afterEach, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import detector from "../lib/project/profile-detection.cjs";

const { inspectProfileEvidence } = detector;
const robot = "@robot-admin/naive-ui-components";
const wl = "@jhlc/common-core";
const tempRoots = [];

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kit-profile-detection-"));
  tempRoots.push(root);
  return root;
}

function put(root, name, content) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function metadata(...packages) {
  return { dependencies: { vue: "3.5.0", ...Object.fromEntries(packages.map((name) => [name, "1.0.0"])) } };
}

const wlPage = '<template><BaseTable render-type="agGrid" /><jh-pagination /></template>\n';
const robotPage = `<script setup lang="ts">import { C_Table as AdminTable } from '${robot}'</script>\n<template><AdminTable /></template>\n`;

function robotRegistration(root) {
  put(root, "vite.config.ts", `import Components from 'unplugin-vue-components/vite';\nimport { RobotNaiveUiResolver as resolver } from '${robot}/resolver';\nexport default Components({ resolvers: [resolver()] });\n`);
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

test("new project has no selected vendor; dependencies are possible hints until code is inspected", () => {
  const root = project();
  fs.mkdirSync(path.join(root, "src/views/empty-folder"), { recursive: true });
  expect(inspectProfileEvidence(root, metadata())).toMatchObject({ suggestion: null, confidence: "unknown", projectStage: "new" });
  expect(inspectProfileEvidence(root, metadata(robot))).toMatchObject({ suggestion: "robot-admin", confidence: "possible", projectStage: "new" });
  expect(inspectProfileEvidence(root, { optionalDependencies: { [wl]: "1.0.0" } })).toMatchObject({ suggestion: "wl-jh", confidence: "possible" });
});

test("verifies a wired resolver and a package-imported table, skipping AST inspection when metadata only", () => {
  const root = project();
  robotRegistration(root);
  put(root, "src/views/users/index.vue", robotPage);
  expect(inspectProfileEvidence(root, metadata(robot))).toMatchObject({ suggestion: "robot-admin", confidence: "verified", projectStage: "existing",
    candidateDetails: [{ id: "robot-admin", registration: { source: "vite.config.ts" }, pageCount: 1 }],
  });
  expect(inspectProfileEvidence(root, metadata(robot), { metadataOnly: true })).toMatchObject({ suggestion: "robot-admin", confidence: "possible", candidateDetails: [] });
});

test("comments, local imports, assets outside active source and a type-only resolver are not positive evidence", () => {
  const root = project();
  put(root, "vite.config.ts", `import type { RobotNaiveUiResolver } from '${robot}/resolver';\n// Components({ resolvers: [RobotNaiveUiResolver()] });\nexport default {}\n`);
  put(root, "README.md", robotPage + wlPage);
  put(root, "src/views/users/index.vue", '<script setup>import C_Table from "./local.vue";</script>\n<template><C_Table /><!-- <BaseTable render-type="agGrid"/> --></template>');
  expect(inspectProfileEvidence(root, metadata(robot, wl))).toMatchObject({ suggestion: null, confidence: "ambiguous", projectStage: "existing" });
});

test("a typed dynamic import of a local resolver does not prove RobotAdmin use", () => {
  const root = project();
  put(root, "vite.config.ts", `import Components from 'unplugin-vue-components/vite';
const { RobotNaiveUiResolver } = (await import('./local-resolver')) as typeof import('${robot}/resolver');
export default Components({ resolvers: [RobotNaiveUiResolver()] });
`);
  expect(inspectProfileEvidence(root, metadata(robot))).toMatchObject({ suggestion: "robot-admin", confidence: "possible" });
});

test("actual use of both stacks is visible even when one dominates the page sample", () => {
  const root = project();
  robotRegistration(root);
  put(root, "src/views/robot/users.vue", robotPage);
  put(root, "src/views/wl/first.vue", wlPage);
  expect(inspectProfileEvidence(root, metadata(robot, wl))).toMatchObject({ suggestion: null, confidence: "ambiguous", projectStage: "existing" });
  put(root, "src/views/wl/second.vue", wlPage);
  put(root, "src/views/wl/third.vue", wlPage);
  expect(inspectProfileEvidence(root, metadata(robot, wl))).toMatchObject({ suggestion: null, confidence: "ambiguous", projectStage: "existing",
    candidateDetails: [{ id: "robot-admin", pageCount: 1 }, { id: "wl-jh", pageCount: 3 }],
  });
});

test("nested projects, symbolically linked source and mobile project markers are excluded", () => {
  const root = project();
  const outside = project();
  put(outside, "app.vue", wlPage);
  put(root, "src/views/another/package.json", JSON.stringify(metadata(wl)));
  put(root, "src/views/another/index.vue", wlPage);
  fs.symlinkSync(path.join(outside, "app.vue"), path.join(root, "src/views/alias.vue"));
  expect(inspectProfileEvidence(root, metadata(wl))).toMatchObject({ suggestion: "wl-jh", confidence: "possible", projectStage: "new" });
  put(root, "pages.json", "{}");
  put(root, "manifest.json", "{}");
  expect(inspectProfileEvidence(root, metadata(wl))).toMatchObject({ suggestion: null, confidence: "unsupported", evidence: [{ source: "pages.json + manifest.json" }] });
  expect(inspectProfileEvidence(outside, { dependencies: { react: "18.0.0", [robot]: "1.0.0" } })).toMatchObject({ suggestion: null, confidence: "unsupported" });
});
