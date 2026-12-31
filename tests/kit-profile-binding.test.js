import { afterEach, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";

const packageRoot = path.resolve(import.meta.dirname, "..");
const cli = path.join(packageRoot, "bin/wl-skills.js");
const require = createRequire(import.meta.url);
const { kitProfileIds, resolveKitProfile } = require("../lib/project/kit-profile.cjs");
const { resolveProfileForValidation } = require("../lib/project/profile-baseline.cjs");
const { TOOLS } = require("../mcp/registry.js");
const roots = [];

afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

function write(root, relative, content) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function writeProfile(root, profile, other = {}) {
  write(root, "package.json", JSON.stringify({ name: "profile-test", ...other, wlSkills: { kit: { profile } } }));
}

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kit-profile-binding-")));
  roots.push(root);
  return root;
}

function run(root, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8", timeout: 25000 });
}

function git(root, ...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 10000 });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

function filesRecursively(root) {
  return fs.readdirSync(root, { recursive: true }).map(String);
}

test("one process resolves independent profile assets, rejects missing IDs, and loads no sibling profile resources", () => {
  const root = fixture();
  const robot = path.join(root, "robot");
  const wl = path.join(root, "wl");
  const unknown = path.join(root, "unknown");
  writeProfile(robot, "robot-admin");
  writeProfile(wl, "wl-jh");
  writeProfile(unknown, "spelling-mistake");
  const selectedRobot = resolveKitProfile(robot);
  const selectedWl = resolveKitProfile(wl);
  expect(resolveKitProfile(robot)).toEqual(selectedRobot);
  expect(selectedRobot.manifest.tools).not.toContain("wls_menu_upsert");
  expect(selectedWl.manifest.tools).toContain("wls_menu_upsert");
  expect(Object.values(selectedRobot.manifest.skills).every(resource => resource.startsWith("profiles/robot-admin/"))).toBe(true);
  expect(resolveKitProfile(unknown)).toMatchObject({ id: "spelling-mistake", valid: false });
  expect(selectedRobot.fingerprint).not.toBe(selectedWl.fingerprint);
});

test("published preset manifests reference existing assets and real tools", () => {
  const root = fixture();
  const toolIds = TOOLS.map(tool => tool.name);
  for (const id of kitProfileIds()) {
    writeProfile(root, id);
    const { manifest } = resolveKitProfile(root);
    for (const resource of [...Object.values(manifest.skills), ...manifest.standards, ...(manifest.documents || []), ...(manifest.validator ? [manifest.validator] : [])]) {
      expect(path.resolve(packageRoot, resource).startsWith(`${packageRoot}${path.sep}`)).toBe(true);
      expect(fs.existsSync(path.join(packageRoot, resource)), resource).toBe(true);
    }
    expect(manifest.tools.every(tool => toolIds.includes(tool))).toBe(true);
    if (id === "wl-jh") expect([...manifest.tools].sort()).toEqual([...toolIds].sort());
  }
});

