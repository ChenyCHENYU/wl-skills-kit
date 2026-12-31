import { describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "bin", "wl-skills.js");

// init/update/clean 会启动真实 CLI；Windows 全量并行回归时允许合理的进程启动时间。
vi.setConfig({ testTimeout: 30000 });

function runCli(args, opts = {}) {
  if (["init", "update"].includes(args[0])) args = [...args, "--integration", "expanded", "--hosts", "all", "--mcp"];
  if (args[0] === "init") args = [...args, "--kit-profile", "wl-jh"];
  return spawnSync("node", [CLI, ...args], {
    cwd: opts.cwd || os.tmpdir(),
    encoding: "utf8",
    env: { ...process.env, FORCE_COLOR: "0" },
    timeout: opts.timeout || 15000,
  });
}

function makeIsolatedDir() {
  // 临时空目录：避免 CLI 实际写入污染仓库
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wl-skills-cli-test-"));
  return tmp;
}

function makeLegacyEnvProject() {
  const dir = makeIsolatedDir();
  fs.mkdirSync(path.join(dir, "public"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src", "views", "safe"), { recursive: true });
  fs.mkdirSync(path.join(dir, "vite", "plugins"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: "legacy-safe",
      wlSkills: { kit: { profile: "wl-jh" } },
      scripts: { dev: "vite --mode dev -- --module=safe" },
      devDependencies: { vite: "4.4.9", typescript: "^4.5.4" },
    }),
  );
  fs.writeFileSync(path.join(dir, ".env"), "ENV_MOCK=dev\n");
  fs.writeFileSync(
    path.join(dir, ".env.dev"),
    "ENV=dev\nENV_ANY_REPORT_SECRET_KEY=test\nTOKEN_LOCALSTORAGE=true\n",
  );
  fs.writeFileSync(
    path.join(dir, "public", "env-dev.json"),
    JSON.stringify({ OPTION: { module: "safe" } }),
  );
  fs.writeFileSync(
    path.join(dir, "vite.config.ts"),
    [
      'const webMap = { dev: "http://172.28.99.172:81" };',
      'const webApiMap = { dev: "http://172.28.99.172:81" };',
      'const baseApi = "/dev-api";',
      'const proxy = { [baseApi]: { target: "http://172.28.99.172:9000", rewrite: (p) => p.replace(/^\\/dev-api/, "") } };',
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(dir, "vite", "plugins", "type.ts"),
    'export interface PluginOption { env: "dev" }\n',
  );
  fs.writeFileSync(
    path.join(dir, "vite", "plugins", "index.ts"),
    "export default async function createVitePlugins() { return []; }\n",
  );
  return dir;
}

function makeBlueprintProject() {
  const dir = makeIsolatedDir();
  const page = path.join(dir, "src/views/produce/order");
  fs.mkdirSync(page, { recursive: true });
  fs.writeFileSync(
    path.join(page, "index.vue"),
    "<template><BaseTable render-type=\"agGrid\" cid=\"business-order-list\"/><jh-pagination/></template>",
  );
  fs.writeFileSync(
    path.join(page, "data.ts"),
    'function columnsDef(){return defineColumns([{name:"businessOrderNo",label:"业务单号"}])}; const API="/produce/order/list"; const D={dictCode:"business_order_status"};',
  );
  return dir;
}

describe("CLI 页面蓝图与项目快照", () => {
  it("template extract --json 只预览且不输出业务源码", () => {
    const dir = makeBlueprintProject();
    const res = runCli(["template", "extract", "--path", "src/views/produce/order", "--json"], { cwd: dir });
    expect(res.status).toBe(0);
    expect(res.stdout).not.toContain("businessOrderNo");
    expect(res.stdout).not.toContain("/produce/order/list");
    expect(fs.existsSync(path.join(dir, ".wl-skills/templates"))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("template extract --confirm 写入蓝图，template validate 可复核 fingerprint", () => {
    const dir = makeBlueprintProject();
    const output = ".wl-skills/templates/blueprints/produce/list.json";
    const extracted = runCli(["template", "extract", "--path", "src/views/produce/order", "--confirm", "--output", output], { cwd: dir });
    expect(extracted.status).toBe(0);
    expect(fs.existsSync(path.join(dir, output))).toBe(true);
    const validated = runCli(["template", "validate", "--path", output, "--json"], { cwd: dir });
    expect(validated.status).toBe(0);
    expect(JSON.parse(validated.stdout).ok).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("snapshot --json 输出结构摘要而非源码", () => {
    const dir = makeBlueprintProject();
    const res = runCli(["snapshot", "--json"], { cwd: dir });
    expect(res.status).toBe(0);
    const snapshot = JSON.parse(res.stdout);
    expect(snapshot.pages[0].summary.columnSlots).toBe(1);
    expect(res.stdout).not.toContain("businessOrderNo");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("template search/audit/diff 形成 Blueprint 治理闭环", () => {
    const dir = makeBlueprintProject();
    const extracted = runCli(["template", "extract", "--path", "src/views/produce/order", "--confirm"], { cwd: dir });
    expect(extracted.status).toBe(0);
    const blueprintPath = ".wl-skills/templates/blueprints/produce/list/blueprint.json";
    const search = runCli(["template", "search", "--domain", "produce", "--scene", "list", "--json"], { cwd: dir });
    expect(search.status).toBe(0);
    expect(JSON.parse(search.stdout).total).toBe(1);
    const audit = runCli(["template", "audit", "--path", blueprintPath, "--json"], { cwd: dir });
    expect(audit.status).toBe(0);
    expect(JSON.parse(audit.stdout).ok).toBe(true);
    const diff = runCli(["template", "diff", "--left", blueprintPath, "--right", blueprintPath, "--json"], { cwd: dir });
    expect(diff.status).toBe(0);
    expect(JSON.parse(diff.stdout).equal).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("CLI 参数防护（A1）", () => {
  it("--help 应正常退出（exit 0）并打印用法", () => {
    const res = runCli(["--help"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/wl-skills-kit v/);
    expect(res.stdout).toMatch(/用法:/);
  });

  it("-h 等价于 --help", () => {
    const res = runCli(["-h"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/用法:/);
  });

  it("--version 应输出纯版本号且绝不执行 init", () => {
    const dir = makeIsolatedDir();
    const res = runCli(["--version"], { cwd: dir });
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    // 防止误装：临时目录内不应被写入任何 .github / src / demo。
    const after = fs.readdirSync(dir);
    expect(after.length).toBe(0);
    fs.rmdirSync(dir);
  });

  it("-v 等价于 --version，且不接受与写入命令混用", () => {
    const dir = makeIsolatedDir();
    const version = runCli(["-v"], { cwd: dir });
    const invalid = runCli(["--version", "init"], { cwd: dir });
    expect(version.status).toBe(0);
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(invalid.status).not.toBe(0);
    expect(fs.readdirSync(dir)).toHaveLength(0);
    fs.rmdirSync(dir);
  });

  it("未知命令 foo 应退出非零并提示未知命令", () => {
    const dir = makeIsolatedDir();
    const res = runCli(["foo"], { cwd: dir });
    expect(res.status).not.toBe(0);
    expect(res.stderr + res.stdout).toMatch(/未知命令/);
    const after = fs.readdirSync(dir);
    expect(after.length).toBe(0);
    fs.rmdirSync(dir);
  });

  it("check 命令在临时空目录可正常运行（不写文件）", () => {
    const dir = makeIsolatedDir();
    const res = runCli(["check"], { cwd: dir });
    // check 命令是只读的，无论工具链是否齐全都会退出
    expect(typeof res.status).toBe("number");
    expect(res.stdout).toMatch(/wl-skills-kit v/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("check 应识别包生成的 node 直调 pre-commit hook", () => {
    const dir = makeIsolatedDir();
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ wlSkills: { kit: { profile: "wl-jh" } } }));
    const huskyDir = path.join(dir, ".husky");
    fs.mkdirSync(huskyDir, { recursive: true });
    fs.writeFileSync(
      path.join(huskyDir, "pre-commit"),
      "node node_modules/@agile-team/wl-skills-kit/bin/wl-skills.js validate --pre-commit\n",
      "utf8",
    );

    const res = runCli(["check"], { cwd: dir });
    expect(res.stdout).toMatch(/\.husky\/pre-commit \(wl-skills validate\)/);
    expect(res.stdout).toMatch(/已配置规范检测/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("check 不应把注释中的 pre-commit 命令当成有效配置", () => {
    const dir = makeIsolatedDir();
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ wlSkills: { kit: { profile: "wl-jh" } } }));
    const huskyDir = path.join(dir, ".husky");
    fs.mkdirSync(huskyDir, { recursive: true });
    fs.writeFileSync(
      path.join(huskyDir, "pre-commit"),
      "# wl-skills validate --pre-commit\n",
      "utf8",
    );

    const res = runCli(["check"], { cwd: dir });
    expect(res.stdout).toMatch(/存在但未配置 wl-skills validate/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("check 应识别 .wl-skills/config/kit-sync.local.json", () => {
    const dir = makeIsolatedDir();
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ wlSkills: { kit: { profile: "wl-jh" } } }));
    const envDir = path.join(dir, ".wl-skills", "skills", "sync");
    fs.mkdirSync(envDir, { recursive: true });
    fs.writeFileSync(
      path.join(envDir, "env.local.json"),
      JSON.stringify({ gatewayPath: "https://example.com/uat-api", token: "abc.def", sysAppNo: "app" }),
      "utf8",
    );

    const res = runCli(["check"], { cwd: dir });
    expect(res.stdout).toMatch(/MCP env\.local\.json/);
    expect(res.stdout).toMatch(/已填写 gatewayPath\/token/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("check 应识别新版 token 占位值", () => {
    const dir = makeIsolatedDir();
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ wlSkills: { kit: { profile: "wl-jh" } } }));
    const envDir = path.join(dir, ".wl-skills", "skills", "sync");
    fs.mkdirSync(envDir, { recursive: true });
    fs.writeFileSync(
      path.join(envDir, "env.local.json"),
      JSON.stringify({
        gatewayPath: "https://example.com/uat-api",
        token: "请填入实际登录凭据（纯 JWT，不含 bearer 前缀）",
        sysAppNo: "app",
      }),
      "utf8",
    );

    const res = runCli(["check"], { cwd: dir });
    expect(res.stdout).toMatch(/MCP env\.local\.json/);
    expect(res.stdout).toMatch(/存在但仍含占位值/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("--dry-run 单独使用（无命令）默认 init 但不实际写入", () => {
    const dir = makeIsolatedDir();
    const res = runCli(["--dry-run"], { cwd: dir });
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/dry-run/);
    // dry-run 模式不应实际写入文件
    const after = fs.readdirSync(dir);
    expect(after.length).toBe(0);
    fs.rmdirSync(dir);
  });

  it("init 创建本地配置和 gitignore，但 manifest 只管理 example", () => {
    const dir = makeIsolatedDir();
    const res = runCli(["init"], { cwd: dir, timeout: 60000 });
    expect(res.status).toBe(0);
    const localRel = ".wl-skills/config/kit-sync.local.json";
    const exampleRel = ".wl-skills/skills/sync/env.example.json";
    expect(fs.existsSync(path.join(dir, localRel))).toBe(true);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf8")).toContain(localRel);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, ".wl-skills/state/kit/manifest.json"), "utf8"));
    expect(manifest.files[localRel]).toBeUndefined();
    expect(manifest.files[exampleRel]).toBeTruthy();
    expect(fs.existsSync(path.join(dir, "AGENTS.md"))).toBe(true);
    expect(fs.existsSync(path.join(dir, ".kilo/steering/conventions.md"))).toBe(false);
    expect(fs.existsSync(path.join(dir, ".agents/skills/wl-skills-kit/SKILL.md"))).toBe(true);
    expect(manifest.files[".agents/skills/wl-skills-kit/SKILL.md"]).toBeTruthy();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("共享入口只追加本包区块，force 不覆盖项目原文", () => {
    const dir = makeIsolatedDir();
    const rel = ".github/copilot-instructions.md";
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "team-owned\n", "utf8");
    expect(runCli(["init"], { cwd: dir }).status).toBe(0);
    expect(fs.readFileSync(target, "utf8")).toContain("team-owned\n");
    expect(fs.readFileSync(target, "utf8")).toContain("<!-- wl-skills-kit:begin -->");
    expect(runCli(["update", "--force"], { cwd: dir }).status).toBe(0);
    expect(fs.readFileSync(target, "utf8")).toContain("team-owned\n");
    expect(runCli(["clean"], { cwd: dir }).status).toBe(0);
    expect(fs.readFileSync(target, "utf8")).toBe("team-owned\n");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("mock 种子遵循项目策略：optional/disabled 不强加，required 才安装", () => {
    for (const policy of ["optional", "disabled", "required"]) {
      const dir = makeIsolatedDir();
      fs.writeFileSync(
        path.join(dir, ".wl-skills-validate.json"),
        JSON.stringify({ mockPolicy: policy }),
      );
      const result = runCli(["init"], { cwd: dir, timeout: 60000 });
      expect(result.status).toBe(0);
      expect(fs.existsSync(path.join(dir, "mock", "_utils.ts"))).toBe(policy === "required");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("update 保留已填写的本地 token", () => {
    const dir = makeIsolatedDir();
    const envDir = path.join(dir, ".wl-skills", "skills", "sync");
    fs.mkdirSync(envDir, { recursive: true });
    const localPath = path.join(envDir, "env.local.json");
    fs.writeFileSync(localPath, JSON.stringify({
      gatewayPath: "https://internal.example/uat-api",
      token: "keep-me",
      sysAppNo: "mdata",
    }));
    fs.writeFileSync(
      path.join(dir, ".wl-skills-manifest.json"),
      JSON.stringify({ version: "2.12.3", files: {} }),
    );
    const res = runCli(["update"], { cwd: dir, timeout: 60000 });
    expect(res.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(localPath, "utf8")).token).toBe("keep-me");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("update --force 保留项目显式定制的 delivery profile", () => {
    const dir = makeIsolatedDir();
    expect(runCli(["init"], { cwd: dir, timeout: 120000 }).status).toBe(0);
    const rel = ".wl-skills/contracts/wl-delivery-profile.v1.json";
    const profilePath = path.join(dir, rel);
    const profile = JSON.parse(fs.readFileSync(profilePath, "utf8"));
    profile.transport.operations.remove.path = "deleteById";
    fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2) + "\n", "utf8");

    const updated = runCli(["update", "--force"], { cwd: dir, timeout: 120000 });
    expect(updated.status).toBe(0);
    const installed = JSON.parse(fs.readFileSync(profilePath, "utf8"));
    expect(installed.transport.operations.remove.path).toBe("deleteById");
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, ".wl-skills/state/kit/manifest.json"), "utf8"));
    expect(manifest.files[rel]).toBeTruthy();
    const updatedAgain = runCli(["update", "--force"], { cwd: dir, timeout: 120000 });
    expect(updatedAgain.status).toBe(0);
    const installedAgain = JSON.parse(fs.readFileSync(profilePath, "utf8"));
    expect(installedAgain.transport.operations.remove.path).toBe("deleteById");
    fs.rmSync(dir, { recursive: true, force: true });
  }, 360000);

  it("update --force 保留 wl-skills-ui 编辑器规则并合并 MCP server", () => {
    const dir = makeIsolatedDir();
    const uiHeader = "由 @agile-team/wl-skills-ui 自动生成。请勿手动编辑。";
    for (const relPath of [".clinerules", "AGENTS.md", "CLAUDE.md"]) {
      fs.writeFileSync(path.join(dir, relPath), `${uiHeader}\n${relPath}\n`, "utf8");
    }
    fs.writeFileSync(
      path.join(dir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          "wl-skills-ui": { command: "node", args: ["ui-server.js"] },
        },
      }),
      "utf8",
    );
    fs.mkdirSync(path.join(dir, ".vscode"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".vscode", "mcp.json"),
      JSON.stringify({
        servers: {
          "wl-skills-ui": { type: "stdio", command: "node", args: ["ui-server.js"] },
        },
      }),
      "utf8",
    );
    const vscodeOriginal = fs.readFileSync(path.join(dir, ".vscode", "mcp.json"), "utf8");
    fs.mkdirSync(path.join(dir, ".kilo"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".kilo", "kilo.jsonc"),
      JSON.stringify({
        instructions: ["docs/team-rule.md"],
        provider: { zhipu: { model: "glm-5.2" } },
        mcp: { "team-server": { type: "local", command: ["node", "team.js"] } },
      }),
      "utf8",
    );

    const res = runCli(["update", "--force"], { cwd: dir, timeout: 60000 });
    expect(res.status).toBe(0);
    for (const relPath of [".clinerules", "AGENTS.md", "CLAUDE.md"]) {
      expect(fs.readFileSync(path.join(dir, relPath), "utf8")).toContain(uiHeader);
    }
    const mcp = JSON.parse(fs.readFileSync(path.join(dir, ".mcp.json"), "utf8"));
    expect(mcp.mcpServers["wl-skills-ui"]).toBeTruthy();
    expect(mcp.mcpServers["wl-skills"]).toBeTruthy();
    const vscodeMcp = JSON.parse(fs.readFileSync(path.join(dir, ".vscode", "mcp.json"), "utf8"));
    expect(vscodeMcp.servers["wl-skills-ui"]).toBeTruthy();
    expect(vscodeMcp.servers["wl-skills"]).toBeUndefined();
    expect(fs.readFileSync(path.join(dir, ".vscode", "mcp.json"), "utf8")).toBe(vscodeOriginal);
    const kilo = JSON.parse(fs.readFileSync(path.join(dir, ".kilo", "kilo.jsonc"), "utf8"));
    expect(kilo.instructions).toEqual(["docs/team-rule.md"]);
    expect(kilo.provider.zhipu.model).toBe("glm-5.2");
    expect(kilo.mcp["team-server"]).toBeTruthy();
    expect(kilo.mcp["wl-skills"]).toBeTruthy();
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dir, ".wl-skills/state/kit/manifest.json"), "utf8"),
    );
    for (const rel of ["AGENTS.md", "CLAUDE.md"]) expect(manifest.managedBlocks[rel]).toBeTruthy();
    expect(manifest.managedBlocks[".clinerules"]).toBeUndefined();
    expect(runCli(["clean"], { cwd: dir }).status).toBe(0);
    for (const rel of [".clinerules", "AGENTS.md", "CLAUDE.md"]) expect(fs.readFileSync(path.join(dir, rel), "utf8")).toContain(uiHeader);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("update 复用 Kilo 根 JSONC 且保留注释和 GLM provider", () => {
    const dir = makeIsolatedDir();
    fs.writeFileSync(
      path.join(dir, "kilo.jsonc"),
      [
        "{",
        "  // 本地模型配置",
        '  "provider": { "zhipu": { "model": "glm-5.2" } },',
        '  "instructions": ["docs/team-rule.md"],',
        '  "mcp": { "team-server": { "type": "local", "command": ["node", "team.js"] } },',
        "}",
      ].join("\n"),
    );

    const result = runCli(["init"], { cwd: dir, timeout: 60000 });
    expect(result.status).toBe(0);
    const content = fs.readFileSync(path.join(dir, "kilo.jsonc"), "utf8");
    expect(content).toContain("// 本地模型配置");
    expect(content).toContain('"model": "glm-5.2"');
    expect(content).toContain('"team-server"');
    expect(content).toContain('"wl-skills"');
    expect(content).toContain('"instructions": ["docs/team-rule.md"]');
    expect(fs.existsSync(path.join(dir, ".kilo", "kilo.jsonc"))).toBe(false);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dir, ".wl-skills/state/kit/manifest.json"), "utf8"),
    );
    expect(manifest.files["kilo.jsonc"]).toBeTruthy();
    expect(manifest.files[".kilo/kilo.jsonc"]).toBeUndefined();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("clean 不删除本地凭据配置", () => {
    const dir = makeIsolatedDir();
    expect(runCli(["init"], { cwd: dir, timeout: 60000 }).status).toBe(0);
    const localPath = path.join(dir, ".wl-skills/config/kit-sync.local.json");
    const config = JSON.parse(fs.readFileSync(localPath, "utf8"));
    config.token = "keep-after-clean";
    fs.writeFileSync(localPath, JSON.stringify(config));
    expect(runCli(["clean"], { cwd: dir, timeout: 60000 }).status).toBe(0);
    expect(JSON.parse(fs.readFileSync(localPath, "utf8")).token).toBe("keep-after-clean");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("export 应从 .wl-skills/reports 导出 xlsx", () => {
    const dir = makeIsolatedDir();
    const reportsDir = path.join(dir, ".wl-skills", "reports");
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(
      path.join(reportsDir, "SYS_MENU_INFO.md"),
      "| 名称 | 路径 |\n|---|---|\n| 首页 | /home |\n",
      "utf8",
    );

    const res = runCli(["export"], { cwd: dir });
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/已导出/);
    expect(
      fs.existsSync(path.join(reportsDir, "exports", "wl-skills-sys-export.xlsx")),
    ).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("CLI 独立 API 契约", () => {
  it("init 默认预览，confirm 后写入并可严格验证和渲染", () => {
    const dir = makeIsolatedDir();
    const common = [
      "contract", "init",
      "--contract-id", "mdm-task",
      "--service", "mdm",
      "--resource", "mdmTask",
      "--module", "task",
      "--permission-prefix", "mdm_task",
      "--output", "contracts/task.json",
    ];
    const preview = runCli(common, { cwd: dir });
    expect(preview.status).toBe(0);
    expect(fs.existsSync(path.join(dir, "contracts", "task.json"))).toBe(false);
    const apply = runCli([...common, "--confirm"], { cwd: dir });
    expect(apply.status).toBe(0);
    const file = path.join(dir, "contracts", "task.json");
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    value.completion.contractStatus = "confirmed";
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
    const validate = runCli(["contract", "validate", "--input", "contracts/task.json", "--strict", "--json"], { cwd: dir });
    expect(validate.status).toBe(0);
    expect(JSON.parse(validate.stdout).ok).toBe(true);
    const render = runCli(["contract", "render", "--input", "contracts/task.json", "--output", "contracts/api.md", "--strict", "--confirm"], { cwd: dir });
    expect(render.status).toBe(0);
    expect(fs.readFileSync(path.join(dir, "contracts", "api.md"), "utf8")).toMatch(/wl-api-contract/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("CLI doctor-ui", () => {
  it("returns machine-readable checks when requested and preserves a failed exit code", () => {
    const cwd = makeIsolatedDir();
    try {
      fs.writeFileSync(path.join(cwd, "package.json"), '{"name":"ui-diagnostics-fixture","wlSkills":{"kit":{"profile":"wl-jh"}}}');
      const result = runCli(["doctor-ui", "--json"], { cwd });
      const report = JSON.parse(result.stdout);
      expect(result.status).toBe(1);
      expect(report).toMatchObject({ ok: false, summary: { total: 7 } });
      expect(report.checks).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "@agile-team/wl-skills-ui", ok: false }),
      ]));
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("CLI standard-env", () => {
  it("update 保留所有权不明的退役 env-config，并安装新 Skill", () => {
    const dir = makeIsolatedDir();
    const oldSkillDir = path.join(dir, ".wl-skills", "skills", "ops", "env-config");
    fs.mkdirSync(oldSkillDir, { recursive: true });
    fs.writeFileSync(path.join(oldSkillDir, "SKILL.md"), "# old env skill\n");
    fs.writeFileSync(path.join(oldSkillDir, "USAGE.md"), "# old env usage\n");
    fs.writeFileSync(
      path.join(dir, ".wl-skills-manifest.json"),
      JSON.stringify({ version: "2.12.3", files: {} }),
    );

    const res = runCli(["update"], { cwd: dir, timeout: 60000 });
    expect(res.status).toBe(0);
    expect(fs.existsSync(oldSkillDir)).toBe(true);
    expect(
      fs.existsSync(
        path.join(
          dir,
          ".wl-skills",
          "skills",
          "ops",
          "standard-env-config",
          "SKILL.md",
        ),
      ),
    ).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("update 只清理 manifest 拥有且未被修改的退役文件", () => {
    const dir = makeIsolatedDir();
    const rels = [
      ".wl-skills/skills/ops/env-config/SKILL.md",
      ".wl-skills/skills/ops/env-config/USAGE.md",
    ];
    const files = {};
    for (const rel of rels) {
      const target = path.join(dir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `managed ${rel}\n`);
      files[rel] = crypto.createHash("md5").update(fs.readFileSync(target)).digest("hex");
    }
    fs.writeFileSync(
      path.join(dir, ".wl-skills-manifest.json"),
      JSON.stringify({ version: "2.12.3", files }),
    );

    const res = runCli(["update"], { cwd: dir, timeout: 60000 });
    expect(res.status).toBe(0);
    for (const rel of rels) expect(fs.existsSync(path.join(dir, rel))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("旧 env 命令停止写入并提示新入口", () => {
    const dir = makeIsolatedDir();
    const res = runCli(["env", "apply", "--apply"], { cwd: dir });
    expect(res.status).not.toBe(0);
    expect(res.stderr + res.stdout).toMatch(/standard-env/);
    expect(fs.readdirSync(dir)).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("standard-env scan 只读识别旧直连项目", () => {
    const dir = makeLegacyEnvProject();
    const res = runCli(["standard-env", "scan"], { cwd: dir });
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/legacy-direct/);
    expect(fs.existsSync(path.join(dir, ".env.dev"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("standard-env plan 未选择 Profile 时阻断", () => {
    const dir = makeLegacyEnvProject();
    const res = runCli(["standard-env", "plan"], { cwd: dir });
    expect(res.status).not.toBe(0);
    expect(res.stdout).toMatch(/--profile walsin/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("standard-env apply 显式确认后迁移并验证", () => {
    const dir = makeLegacyEnvProject();
    const res = runCli(
      [
        "standard-env",
        "apply",
        "--profile",
        "walsin",
        "--module-name",
        "safe",
        "--confirm",
      ],
      { cwd: dir },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/静态验证：通过/);
    expect(fs.existsSync(path.join(dir, ".env.dev"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "vite", "config", "server.ts"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("CLI component", () => {
  function makeComponentProject() {
    const dir = makeIsolatedDir();
    fs.mkdirSync(path.join(dir, "src", "views", "demo"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src", "types"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "types", "page.ts"), "export type Page = unknown\n");
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        wlSkills: { kit: { profile: "wl-jh" } },
        dependencies: {
          vue: "3.2.0",
          "vue-router": "4.0.0",
          "element-plus": "2.0.0",
          "@element-plus/icons-vue": "2.0.0",
          "@jhlc/common-core": "3.1.0",
          "@jhlc/types": "3.1.0",
        },
      }),
    );
    return dir;
  }

  it("ensure 必须先预览 planHash，再确认按需落盘", () => {
    const dir = makeComponentProject();
    const target = path.join(dir, "src", "components", "local", "c_formModal");
    const preview = runCli(["component", "ensure", "--components", "c_formModal"], { cwd: dir });
    expect(preview.status).toBe(0);
    expect(fs.existsSync(target)).toBe(false);
    const planHash = preview.stdout.match(/planHash:\s*([a-f0-9]{64})/)?.[1];
    expect(planHash).toBeTruthy();

    const apply = runCli([
      "component",
      "ensure",
      "--components",
      "c_formModal",
      "--confirm",
      "--plan-hash",
      planHash,
    ], { cwd: dir });
    expect(apply.status).toBe(0);
    expect(fs.existsSync(path.join(target, "index.vue"))).toBe(true);
    expect(fs.existsSync(path.join(target, "README.md"))).toBe(false);

    const check = runCli(["component", "check", "--components", "c_formModal"], { cwd: dir });
    expect(check.status).toBe(0);
    expect(check.stdout).toMatch(/可复用/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("--all 一次落盘全部 7 个组件且不包含已退役组件", () => {
    const dir = makeComponentProject();
    const preview = runCli(["component", "ensure", "--all"], { cwd: dir });
    expect(preview.status).toBe(0);
    const planHash = preview.stdout.match(/planHash:\s*([a-f0-9]{64})/)?.[1];
    expect(planHash).toBeTruthy();

    const apply = runCli([
      "component", "ensure", "--all", "--confirm", "--plan-hash", planHash,
    ], { cwd: dir });
    expect(apply.status).toBe(0);
    expect(fs.existsSync(path.join(dir, "src/components/local/c_formModal/index.vue"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "src/components/global/C_TagStatus/index.vue"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "src/components/global/C_RightToolbar"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "src/components/global/C_SvgIcon"))).toBe(false);

    const check = runCli(["component", "check", "--all"], { cwd: dir });
    expect(check.status).toBe(0);
    expect((check.stdout.match(/: 可复用 →/g) || [])).toHaveLength(7);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("已有同名项目组件时直接复用且不覆盖", () => {
    const dir = makeComponentProject();
    const target = path.join(dir, "src", "components", "local", "c_formModal", "index.vue");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "custom", "utf8");
    const result = runCli(["component", "ensure", "--components", "c_formModal"], { cwd: dir });
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/项目实现（保留）/);
    expect(fs.readFileSync(target, "utf8")).toBe("custom");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