test("preview and expanded installation use one Robot binding and retain project-owned files on a switch", () => {
  const root = fixture();
  write(root, "package.json", JSON.stringify({ dependencies: { vue: "3", "@robot-admin/naive-ui-components": "1" } }));
  write(root, "AGENTS.md", "# Team rules\n");
  write(root, ".husky/pre-commit", "owned by project\n");
  const before = filesRecursively(root).sort();
  const preview = run(root, "profile", "--kit-profile", "robot-admin", "--json");
  expect(preview.status, preview.stderr).toBe(0);
  expect(JSON.parse(preview.stdout)).toMatchObject({ active: { id: "common", suggestion: "robot-admin" }, selected: { id: "robot-admin" } });
  expect(filesRecursively(root).sort()).toEqual(before);
  const installed = run(root, "init", "--kit-profile", "robot-admin", "--integration", "expanded", "--mcp");
  expect(installed.status, installed.stderr || installed.stdout).toBe(0);
  expect(JSON.parse(fs.readFileSync(path.join(root, "package.json")))).toMatchObject({ wlSkills: { kit: { profile: "robot-admin" } } });
  expect(fs.readFileSync(path.join(root, ".husky/pre-commit"), "utf8")).toBe("owned by project\n");
  for (const entry of ["AGENTS.md", ".agents/skills/wl-skills-kit/SKILL.md"]) {
    const contents = fs.readFileSync(path.join(root, entry), "utf8");
    expect(contents).toContain("Bun");
    expect(contents).not.toContain("npx --offline");
  }
  expect(fs.existsSync(path.join(root, ".wl-skills/standards/12-base-table.md"))).toBe(false);
  expect(fs.existsSync(path.join(root, ".wl-skills/config/kit-sync.local.json"))).toBe(false);
  const robotCopy = ".wl-skills/profiles/robot-admin/standards/frontend.md";
  const robotExample = ".wl-skills/profiles/robot-admin/templates/list.scenario.example.json";
  expect(fs.existsSync(path.join(root, robotCopy))).toBe(true);
  expect(JSON.parse(fs.readFileSync(path.join(root, robotExample), "utf8"))).toMatchObject({ generator: { profile: "robot-admin", revision: 4 } });
  const switchResult = run(root, "update", "--kit-profile", "wl-jh");
  expect(switchResult.status, switchResult.stderr || switchResult.stdout).toBe(0);
  expect(switchResult.stdout).not.toContain("@robot-admin/git-standards");
  expect(switchResult.stdout).toContain("wl-skills config show");
  expect(fs.existsSync(path.join(root, robotCopy))).toBe(false);
  expect(fs.existsSync(path.join(root, robotExample))).toBe(false);
  expect(fs.readFileSync(path.join(root, "AGENTS.md"), "utf8")).toContain("# Team rules");
  expect(fs.readFileSync(path.join(root, "AGENTS.md"), "utf8")).toContain("npx --offline");
});

test("WL to Robot retires only owned hook and ESLint bytes, with the same cleanup plan in preview", () => {
  const root = fixture();
  const ownHook = "#!/usr/bin/env sh\n\nrun-project-check  # keep trailing whitespace  \n\n";
  const userSuffix = "\nrun-another-project-check\n";
  const manifestPath = ".wl-skills/state/kit/manifest.json";
  git(root, "init", "-q");
  writeProfile(root, "wl-jh");
  write(root, ".husky/pre-commit", ownHook);
  fs.chmodSync(path.join(root, ".husky/pre-commit"), 0o740);
  const installed = run(root, "init", "--integration", "expanded", "--no-mcp");
  expect(installed.status, installed.stderr || installed.stdout).toBe(0);
  expect(fs.readFileSync(path.join(root, ".husky/pre-commit"), "utf8")).toContain("wl-skills-hook-v2");
  expect(fs.statSync(path.join(root, ".husky/pre-commit")).mode & 0o777).toBe(0o740);
  expect(JSON.parse(fs.readFileSync(path.join(root, manifestPath))).managedInfrastructure).toMatchObject({
    ".husky/pre-commit": { whole: false }, ".husky/pre-push": { whole: true }, "eslint.config.cjs": { hash: expect.any(String) },
  });
  fs.appendFileSync(path.join(root, ".husky/pre-commit"), userSuffix);
  write(root, "eslint.config.ts", "export default []\n");

  const args = ["update", "--kit-profile", "robot-admin"];
  const preview = run(root, ...args, "--dry-run");
  expect(preview.status, preview.stderr || preview.stdout).toBe(0);
  for (const asset of [".husky/pre-commit", ".husky/pre-push", "eslint.config.cjs"]) {
    expect(preview.stdout).toContain(`计划清理 Kit 配置 ${asset}`);
    expect(fs.existsSync(path.join(root, asset))).toBe(true);
  }
  const switched = run(root, ...args);
  expect(switched.status, switched.stderr || switched.stdout).toBe(0);
  expect(fs.readFileSync(path.join(root, ".husky/pre-commit"), "utf8")).toBe(ownHook + userSuffix);
  expect(fs.statSync(path.join(root, ".husky/pre-commit")).mode & 0o777).toBe(0o740);
  expect(fs.existsSync(path.join(root, ".husky/pre-push"))).toBe(false);
  expect(fs.existsSync(path.join(root, "eslint.config.cjs"))).toBe(false);
  expect(fs.readFileSync(path.join(root, "eslint.config.ts"), "utf8")).toBe("export default []\n");
  expect(JSON.parse(fs.readFileSync(path.join(root, manifestPath))).managedInfrastructure).toEqual({});
  expect(run(root, "update").stdout).toContain("无需重复操作");

  const switchedBack = run(root, "update", "--kit-profile", "wl-jh");
  expect(switchedBack.status, switchedBack.stderr || switchedBack.stdout).toBe(0);
  expect(fs.existsSync(path.join(root, "eslint.config.cjs"))).toBe(false);
  expect(fs.readFileSync(path.join(root, ".husky/pre-commit"), "utf8")).toContain(ownHook + userSuffix);
});

test("old WL ownership is recognized when exact, while edited and unknown infrastructure remains", () => {
  const root = fixture();
  git(root, "init", "-q");
  writeProfile(root, "wl-jh");
  write(root, ".husky/project-owned", "do not move me\n");
  const installed = run(root, "init", "--integration", "expanded", "--no-mcp");
  expect(installed.status, installed.stderr || installed.stdout).toBe(0);
  const manifestPath = ".wl-skills/state/kit/manifest.json";
  const manifest = JSON.parse(fs.readFileSync(path.join(root, manifestPath)));
  delete manifest.managedInfrastructure;
  write(root, manifestPath, JSON.stringify(manifest));
  const changedHook = fs.readFileSync(path.join(root, ".husky/pre-commit"), "utf8").replace("validate --pre-commit", "validate --legacy-override");
  write(root, ".husky/pre-commit", changedHook);
  const switched = run(root, "update", "--kit-profile", "robot-admin");
  expect(switched.status, switched.stderr || switched.stdout).toBe(0);
  expect(switched.stderr).toContain("保留 .husky/pre-commit");
  expect(fs.readFileSync(path.join(root, ".husky/pre-commit"), "utf8")).toBe(changedHook);
  expect(fs.readFileSync(path.join(root, ".husky/project-owned"), "utf8")).toBe("do not move me\n");
  expect(fs.existsSync(path.join(root, ".husky/pre-push"))).toBe(false);
  expect(fs.existsSync(path.join(root, "eslint.config.cjs"))).toBe(false);
});

test("Robot installation ignores unrelated project linter and hook symlinks in both preview and execution", () => {
  const root = fixture();
  const outside = fixture();
  writeProfile(root, "robot-admin");
  write(outside, "eslint.config.cjs", "external linter\n");
  write(outside, ".husky/pre-commit", "external hook\n");
  fs.symlinkSync(path.join(outside, "eslint.config.cjs"), path.join(root, "eslint.config.cjs"));
  fs.symlinkSync(path.join(outside, ".husky"), path.join(root, ".husky"), "dir");
  const before = filesRecursively(root).sort();
  const args = ["init", "--integration", "expanded", "--no-mcp"];
  const preview = run(root, ...args, "--dry-run");
  expect(preview.status, preview.stderr || preview.stdout).toBe(0);
  expect(filesRecursively(root).sort()).toEqual(before);
  const installed = run(root, ...args);
  expect(installed.status, installed.stderr || installed.stdout).toBe(0);
  expect(fs.readFileSync(path.join(outside, "eslint.config.cjs"), "utf8")).toBe("external linter\n");
  expect(fs.readFileSync(path.join(outside, ".husky/pre-commit"), "utf8")).toBe("external hook\n");
  fs.rmSync(path.join(outside, ".husky/pre-commit"));
  fs.mkdirSync(path.join(outside, ".husky/pre-commit"));
  write(root, ".wl-skills/config/kit-sync.local.json", "unrelated invalid WL credential JSON\n");
  const check = run(root, "check");
  expect(check.status, check.stderr || check.stdout).toBe(0);
  expect(check.stdout).toContain("Kit 预设 — robot-admin");
  expect(check.stdout).toContain("环境预检通过");
  expect(check.stdout).not.toMatch(/\.husky|MCP env\.local\.json/);
});

test("clean keeps locally edited generated files and preserves separation between team hook commands", () => {
  const root = fixture();
  git(root, "init", "-q");
  writeProfile(root, "wl-jh");
  write(root, ".husky/pre-commit", "project-check");
  const installed = run(root, "init", "--integration", "expanded", "--no-mcp");
  expect(installed.status, installed.stderr || installed.stdout).toBe(0);
  fs.appendFileSync(path.join(root, ".husky/pre-commit"), "second-project-check\n");
  fs.appendFileSync(path.join(root, "eslint.config.cjs"), "// team customization\n");
  const preview = run(root, "clean", "--dry-run");
  expect(preview.status, preview.stderr || preview.stdout).toBe(0);
  expect(preview.stdout).toContain("计划清理 Kit 配置 .husky/pre-commit");
  expect(preview.stderr).toContain("保留 eslint.config.cjs");
  expect(fs.readFileSync(path.join(root, ".husky/pre-commit"), "utf8")).toContain("wl-skills-hook-v2");
  const cleaned = run(root, "clean");
  expect(cleaned.status, cleaned.stderr || cleaned.stdout).toBe(0);
  expect(fs.readFileSync(path.join(root, ".husky/pre-commit"), "utf8")).toBe("project-check\nsecond-project-check\n");
  expect(fs.existsSync(path.join(root, ".husky/pre-push"))).toBe(false);
  expect(fs.readFileSync(path.join(root, "eslint.config.cjs"), "utf8")).toContain("// team customization\n");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, ".wl-skills/state/kit/manifest.json")));
  expect(Object.keys(manifest.managedInfrastructure)).toEqual(["eslint.config.cjs"]);
});

test("a downgrade in a nested project is run under its approved Git baseline", () => {
  const root = fixture();
  const app = path.join(root, "apps/console");
  git(root, "init", "-q");
  writeProfile(app, "robot-admin");
  git(root, "add", "--", "apps/console/package.json");
  git(root, "-c", "user.name=Kit Fixture", "-c", "user.email=kit@example.test", "commit", "-qm", "approve robot profile");
  const base = git(root, "rev-parse", "HEAD");
  writeProfile(app, "common");
  expect(resolveProfileForValidation(app, { base })).toMatchObject({
    id: "robot-admin", source: "approved-baseline", approvedCommit: base,
    baselineConflict: { active: "common", approved: "robot-admin", commit: base },
  });
  expect(() => resolveProfileForValidation(app, { base: "--bogus-reference" })).toThrow(/基线提交不可读取/);
});

test("platform-only CLI commands cannot bypass the active preset", () => {
  const root = fixture();
  writeProfile(root, "robot-admin");
  const result = run(root, "standard-env", "scan");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("robot-admin 尚未提供 standard-env");
  expect(run(root, "env").stderr).toContain("robot-admin 尚未提供 env");
  expect(filesRecursively(root)).toEqual(["package.json"]);
});


test("generic audit names the check it runs while leaving vendor engines unloaded", () => {
  const root = fixture();
  writeProfile(root, "common", { dependencies: { "@agile-team/wl-skills-kit": "2.34.0", vue: "^3" } });
  write(root, "src/views/target/index.vue", "<template><main>通用页面</main></template>\n");
  const result = run(root, "route", "前端代码审查", "--target", "src/views/target/index.vue", "--json");
  expect(result.status, result.stderr).toBe(0);
  const { notice } = JSON.parse(result.stdout);
  expect(notice.requiredChecks).toContain("validate");
  expect(notice.rules.some(rule => rule.source.endsWith("profiles/common/standards/vue-source.md"))).toBe(true);
  const child = spawnSync(process.execPath, ["-e", "require('./mcp/registry.js'); console.log(JSON.stringify(Object.keys(require.cache)));"], {
    cwd: packageRoot, encoding: "utf8", timeout: 10000,
  });
  expect(child.status, child.stderr).toBe(0);
  const loaded = JSON.parse(child.stdout);
  expect(loaded.some(file => /[\/]tools[\/](?:menuSync|dictSync|permissionSync|templateTools|flow-template-service)\.js$/.test(file))).toBe(false);
});


test("preset implementation paths stay inside their owning preset", () => {
  const root = fixture();
  const ids = kitProfileIds();
  const profiles = path.join(packageRoot, "profiles");
  for (const id of ids) {
    writeProfile(root, id);
    const { manifest } = resolveKitProfile(root);
    const own = path.join(profiles, id);
    for (const generator of manifest.generators) expect(fs.realpathSync(path.join(own, generator.module)).startsWith(`${own}${path.sep}`)).toBe(true);
    if (manifest.validator) expect(fs.realpathSync(path.join(packageRoot, manifest.validator)).startsWith(`${own}${path.sep}`)).toBe(true);
    const siblings = ids.filter(sibling => sibling !== id && sibling !== "common");
    for (const relative of filesRecursively(own).filter(file => /\.(?:c?js|mjs)$/.test(file))) {
      const implementation = path.join(own, relative);
      const imported = fs.readFileSync(implementation, "utf8").matchAll(/(?:require\(\s*|from\s+)["'](\.[^"']+)["']/g);
      for (const [, specifier] of imported) {
        const target = path.resolve(path.dirname(implementation), specifier);
        const crossed = siblings.some(sibling => target === path.join(profiles, sibling) || target.startsWith(`${path.join(profiles, sibling)}${path.sep}`));
        expect(crossed, `${id}/${relative} imports ${specifier}`).toBe(false);
      }
    }
  }
});


test("fresh projects receive two choices and repeated unattended init stays unbound", () => {
  const root = fixture();
  write(root, "package.json", JSON.stringify({ name: "new-console", dependencies: { vue: "^3.5.0" } }));
  const before = fs.readFileSync(path.join(root, "package.json"), "utf8");
  const preview = run(root, "profile", "--json");
  expect(preview.status, preview.stderr).toBe(0);
  expect(JSON.parse(preview.stdout)).toMatchObject({
    available: ["wl-jh", "robot-admin"], effectiveMode: null, scope: { reason: "package-not-adopted-in-target-project" },
    guidance: { message: expect.stringContaining("尚未接入 Kit，当前仅提供只读诊断") },
    active: { id: "common", bindingStatus: "unbound", recommendation: { projectStage: "new", confidence: "unknown" } },
  });
  expect(run(root, "init", "--dry-run").status).toBe(0);
  expect(fs.readFileSync(path.join(root, "package.json"), "utf8")).toBe(before);
  expect(fs.existsSync(path.join(root, "AGENTS.md"))).toBe(false);
  const unattended = run(root, "init");
  expect(unattended.status, unattended.stderr).toBe(0);
  expect(unattended.stdout).toContain("等待用户确认项目预设");
  expect(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).wlSkills.kit).toBeUndefined();
  expect(resolveKitProfile(root)).toMatchObject({ id: "common", bindingStatus: "unbound" });
  const manifest = path.join(root, ".wl-skills/state/kit/manifest.json");
  const written = fs.readFileSync(manifest, "utf8");
  expect(run(root, "update").stdout).toContain("无需重复操作");
  expect(fs.readFileSync(manifest, "utf8")).toBe(written);
});

test("registered third preset appears in setup choices and preview before explicit binding", () => {
  const kit = fixture();
  for (const entry of ["package.json", "assets", "bin", "lib", "files", "mcp", "profiles"]) {
    fs.cpSync(path.join(packageRoot, entry), path.join(kit, entry), { recursive: true });
  }
  fs.symlinkSync(path.join(packageRoot, "node_modules"), path.join(kit, "node_modules"), "dir");
  const registry = JSON.parse(fs.readFileSync(path.join(kit, "profiles/registry.json"), "utf8"));
  const profileId = "third-fixture";
  const title = "第三套 PC 业务系统";
  const coverageNotice = "提供测试用业务规范。";
  write(kit, "profiles/registry.json", JSON.stringify({ ...registry, [profileId]: title }));
  write(kit, `profiles/${profileId}/profile.json`, JSON.stringify({ id: profileId, coverageNotice, skills: {}, standards: [], tools: [] }));
  const root = fixture();
  write(root, "package.json", '{"name":"new-console","dependencies":{"vue":"^3"}}');
  const before = fs.readFileSync(path.join(root, "package.json"), "utf8");
  const call = (...args) => spawnSync(process.execPath, [path.join(kit, "bin/wl-skills.js"), ...args], { cwd: root, encoding: "utf8", timeout: 10000 });
  const discovery = call("profile", "--json");
  expect(discovery.status, discovery.stderr).toBe(0);
  expect(JSON.parse(discovery.stdout)).toMatchObject({
    available: ["wl-jh", "robot-admin", profileId],
    effectiveMode: null,
    guidance: { choices: expect.arrayContaining([{ id: profileId, title, coverageNotice }]),
      actions: expect.arrayContaining([expect.objectContaining({ profileId, readOnly: true })]) },
  });
  const planned = call("profile", "--kit-profile", profileId, "--json");
  expect(planned.status, planned.stderr).toBe(0);
  expect(JSON.parse(planned.stdout)).toMatchObject({ coverageNotice, selected: { id: profileId, bindingStatus: "planned" } });
  expect(fs.readFileSync(path.join(root, "package.json"), "utf8")).toBe(before);
  const bound = call("init", "--kit-profile", profileId, "--no-mcp");
  expect(bound.status, bound.stderr).toBe(0);
  expect(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))).toMatchObject({ wlSkills: { kit: { profile: profileId } } });
  expect(JSON.parse(call("profile", "--json").stdout)).toMatchObject({ effectiveMode: profileId });
});

test("a project using both stacks shows both evidence sets and waits for explicit choice", () => {
  const root = fixture();
  write(root, "package.json", JSON.stringify({ dependencies: { vue: "^3", "@jhlc/common-core": "3", "@robot-admin/naive-ui-components": "1" } }));
  for (let index = 0; index < 3; index++) {
    write(root, `src/views/jh-${index}/index.vue`, '<template><BaseTable render-type="agGrid" /><jh-pagination /></template>');
  }
  for (let index = 0; index < 4; index++) {
    write(root, `src/views/robot-${index}/index.vue`, '<script setup>import { C_Table } from "@robot-admin/naive-ui-components"</script><template><C_Table /></template>');
  }
  const preview = JSON.parse(run(root, "profile", "--json").stdout);
  expect(preview).toMatchObject({ active: { id: "common", bindingStatus: "unbound", suggestion: null, recommendation: {
    confidence: "ambiguous", projectStage: "existing", candidates: expect.arrayContaining(["wl-jh", "robot-admin"]),
  } } });
  expect(preview.active.recommendation.evidence.some(({ detail }) => detail.includes("3 个 BaseTable"))).toBe(true);
  expect(preview.active.recommendation.evidence.some(({ detail }) => detail.includes("4 个 RobotAdmin 表格页面"))).toBe(true);
  expect(run(root, "init").status).toBe(0);
  expect(resolveKitProfile(root)).toMatchObject({ id: "common", bindingStatus: "unbound" });
  const confirmed = run(root, "update", "--kit-profile", "wl-jh");
  expect(confirmed.status, confirmed.stderr).toBe(0);
  expect(confirmed.stdout).toContain("已绑定 Kit 预设 wl-jh");
  expect(resolveKitProfile(root)).toMatchObject({ id: "wl-jh", bindingStatus: "bound" });
});

test("verified robot binding stays pending until explicit consent and displays trial coverage", () => {
  const root = fixture();
  write(root, "package.json", JSON.stringify({ dependencies: { vue: "^3", "@robot-admin/naive-ui-components": "1" } }));
  write(root, "src/views/users/index.vue", '<script setup>import { C_Table } from "@robot-admin/naive-ui-components"</script><template><C_Table /></template>');
  expect(resolveKitProfile(root)).toMatchObject({ id: "common", bindingStatus: "unbound", suggestion: "robot-admin" });
  const preview = JSON.parse(run(root, "profile", "--kit-profile", "robot-admin", "--json").stdout);
  expect(preview).toMatchObject({ coverageNotice: expect.stringContaining("试用"), selected: { id: "robot-admin", bindingStatus: "planned" } });
  expect(run(root, "init", "--kit-profile", "robot-admin", "--dry-run").status).toBe(0);
  expect(resolveKitProfile(root).id).toBe("common");
  const applied = run(root, "init", "--kit-profile", "robot-admin");
  expect(applied.status, applied.stderr).toBe(0);
  expect(applied.stdout).toContain(resolveKitProfile(root).manifest.coverageNotice);
  expect(resolveKitProfile(root)).toMatchObject({ id: "robot-admin", bindingStatus: "bound" });
});

test("legacy installs retain WL checks through updates without fabricating a confirmed binding", () => {
  const root = fixture();
  write(root, "package.json", '{"dependencies":{"vue":"3"}}');
  write(root, ".wl-skills-manifest.json", '{"version":"2.31.1","files":{}}');
  expect(resolveKitProfile(root)).toMatchObject({ id: "wl-jh", bindingStatus: "legacy" });
  for (let attempt = 0; attempt < 2; attempt++) {
    const update = run(root, "update");
    expect(update.status, update.stderr).toBe(0);
    expect(resolveKitProfile(root)).toMatchObject({ id: "wl-jh", bindingStatus: "legacy" });
    expect(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).wlSkills.kit).toBeUndefined();
  }
  const unrelated = fixture();
  write(unrelated, ".wl-skills-manifest.json", '{"version":"2.31.1"}');
  expect(resolveKitProfile(unrelated)).toMatchObject({ id: "common", bindingStatus: "unbound" });
});

test("a thin current install record preserves proven legacy ownership while corrupt metadata stays diagnostic", () => {
  const root = fixture();
  const legacy = ".wl-skills-manifest.json";
  const current = ".wl-skills/state/kit/manifest.json";
  write(root, "package.json", '{"dependencies":{"vue":"3"}}');
  write(root, legacy, '{"version":"2.31.1","files":{}}');
  write(root, current, '{"version":"2.33.6"}');
  expect(JSON.parse(run(root, "profile", "--json").stdout)).toMatchObject({ effectiveMode: "wl-jh",
    active: { id: "wl-jh", bindingStatus: "legacy", evidence: legacy } });
  write(root, current, '{"version":"2.34.0","kitProfile":{"id":"common"},"files":{}}');
  expect(resolveKitProfile(root)).toMatchObject({ id: "common", bindingStatus: "unbound" });
  for (const broken of ["{broken", "null", '{"version":"2.34.0","files":[]}']) {
    write(root, current, broken);
    const probe = run(root, "profile", "--json");
    expect(probe.status).toBe(1);
    expect(JSON.parse(probe.stdout)).toMatchObject({ effectiveMode: null,
      active: { valid: false, diagnostics: [expect.stringContaining(current)] } });
  }
});

test("approved baseline uses the same thin record fallback as the working project", () => {
  const root = fixture();
  git(root, "init", "-q");
  write(root, "package.json", '{"dependencies":{"vue":"3"}}');
  write(root, ".wl-skills-manifest.json", '{"version":"2.31.1","files":{}}');
  write(root, ".wl-skills/state/kit/manifest.json", '{"version":"2.33.6"}');
  git(root, "add", "--", ".");
  git(root, "-c", "user.name=Kit Fixture", "-c", "user.email=kit@example.test", "commit", "-qm", "capture legacy profile");
  const base = git(root, "rev-parse", "HEAD");
  const bind = options => write(root, "package.json", JSON.stringify({ dependencies: { vue: "3" }, wlSkills: { kit: { profile: "wl-jh", options } } }));
  bind({ page: { root: "src/feature" } });
  expect(() => resolveProfileForValidation(root, { base })).toThrow(/components/);
  bind({ validation: { mockPolicy: "required" } });
  expect(resolveProfileForValidation(root, { base }).approvedCommit).toBe(base);
  write(root, ".wl-skills-validate.json", '{"excludePagePaths":["src/views"]}');
  expect(() => resolveProfileForValidation(root, { base })).toThrow(/excludePagePaths/);
  writeProfile(root, "robot-admin");
  expect(resolveProfileForValidation(root, { base })).toMatchObject({ id: "wl-jh", source: "approved-baseline", approvedCommit: base,
    baselineConflict: { active: "robot-admin", approved: "wl-jh" } });
});

test("mixed dependency hints do not silently remove an installed WL preset", () => {
  const root = fixture();
  write(root, "package.json", '{"dependencies":{"vue":"3","@jhlc/common-core":"3","@robot-admin/naive-ui-components":"1"}}');
  write(root, ".wl-skills-manifest.json", '{"version":"2.31.1","files":{}}');
  const preview = JSON.parse(run(root, "profile", "--json").stdout);
  expect(preview.active).toMatchObject({ id: "wl-jh", bindingStatus: "legacy", recommendation: { confidence: "ambiguous" } });
  expect(run(root, "update").status).toBe(0);
  expect(resolveKitProfile(root)).toMatchObject({ id: "wl-jh", bindingStatus: "legacy" });
  expect(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).wlSkills.kit).toBeUndefined();
  write(root, "package.json", '{"dependencies":{"vue":"3","@robot-admin/naive-ui-components":"1"}}');
  const weak = JSON.parse(run(root, "profile", "--json").stdout);
  expect(weak).toMatchObject({ effectiveMode: "wl-jh", active: { bindingStatus: "legacy", suggestion: "robot-admin",
    recommendation: { confidence: "possible" } }, guidance: { message: expect.stringContaining("尚缺少实际组件使用依据") } });
  expect(weak.guidance.actions.every(action => action.readOnly)).toBe(true);
  write(root, "src/views/users/index.vue", '<script setup>import { C_Table } from "@robot-admin/naive-ui-components"</script><template><C_Table /></template>');
  expect(resolveKitProfile(root)).toMatchObject({ id: "common", bindingStatus: "unbound", suggestion: "robot-admin" });
  const pinned = run(root, "update", "--kit-profile", "robot-admin");
  expect(pinned.status, pinned.stderr).toBe(0);
  expect(resolveKitProfile(root)).toMatchObject({ id: "robot-admin", bindingStatus: "bound" });
});

test("a disabled Kit only reports its scope and exposes no effective or requested preset", () => {
  const root = fixture();
  writeProfile(root, "wl-jh", { devDependencies: { "@agile-team/wl-skills-kit": "2.34.0" } });
  write(root, ".wl-skills-scope.json", '{"schemaVersion":1,"projectType":"pc","packages":{"kit":false}}');
  const before = filesRecursively(root).sort();
  for (const args of [[], ["--kit-profile", "wl-jh"]]) {
    const report = run(root, "profile", "--json", ...args);
    expect(report.status).toBe(1);
    expect(JSON.parse(report.stdout)).toMatchObject({ scope: { reason: "package-explicitly-disabled" }, effectiveMode: null,
      selected: null, available: [], guidance: { message: expect.stringContaining("明确禁用"), actions: [] } });
  }
  expect(filesRecursively(root).sort()).toEqual(before);
});

test("aggregate and mobile roots are excluded before writing an installation", () => {
  for (const metadata of [{ dependencies: { vue: "3" }, workspaces: ["apps/*"] }, { dependencies: { vue: "3", "@dcloudio/uni-app": "3" } }]) {
    const root = fixture();
    write(root, "package.json", JSON.stringify(metadata));
    const result = run(root, "init", "--kit-profile", "wl-jh");
    expect(result.status).toBe(1);
    expect(fs.existsSync(path.join(root, ".wl-skills"))).toBe(false);
  }
});

test("install refuses a host entry redirected into an independent project", () => {
  const root = fixture();
  const child = path.join(root, "nested");
  writeProfile(root, "wl-jh");
  writeProfile(child, "robot-admin");
  const childAgents = path.join(child, ".agents");
  fs.mkdirSync(childAgents);
  fs.symlinkSync(childAgents, path.join(root, ".agents"), process.platform === "win32" ? "junction" : "dir");
  const before = filesRecursively(root).sort();
  const command = ["init", "--kit-profile", "wl-jh", "--hosts", "codex", "--integration", "expanded", "--no-mcp"];
  for (const args of [command, [...command, "--dry-run"]]) {
    const result = run(root, ...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("项目边界");
    expect(filesRecursively(root).sort()).toEqual(before);
  }
});

test("clean and upgrade honor project ownership even with a matching legacy digest", () => {
  const root = fixture();
  const target = "nested/leave.md";
  const content = "RobotAdmin keeps this file\n";
  writeProfile(root, "wl-jh");
  writeProfile(path.join(root, "nested"), "robot-admin");
  write(root, target, content);
  write(root, ".wl-skills-manifest.json", JSON.stringify({ version: "2.31.1", files: { [target]: createHash("md5").update(content).digest("hex") } }));
  const before = filesRecursively(root).sort();
  for (const command of ["clean", "update"]) {
    const result = run(root, command, "--force");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("项目边界");
    expect(fs.readFileSync(path.join(root, target), "utf8")).toBe(content);
    expect(filesRecursively(root).sort()).toEqual(before);
  }
});

test.runIf(process.platform !== "win32")("preset selection cannot inherit the linked manifest of a child project", () => {
  const root = fixture();
  const legacy = ".wl-skills-manifest.json";
  const child = path.join(root, "nested");
  write(root, "package.json", '{"dependencies":{"vue":"3","@agile-team/wl-skills-kit":"2.34.0"}}');
  writeProfile(child, "robot-admin");
  write(child, legacy, '{"version":"2.31.1","files":{}}');
  fs.symlinkSync(path.join(child, legacy), path.join(root, legacy));
  const report = run(root, "profile", "--json");
  expect(report.status).toBe(1);
  expect(JSON.parse(report.stdout)).toMatchObject({ effectiveMode: null,
    active: { valid: false, diagnostics: [expect.stringContaining("项目边界")] } });
});
