#!/usr/bin/env node

/**
 * wl-skills-kit CLI v2.35.0
 *
 * 命令:
 *   init      全量安装（默认，向后兼容）
 *   update    增量更新（仅覆盖有变化的文件，展示 diff 摘要）
 *   clean     构建清理（移除 AI 指令/文档/样例，保留组件和类型）
 *   check     环境预检（工具链 / MCP 配置 / manifest）
 *   diff      对比已安装文件与当前 kit 版本
 *   validate  静态检查 src/views 页面文件完整性、AGGrid、skills-ui runtime、mock
 *   validate-page validate 的别名，适用于单页/目录检查
 *   doctor-ui 检查 @agile-team/wl-skills-ui 接入完整性
 *   export    导出 SYS_MENU / SYS_DICT / SYS_PERMISSION 为 xlsx
 *   mock-clean 清理 mock 文件（按域或全部），保留 _utils.ts
 *   standard-env 标准环境配置扫描、迁移与验证
 *   component 按需检查并落盘标准业务组件
 *   --help    帮助
 *   --version / -v 输出版本号
 *   --dry-run 预览模式（所有命令均支持）
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { headerCommentIssue } = require("../lib/file-comments");

// ─── 重引擎按命令懒加载（v2.21.0）───────────────────────────────────────
// --version / --help / check / clean / diff / export 等轻命令不再为全部
// 引擎付加载成本；各命令入口调用对应 load*Engines() 完成绑定，调用点不变。
let runAstRules, getStagedFiles, getUnstagedFiles, getPageStyleFiles;
let alignPage;
let validateContractAlignment, validateDictionaryReferences;
let componentIssues, verifyScenarioRender;
let runSafeFix;
let applyStandardEnv, formatStandardEnvResult, planStandardEnv, scanStandardEnv, verifyStandardEnv;
let resolveStandardEnvProfile;
let DEFAULT_DELIVERY_PROFILE, buildStandaloneContract, compareApiContracts;
let readApiContract, renderApiMarkdown, validateApiContract;
let runComponentCommand;
let buildPageBlueprint, readPageBlueprint, summarizeBlueprint, validatePageBlueprint, writePageBlueprint;
let buildProjectSnapshot, searchBlueprints, diffBlueprintFiles, auditPageBlueprint;
let buildEditorConfigs;

// validate / validate-page：AST + spec-align + 字典契约 + 组件目录 + W1 核对
function loadValidateEngines() {
  ({
    runAstRules,
    getStagedFiles,
    getUnstagedFiles,
    getPageStyleFiles,
  } = require("../lib/ast-rules"));
  ({ alignPage } = require("../lib/page-spec"));
  ({ validateContractAlignment } = require("../lib/dict-contract"));
  ({ validateDictionaryReferences } = require("../lib/dict-project"));
  ({ componentIssues } = require("../lib/component-catalog"));
  ({ verifyScenarioRender } = require("../lib/scenario-compiler"));
}

// init / update：编辑器适配（含 jsonc-parser 依赖链）
function loadInstallEngines() {
  ({ buildEditorConfigs } = require("../lib/editor-adapters"));
}

// fix：安全机械修复引擎
function loadFixEngines() {
  ({ runSafeFix } = require("../lib/safe-fix"));
}

// standard-env：五环境 Profile 迁移
function loadStandardEnvEngines() {
  ({
    applyStandardEnv,
    formatStandardEnvResult,
    planStandardEnv,
    scanStandardEnv,
    verifyStandardEnv,
  } = require("../lib/standard-env"));
  ({ resolveProfile: resolveStandardEnvProfile } = require("../lib/standard-env/profiles"));
}

// contract：独立 API 契约
function loadContractEngines() {
  ({
    DEFAULT_PROFILE: DEFAULT_DELIVERY_PROFILE,
    buildStandaloneContract,
    compareApiContracts,
    readApiContract,
    renderApiMarkdown,
    validateApiContract,
  } = require("../lib/api-contract"));
}

// component：标准业务组件
function loadComponentEngines() {
  ({ runComponentCommand } = require("../lib/component-cli"));
}

// template / snapshot：Blueprint 模板与项目快照
function loadTemplateEngines() {
  ({
    buildPageBlueprint,
    readPageBlueprint,
    summarizeBlueprint,
    validatePageBlueprint,
    writePageBlueprint,
  } = require("../lib/page-blueprint"));
  ({ buildProjectSnapshot } = require("../lib/project-snapshot"));
  ({ searchBlueprints, diffBlueprintFiles } = require("../lib/blueprint-registry"));
  ({ auditPageBlueprint } = require("../lib/blueprint-audit"));
}

// ─── 轻量基础模块（多命令共用、体量小，保持即时加载）─────────────────────
const { AST_RULE_RANGE } = require("../lib/rule-registry");
const { isSharedMarkdown, managedBlock, extractBlock, validMarkers, removeBlock, planBlock } = require("../lib/managed-markdown");
const {
  planManagedSharedConfig,
  removeManagedSharedConfig,
  isSharedProjectConfig,
  isSharedProjectConfigSource,
  resolveSharedProjectConfigTarget,
} = require("../lib/shared-project-config");
const {
  isPathWithin,
  loadValidationConfig,
} = require("../lib/validate-config");
const { isSafeManagedPath, resolveProjectPath } = require("../lib/project-path");
const { assertProjectOwnership, assertTargetProject, isNestedProject, resolveKitProjectPath } = require("../lib/project/target-scope.cjs");
const { ownedValidationFile, walkValidationFiles } = require("../lib/validation-files");
const { collectMockEndpoints } = require("../lib/mock-endpoints");
const { atomicWriteFile } = require("../lib/atomic-write.cjs");
const { prepareMcpManifest, planMcpInstall, applyMcpInstall, mcpMessages, inspectMcpInstall } = require("../lib/mcp-install");

const FILES_DIR = path.resolve(__dirname, "..", "files");
const args = process.argv.slice(2);
// --project <path> / --project=<path>：显式指定目标项目根（安装族命令公开声明的参数）；
// 缺省 cwd。缺值或空值必须非零退出且零写入，不得静默回落 cwd。
// 返回：null=未传参；undefined=已传参但缺值；string=值（等号形式可为空串）
function parseProjectValue(argv) {
  const equalsForm = argv.find((item) => item.startsWith("--project="));
  if (equalsForm !== undefined) return equalsForm.slice("--project=".length);
  const index = argv.indexOf("--project");
  if (index === -1) return null;
  return argv[index + 1];
}
const PROJECT_VALUE = parseProjectValue(args);
if (PROJECT_VALUE !== null && (PROJECT_VALUE === undefined || PROJECT_VALUE === "" || PROJECT_VALUE.startsWith("-"))) {
  console.error("  ✖ --project 缺少目标目录：请使用 --project <path> 或 --project=<path>（未写入任何文件）");
  process.exit(1);
}
const TARGET_DIR = PROJECT_VALUE !== null ? path.resolve(PROJECT_VALUE) : process.cwd();
const MANIFEST_NAME = ".wl-skills/state/kit/manifest.json";
const MANIFEST_PATH = path.join(TARGET_DIR, MANIFEST_NAME);
const LEGACY_MANIFEST_PATH = path.join(TARGET_DIR, ".wl-skills-manifest.json");
let consumedLegacyHash;
const { resolveIntegration, ensureStateIgnore } = require("../lib/project-integration.cjs");
const { bindableKitProfileIds, requireKitProfile, resolveKitProfile } = require("../lib/project/kit-profile.cjs");
const { assertKitInstallationScope, planKitBinding, profileDocuments, saveKitProjectConfig } = require("../lib/project/install-profile.cjs");
const { applyInstallInfrastructure, infrastructureRecords, infrastructureTargets, planInstallInfrastructure } = require("../lib/project/install-infrastructure.cjs");
const { taskGateway } = require("../lib/task-gateway");
let installationPolicy;
let installProfileDocuments;
let installBindingPlan;
let interactivePreset;
function currentPolicy(recorded) {
  if (installationPolicy) return installationPolicy;
  const installed = recorded === undefined ? readManifest() : recorded;
  const policy = resolveIntegration({ projectRoot: TARGET_DIR, hosts: readOption("hosts") || undefined, editor: readOption("editor") || undefined,
    integration: readOption("integration") || undefined, recorded: installed,
    mcp: args.includes("--mcp") ? true : args.includes("--no-mcp") ? false : undefined });
  const requested = interactivePreset ?? requestedKitProfile();
  installBindingPlan = planKitBinding(TARGET_DIR, { requested, installed });
  const { profile, persist } = installBindingPlan;
  installProfileDocuments = profileDocuments(profile);
  installationPolicy = { ...policy, kitProfile: { id: profile.id, fingerprint: profile.fingerprint, persist, legacy: installBindingPlan.action === "legacy" } };
  return installationPolicy;
}

function requestedKitProfile() {
  const value = readOption("kit-profile", null);
  if (value === null && !args.includes("--kit-profile")) return undefined;
  if (!value) throw new Error("--kit-profile 缺少预设标识");
  return value;
}

function installStaticPaths() {
  const { integration, kitProfile } = currentPolicy();
  if (integration === "compact") return [];
  return kitProfile.id === "wl-jh" ? walkDir(FILES_DIR, FILES_DIR) : [...installProfileDocuments.keys()];
}

function installStaticSource(relative) {
  return installProfileDocuments?.get(relative) ?? path.join(FILES_DIR, relative);
}
const LOCAL_SYNC_CONFIG = ".wl-skills/config/kit-sync.local.json";
const EXAMPLE_SYNC_CONFIG = ".wl-skills/skills/sync/env.example.json";
const PKG = require("../package.json");

// ─── 已知命令 / 选项白名单（A1: 防止未知 flag 默认走 init 误装）──────────
const { COMMAND_CATALOG } = require("../lib/command-catalog");
const KNOWN_COMMANDS = new Set(COMMAND_CATALOG.map((command) => command.name));
const KNOWN_FLAGS = new Set([
  "--hosts", "--editor", "--integration", "--kit-profile", "--profile-base", "--changed-from", "--mcp", "--no-mcp",
  "--dry-run",
  "--keep-reports",
  "--force",
  "--help",
  "-h",
  "--version",
  "-v",
  "--domain",
  "--all",
  "--pre-commit",
  "--strict",
  "--page-scope",
  "--page-verifier",
  "--typecheck",
  "--profile",
  "--profile-file",
  "--project-type",
  "--prod-prefix",
  "--no-migrate-vite",
  "--apply",
  "--confirm",
  "--module-name",
  "--local-api",
  "--local-public",
  "--local-mode",
  "--local-routes",
  "--build",
  "--input",
  "--output",
  "--left",
  "--right",
  "--service",
  "--resource",
  "--module",
  "--contract-id",
  "--permission-prefix",
  "--entity",
  "--description",
  "--external-id",
  "--source-mode",
  "--json",
  "--components",
  "--plan-hash",
  "--path",
  "--scene",
  "--mode",
  "--component",
  "--min-quality",
  "--query",
  "--include-blueprint",
  "--limit",
  "--track",
  "--page",
  "--page-abbr",
  "--table-cid",
  "--target", "--text", "--run-id", "--host", "--project", "--skill", "--check", "--detail",
]);
const VALUE_FLAGS = new Set([
  "--page-scope", "--page-verifier",
  "--hosts", "--editor", "--integration", "--kit-profile", "--profile-base", "--changed-from",
  "--domain", "--profile", "--profile-file", "--project-type", "--prod-prefix",
  "--module-name", "--local-api", "--local-public", "--local-mode", "--local-routes",
  "--input", "--output", "--left", "--right", "--service", "--resource",
  "--module", "--contract-id", "--permission-prefix", "--entity", "--description",
  "--external-id", "--source-mode", "--components", "--plan-hash", "--path",
  "--scene", "--mode", "--component", "--min-quality", "--query", "--limit",
  "--track", "--page", "--page-abbr", "--table-cid",
  "--target", "--text", "--run-id", "--host", "--project", "--skill", "--check", "--detail",
]);

function collectPositionals(cliArgs) {
  const values = [];
  for (let i = 0; i < cliArgs.length; i++) {
    const arg = cliArgs[i];
    if (!arg.startsWith("-")) {
      values.push(arg);
    } else if (VALUE_FLAGS.has(arg) && cliArgs[i + 1] && !cliArgs[i + 1].startsWith("-")) {
      i++;
    }
  }
  return values;
}

const dryRun = args.includes("--dry-run");
const showHelp = args.includes("--help") || args.includes("-h");
const showVersion = args.includes("--version") || args.includes("-v");
const keepReports = args.includes("--keep-reports");
const force = args.includes("--force");
const preCommit = args.includes("--pre-commit");
const strict = args.includes("--strict");
const typeCheck = args.includes("--typecheck");

function readOption(name, fallback = "") {
  const flag = name.startsWith("--") ? name : "--" + name;
  const arg = args.find((item) => item === flag || item.startsWith(flag + "="));
  if (!arg) return fallback;
  if (arg.includes("=")) return arg.slice(arg.indexOf("=") + 1);
  const idx = args.indexOf(arg);
  const value = args[idx + 1];
  return value && !value.startsWith("-") ? value : fallback;
}

// 标准 CLI 版本查询必须是纯输出，避免 "--version" 被误判为 init。
if (showVersion) {
  const unexpectedArgs = args.filter((arg) => arg !== "--version" && arg !== "-v");
  if (unexpectedArgs.length > 0) {
    console.error("\n  ✖ --version / -v 不能与其他命令或选项同时使用\n");
    process.exit(1);
  }
  console.log(PKG.version);
  process.exit(0);
}

const positional = collectPositionals(args);
const command = positional[0] || "init";

// 校验所有 flag 是否已知（--help 优先，跳过校验直接显示帮助）
if (!showHelp) {
  const unknownFlags = args.filter(
    (a) =>
      a.startsWith("-") &&
      !KNOWN_FLAGS.has(a) &&
      !KNOWN_FLAGS.has(a.split("=")[0]) &&
      !(command === "protocol" && (a === "--input-file" || a.split("=")[0] === "--input-file")),
  );
  if (unknownFlags.length > 0) {
    console.error("");
    console.error("  ✖ 未知选项: " + unknownFlags.join(", "));
    console.error("  请使用 --help 查看可用选项");
    console.error("");
    process.exit(1);
  }
}


if (!showHelp) {
  const profileOptions = new Map([
    ["--kit-profile", ["profile", "init", "update", "diff"]],
    ["--profile-base", ["validate", "validate-page"]],
    ["--changed-from", ["validate", "validate-page"]],
    ["--check", ["verify-project"]],
    ["--detail", ["status"]],
  ]);
  const unavailable = args.find((arg) => {
    const commands = profileOptions.get(arg.split("=")[0]);
    return commands && !commands.includes(command);
  });
  if (unavailable) {
    console.error(`  ✖ ${command} 不支持 ${unavailable.split("=")[0]}`);
    process.exit(1);
  }
}

// 校验主命令是否已知（--help 时跳过；空命令默认 init）
if (!showHelp && !KNOWN_COMMANDS.has(command)) {
  console.error("");
  console.error('  ✖ 未知命令: "' + command + '"');
  console.error("  请使用 --help 查看可用命令");
  console.error("");
  process.exit(1);
}

if (showHelp && command === "flow") {
  console.log(require("../lib/flow-template/cli").formatFlowHelp());
  process.exit(0);
}

if (showHelp) {
  console.log(`
  wl-skills-kit v${PKG.version} — AI Skill 模板包

  用法:
    pnpm dlx @agile-team/wl-skills-kit [命令] [选项]

  命令:
    init       安装当前项目的薄入口（默认 compact；expanded 显式复制参考资源）
    update     增量更新（仅覆盖有变化的文件，展示变更摘要）
    clean      构建清理（移除开发期 AI 文件，保留 src/components + src/types）
    check      环境预检（Node / 工具链 / MCP 配置 / manifest）
    diff       对比已安装文件与当前 kit 版本的差异
    profile    查看生效预设或预览绑定效果（只读）
    validate   静态检查 src/views 页面文件、AGGrid、skills-ui runtime、mock
               集成 AST 语义级检测（${AST_RULE_RANGE}），覆盖正则无法检测的规则
               K13 圈复杂度 / K14 类型错误（K14 需 --typecheck 开启）
    validate-page validate 的别名，适用于单页/目录检查
    verify-project --run-id <id> --check <检查名> 运行已计划的 RobotAdmin 项目检查并记录结果
    doctor-ui  检查 @agile-team/wl-skills-ui 接入完整性
    export     导出 reports/SYS_* 数据为 xlsx
    mock-clean 清理 mock 文件（按域或全部），保留 _utils.ts
    fix        确定性机械修复（agGrid、:deep、空白、末尾换行和表单开关），AI 无关
    standard-env 标准环境配置（scan/plan/apply/verify）
    contract   独立 API 契约（init/validate/compare/render/profile），不依赖 design 或 bd
    flow       审批流模板（generate/validate/diff/query 等）；变更默认预览并支持回查
    component  标准业务组件（list/check/ensure），按需落盘且绝不覆盖
    template   页面蓝图（extract/validate/search/diff/audit）与领域镜像（mirror，从实现留存源码证据）
    snapshot   生成紧凑项目结构快照，供 AI/MCP 消费，避免逐页读取源码
    scenario   领域场景模板（validate/render/extract/verify/from-spec）：JSON 事实源 → 双轨确定性渲染
    env        旧环境命令，已停用并提示迁移
    task       开始本包任务判定并记录计划（尚未执行）
    route/explain 只读判定技能、基础约束、歧义与能力缺口
    status     读取自身真实执行/校验记录；修改输入后标记 stale
    doctor-host 静态诊断原生 gateway/指令入口，不宣称宿主已加载
    protocol   公开集成协议：describe 能力目录 / request 统一判定与状态（JSON 信封）

  选项:
    --version, -v     输出当前版本号
    --dry-run        对支持预览的命令只展示计划，不实际写入/删除
    --integration <compact|expanded> 安装模式；默认 compact
    --kit-profile <标识> profile 预览或 init/update 绑定
    --profile-base <提交> validate 使用已批准的预设基线
    --changed-from <提交> RobotAdmin validate 扫描合并基线到 HEAD 的改动（整项目、互斥 --pre-commit）
    --hosts <ids>    选中实际宿主，逗号分隔；默认或沿用项目配置
    --mcp / --no-mcp 显式启用或停用所选宿主的原生 MCP 配置
    --keep-reports   clean 命令保留 .wl-skills/reports/（默认一起删除）
    --force          强制执行，跳过同版本检测（忽略已安装状态）
    --domain <name>  mock-clean 指定要清理的业务域（如 sale、mdata）
    --all            component ensure 落盘全部组件；mock-clean 清理全部 mock
    --pre-commit     validate 仅检测 git staged 文件，error 阻断提交，warn 仅提示
    --strict         validate 的 error 和 warn 都导致退出码 1（CI 用）
    --typecheck      validate 额外执行 vue-tsc/tsc --noEmit（K14 类型错误零容忍）
                     类型检查较重，按项目 CI / pre-push 约定执行
    --run-id <id>    关联本次任务与真实 CLI/MCP 执行；状态不会从模型自报推断
    --page-scope <file.json> task 显式声明批量影响页、预期与排除理由
    --page-verifier <script.js> validate 显式运行项目既有逐页验证适配脚本（无 shell）
    --target <path>  task/route/explain 的目标（可重复）；--text 指定任务文本
    --profile <name> standard-env 使用的内置环境 Profile，如 walsin
    --profile-file   standard-env 使用自定义完整五环境 Profile JSON
    --module-name    模块标识；检测到历史冲突时必须明确指定
    --local-api      本地后端地址，默认 http://localhost:10010
    --local-public   本地 public 地址，默认 http://localhost:8002
    --local-mode     本地后端代理范围：all/module/routes
    --local-routes   routes 模式映射，格式 match=rewrite,...
    --confirm        standard-env apply 正式写入确认
    --build          standard-env verify 执行五环境临时构建
    --input <file>   contract validate/render 的输入 JSON；scenario validate/render 的 scenario JSON
    --output <file>  contract init/render 输出路径；scenario render 输出目录 / extract 输出 JSON
    --track <name>   scenario render 指定轨道（codegen/runtime），缺省用 scenario 声明
    --page <dir>     scenario extract 目标页面目录
    --left/--right   contract compare 的前后端契约
    --confirm        contract init/render 确认写入；默认只预览
    --json           validate / contract / template / snapshot 等命令输出机器可读结果
    --components     component 指定组件，逗号分隔；省略时检查源码实际引用
    --plan-hash      component ensure 预览返回的计划哈希
    --path <dir>     template extract/validate 的页面或蓝图路径
    --scene <name>   template extract 的场景名（可选）
    --bundle         template mirror 导出本地依赖源码，供独立领域模板库留存
    --mode <name>    template search 的页面模式
    --component <n>  template search 的组件能力
    --min-quality <n> template search 的最低质量分
    --query <text>   template search 的宽匹配关键词
    --include-blueprint  template search 同时返回完整蓝图（默认仅摘要）
    --left/--right   template diff 的两份 Blueprint 路径
    --limit <n>      snapshot 最多返回页面数（默认 200）
    --help           显示帮助

  示例:
    pnpm exec wl-skills init --hosts codex                  使用已安装执行器初始化薄入口
    pnpm dlx @agile-team/wl-skills-kit update                仅更新有变化的文件
    pnpm dlx @agile-team/wl-skills-kit update --force        强制更新（忽略同版本检测）
    pnpm dlx @agile-team/wl-skills-kit check                 检查本地环境
    pnpm dlx @agile-team/wl-skills-kit diff                  查看当前项目与最新 kit 差异
    pnpm dlx @agile-team/wl-skills-kit validate              检查 src/views 页面文件
    pnpm dlx @agile-team/wl-skills-kit validate --typecheck  含类型检查 K14（CI 用）
    pnpm dlx @agile-team/wl-skills-kit validate-page src/views/mdata/model/demo
    pnpm dlx @agile-team/wl-skills-kit doctor-ui             检查 wl-skills-ui 接入
    pnpm dlx @agile-team/wl-skills-kit component check       检查已引用组件
    pnpm dlx @agile-team/wl-skills-kit component ensure --components c_formModal
    pnpm dlx @agile-team/wl-skills-kit component ensure --all
    pnpm dlx @agile-team/wl-skills-kit component ensure --components c_formModal --confirm --plan-hash <hash>
    pnpm dlx @agile-team/wl-skills-kit export                导出菜单/字典/权限 xlsx
    pnpm dlx @agile-team/wl-skills-kit clean                 清理开发期文件
    pnpm dlx @agile-team/wl-skills-kit clean --keep-reports  保留 reports/中的菜单/字典数据
    pnpm dlx @agile-team/wl-skills-kit clean --dry-run       预览将要清理哪些文件
    pnpm dlx @agile-team/wl-skills-kit mock-clean --domain mdata  清理 mdata 域 mock
    pnpm dlx @agile-team/wl-skills-kit mock-clean --all           清理全部 mock
    pnpm dlx @agile-team/wl-skills-kit mock-clean --all --dry-run 预览将要清理的 mock 文件
    pnpm dlx @agile-team/wl-skills-kit standard-env scan
    pnpm dlx @agile-team/wl-skills-kit standard-env plan --profile walsin
    pnpm dlx @agile-team/wl-skills-kit standard-env apply --profile walsin --confirm
    pnpm dlx @agile-team/wl-skills-kit standard-env verify --profile walsin --build
    pnpm dlx @agile-team/wl-skills-kit contract init --contract-id task --service mdm --resource task --module task --permission-prefix mdm_task
    pnpm dlx @agile-team/wl-skills-kit contract validate --input wl-api-contract.json --strict --json
    pnpm dlx @agile-team/wl-skills-kit contract compare --left frontend-contract.json --right backend-contract.json --strict
    pnpm dlx @agile-team/wl-skills-kit template extract --path src/views/produce/order
    pnpm dlx @agile-team/wl-skills-kit template extract --path src/views/produce/order --confirm --output .wl-skills/templates/blueprints/produce/order/blueprint.json
    pnpm dlx @agile-team/wl-skills-kit template validate --path .wl-skills/templates/blueprints/produce/order/blueprint.json
    pnpm dlx @agile-team/wl-skills-kit template search --domain produce --scene list --min-quality 70 --json
    pnpm dlx @agile-team/wl-skills-kit template audit --path .wl-skills/templates/blueprints/produce/order/blueprint.json --json
    pnpm dlx @agile-team/wl-skills-kit snapshot --json

  保护路径（init / update 不覆盖已存在的）:
    .wl-skills/reports/   AI 生成报告（团队累积数据，存在则跳过）

  清理保护路径（clean 不删除）:
    src/components/    通用组件（被业务页面 import，构建必需）
    src/types/         类型桶文件（构建必需）
  `);
  process.exit(0);
}

/**
 * 递归遍历目录，返回所有文件的相对路径（正斜杠）
 */
function walkDir(dir, baseDir, fileList) {
  fileList = fileList || [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(fullPath, baseDir, fileList);
    } else {
      fileList.push(path.relative(baseDir, fullPath).replace(/\\/g, "/"));
    }
  }
  return fileList;
}

/** 计算文件 md5 */
function fileMd5(fp) {
  return crypto.createHash("md5").update(fs.readFileSync(fp)).digest("hex");
}

/** 计算字符串内容 md5 */
function contentMd5(c) {
  return crypto.createHash("md5").update(c, "utf8").digest("hex");
}

/**
 * 写入文件（自动创建目录）
 * @returns {"created"|"updated"}
 */
function writeFile(destPath, content) {
  const destDir = path.dirname(destPath);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  const exists = fs.existsSync(destPath);
  if (!dryRun) {
    atomicWriteFile(destPath, content);
  }
  return exists ? "updated" : "created";
}

/** 复制文件（自动创建目录） */
function copyFileSafe(srcPath, destPath) {
  const destDir = path.dirname(destPath);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  const exists = fs.existsSync(destPath);
  if (!dryRun) {
    atomicWriteFile(destPath, fs.readFileSync(srcPath));
  }
  return exists ? "updated" : "created";
}

/** 删除文件，并向上清理空父目录 */
function removeFileAndEmptyParents(filePath) {
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  let dir = path.dirname(filePath);
  while (dir !== TARGET_DIR && dir.length > TARGET_DIR.length) {
    try {
      if (fs.readdirSync(dir).length === 0) {
        fs.rmdirSync(dir);
        dir = path.dirname(dir);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

/** 读取 manifest */
function isValidManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return false;
  if (typeof manifest.version !== "string") return false;
  if (!manifest.files || typeof manifest.files !== "object" || Array.isArray(manifest.files)) return false;
  return Object.keys(manifest.files).every((file) => isSafeManagedPath(TARGET_DIR, file));
}

function readManifest() {
  const manifestPath = fs.existsSync(MANIFEST_PATH) ? MANIFEST_PATH : LEGACY_MANIFEST_PATH;
  if (fs.existsSync(manifestPath)) {
    try {
      assertProjectOwnership(TARGET_DIR, path.relative(TARGET_DIR, manifestPath));
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (!isValidManifest(manifest)) {
        throw new Error("manifest 结构或受管路径无效");
      }
      if (manifestPath === LEGACY_MANIFEST_PATH) consumedLegacyHash = fileMd5(manifestPath);
      return manifest;
    } catch (error) {
      console.warn(`  ⚠ ${MANIFEST_NAME} 无效，已停止按旧清单操作：${error.message}`);
      return null;
    }
  }
  return null;
}

/** 写入 manifest */
function writeManifest(data) {
  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  atomicWriteFile(MANIFEST_PATH, JSON.stringify(data, null, 2));
}

function ensureGitIgnoreEntry(root, entry) {
  const gitignorePath = path.join(root, ".gitignore");
  const existing = fs.existsSync(gitignorePath)
    ? fs.readFileSync(gitignorePath, "utf8")
    : "";
  const lines = existing.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes(entry)) return false;
  const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
  fs.appendFileSync(gitignorePath, prefix + entry + "\n", "utf8");
  return true;
}

function ensureLocalSyncConfig(root) {
  const localPath = path.join(root, LOCAL_SYNC_CONFIG);
  const examplePath = path.join(FILES_DIR, EXAMPLE_SYNC_CONFIG);
  ensureGitIgnoreEntry(root, LOCAL_SYNC_CONFIG);
  if (!shouldCreateLocalSyncConfig(root)) return "preserved";
  if (!fs.existsSync(examplePath)) throw new Error("缺少同步配置模板: " + examplePath);
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.copyFileSync(examplePath, localPath);
  return "created";
}

function shouldCreateLocalSyncConfig(root) {
  return ![LOCAL_SYNC_CONFIG, ".wl-skills/skills/sync/env.local.json"]
    .some(relative => fs.lstatSync(path.join(root, relative), { throwIfNoEntry: false }));
}

// 受保护路径（clean 不删除）
const PROTECTED_PREFIXES = ["src/components/", "src/types/", ".wl-skills/src/components/", ".wl-skills/src/types/"];
function isProtected(relPath) {
  return PROTECTED_PREFIXES.some((p) => relPath.startsWith(p));
}

// reports/ 中的 AI 生成报告：init/update 遇到已存在不覆盖（团队累积数据）
function isReportFile(relPath) {
  return (relPath.startsWith(".wl-skills/reports/") || relPath.startsWith(".github/reports/")) && relPath.endsWith(".md");
}

// ─── 编辑器配置生成（规则薄壳 + 原生 Skill 发现适配器）──────────────────

function getEditorConfigs(raw) {
  // init、update 与独立 diff 共用生成入口，失败必须停止，不能以空集规划残留清理。
  loadInstallEngines();
  return buildEditorConfigs(FILES_DIR, raw, currentPolicy());
}

// ─── 命令: init / update ────────────────────────────────────────────────

function printInstallHeader(label) {
  console.log("");
  console.log(`  wl-skills-kit v${PKG.version}  [${label}]`);
  console.log("  目标目录: " + TARGET_DIR);
  if (dryRun) console.log("  模式: --dry-run（预览）");
  if (force) console.log("  模式: --force（强制执行）");
  console.log("");
}

function installInfrastructurePlan(policy, manifest, cleaning = false) {
  const template = path.join(FILES_DIR, "eslint.config.wl-skills.cjs");
  const content = fs.existsSync(template) ? fs.readFileSync(template, "utf8") : null;
  return planInstallInfrastructure(TARGET_DIR, policy, manifest, content, cleaning);
}

function reportInstallInfrastructure(row) {
  if (row.action === "preserve") console.warn(`    保留 ${row.path}：${row.reason}`);
  else console.log(`    ${dryRun ? "计划" : "已"}${row.action === "remove" || row.retirement ? "清理 Kit 配置" : "写入 Kit 配置"} ${row.path}`);
}

function applyInfrastructure(items, onAction, beforeWrite) {
  applyInstallInfrastructure(items, { root: TARGET_DIR, dryRun, write: writeFile, remove: fs.unlinkSync,
    beforeWrite, report: (row) => { reportInstallInfrastructure(row); onAction?.(row); },
  });
}

function installedGatewaysReady(oldManifest, policy) {
  const gatewayHash = contentMd5(taskGateway(policy.kitProfile.id));
  return require("../lib/host-profiles.cjs").gatewayInstallPaths(PKG.name, policy).every((rel) => {
    const full = path.join(TARGET_DIR, rel);
    try {
      return fs.lstatSync(full).isFile() && !fs.lstatSync(full).isSymbolicLink()
        && manifestInstalledHash(oldManifest, rel) === gatewayHash && contentMd5(fs.readFileSync(full, "utf8")) === gatewayHash;
    } catch { return false; }
  });
}

function installationRunner(profileId) {
  return profileId === "robot-admin" ? "bun run wl-skills" : "pnpm dlx @agile-team/wl-skills-kit@latest";
}

function resolveInstallMode(oldManifest, incremental, label, mcpPlan, currentMcpLayout, infrastructure) {
  if (!oldManifest || force) return { incremental: Boolean(oldManifest) || incremental, skip: false };
  const policy = currentPolicy(oldManifest);
  const mcpReady = currentMcpLayout && mcpPlan.files.every((item) => item.action === "none");
  const infrastructureReady = !infrastructureTargets(infrastructure).length
    && JSON.stringify(infrastructureRecords(infrastructure)) === JSON.stringify(oldManifest.managedInfrastructure || {});
  if (infrastructureReady && currentInstallState(oldManifest, policy, mcpReady)) {
    console.log(`  ✔ 当前项目已安装 v${PKG.version}，无需重复操作`);
    console.log(`    如需强制重装：${installationRunner(policy.kitProfile.id)} ${label} --force\n`);
    infrastructure.filter(row => row.action === "preserve").forEach(reportInstallInfrastructure);
    return { incremental, skip: true };
  }
  if (incremental) return { incremental, skip: false };
  console.log(`  ℹ 检测到已安装 v${oldManifest.version}，自动切换为增量更新模式\n`);
  return { incremental: true, skip: false };
}

function currentInstallState(manifest, policy, mcpReady) {
  return manifest.version === PKG.version && manifest.managedBlocks && installedGatewaysReady(manifest, policy) && mcpReady
    && JSON.stringify(effectiveInstallation(manifest.integration)) === JSON.stringify(effectiveInstallation(policy));
}

function effectiveInstallation(policy) {
  if (!policy) return null;
  const { schemaVersion, integration, hosts, gatewayRoots, entryFiles, mcp, kitProfile } = policy;
  return { schemaVersion, integration, hosts, gatewayRoots, entryFiles, mcp, kitProfile };
}

function hasNativeMcpLayout(manifest) {
  return manifest?.managedMcp?.layoutVersion === 1;
}

function updateInstallCounter(stats, action) {
  stats[action] = (stats[action] || 0) + 1;
}

function manifestInstalledHash(manifest, relPath) {
  const owned = manifest?.files?.[relPath];
  if (typeof owned === "string") return owned;
  return owned?.installedHash || owned?.sourceHash || null;
}

function projectHasBusinessMockFiles() {
  const mockDir = path.join(TARGET_DIR, "mock");
  if (!fs.existsSync(mockDir)) return false;
  return walkDir(mockDir, mockDir).some((relPath) => {
    const name = path.basename(relPath);
    return /\.(?:ts|js)$/.test(name) && !name.startsWith("_");
  });
}

function shouldIncludeStaticFile(relPath, validationConfig) {
  const policy = currentPolicy();
  if (isSharedProjectConfigSource(relPath)) return false;
  if (policy.integration === "compact") return false;
  if (relPath === ".github/copilot-instructions.md") return false;
  if (relPath !== "mock/_utils.ts") return true;
  if (validationConfig.mockPolicy === "required") return true;
  if (validationConfig.mockPolicy === "disabled") return false;
  return projectHasBusinessMockFiles();
}

const { DELIVERY_PROFILE_RESOURCE: DELIVERY_PROFILE_RELATIVE } = require("../lib/api-contract");
const PROJECT_GUIDE_OVERRIDES = new Set([".wl-skills/standards/index.md", ".wl-skills/skills/_pipeline.md"]);

function isInstallPreserved(relPath, dest, oldManifest) {
  const projectOwned = relPath === DELIVERY_PROFILE_RELATIVE || isReportFile(relPath);
  return fs.existsSync(dest) && (projectOwned || isProjectGuideOverride(relPath, oldManifest));
}

function isProjectGuideOverride(relPath, oldManifest) {
  return PROJECT_GUIDE_OVERRIDES.has(relPath) && isLocallyModifiedManagedFile(relPath, oldManifest || {})
    && fileMd5(path.join(TARGET_DIR, relPath)) !== fileMd5(path.join(FILES_DIR, relPath));
}

function preserveCustomizedDeliveryProfile(relPath, dest, context) {
  if (relPath !== DELIVERY_PROFILE_RELATIVE || !fs.existsSync(dest)) return false;
  context.manifest.files[relPath] = fileMd5(dest);
  updateInstallCounter(context.stats, "preserved");
  if (dryRun) console.log(`  保留  ${relPath}  (项目交付 Profile 始终优先)`);
  return true;
}

function sharedMarkdownConflict(oldManifest, relPath, dest, desiredHash) {
  const current = extractBlock(fs.readFileSync(dest, "utf8"));
  const baseline = oldManifest?.managedBlocks?.[relPath];
  if (!baseline || !current || contentMd5(current) === baseline) return null;
  return { relPath, dest, currentHash: contentMd5(current), installedHash: baseline, desiredHash };
}

function findInstallConflict(oldManifest, relPath, desiredHash, sharedSourceRelPath) {
  const dest = path.join(TARGET_DIR, relPath);
  if (!fs.existsSync(dest) || isInstallPreserved(relPath, dest, oldManifest)) return null;
  if (sharedSourceRelPath || isSharedProjectConfig(relPath) || !fs.statSync(dest).isFile()) return null;
  if (isSharedMarkdown(relPath)) return sharedMarkdownConflict(oldManifest, relPath, dest, desiredHash);
  const installedHash = manifestInstalledHash(oldManifest, relPath);
  const currentHash = fileMd5(dest);
  if (!installedHash || currentHash === desiredHash || currentHash === installedHash) return null;
  return { relPath, dest, currentHash, installedHash, desiredHash };
}

function collectInstallConflicts(oldManifest, validationConfig, editorConfigs) {
  const conflicts = [];
  const inspect = (relPath, desiredHash, sharedSourceRelPath = "") => {
    const conflict = findInstallConflict(oldManifest, relPath, desiredHash, sharedSourceRelPath);
    if (conflict) conflicts.push(conflict);
  };

  for (const relPath of installStaticPaths()) {
    if (relPath === "eslint.config.wl-skills.cjs") continue;
    if (!shouldIncludeStaticFile(relPath, validationConfig)) continue;
    const targetRelPath = resolveSharedProjectConfigTarget(TARGET_DIR, relPath);
    inspect(
      targetRelPath,
      fileMd5(installStaticSource(relPath)),
      isSharedProjectConfigSource(relPath) ? relPath : "",
    );
  }
  for (const [relPath, content] of editorConfigs) inspect(relPath, contentMd5(content));
  return conflicts;
}

function installBackupId() {
  return new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
}

function backupInstallConflict(context, relPath, dest) {
  if (!context.conflictPaths.has(relPath) || context.backedUp.has(relPath)) return;
  const backup = path.join(
    TARGET_DIR,
    ".wl-skills",
    ".state",
    "backups",
    context.backupId,
    relPath,
  );
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(dest, backup);
  context.backedUp.add(relPath);
  updateInstallCounter(context.stats, "backups");
}

function printInstallConflicts(conflicts) {
  console.error(`  ✖ 检测到 ${conflicts.length} 个本地改动，已停止且未写入任何文件：`);
  for (const item of conflicts.slice(0, 40)) console.error(`    - ${item.relPath}`);
  if (conflicts.length > 40) console.error(`    ... 还有 ${conflicts.length - 40} 项`);
  console.error("  请先审阅/迁移本地改动；确认可覆盖时显式追加 --force（覆盖前自动备份）。\n");
}

function preserveInstalledReport(relPath, dest, stats) {
  if (!isReportFile(relPath) || !fs.existsSync(dest)) return false;
  updateInstallCounter(stats, "preserved");
  if (dryRun) console.log(`  保留  ${relPath}  (reports/ 已存在)`);
  return true;
}

function preserveUnchangedFile(context, dest, srcHash) {
  if (!context.incremental || !fs.existsSync(dest)) return false;
  if (srcHash !== fileMd5(dest)) return false;
  updateInstallCounter(context.stats, "unchanged");
  return true;
}

function prepareStaticInstall(relPath, context) {
  if (relPath === "eslint.config.wl-skills.cjs") return;
  if (!shouldIncludeStaticFile(relPath, context.validationConfig)) return;
  const src = installStaticSource(relPath);
  const targetRelPath = resolveSharedProjectConfigTarget(TARGET_DIR, relPath);
  const dest = path.join(TARGET_DIR, targetRelPath);
  if (fs.existsSync(dest) && !fs.statSync(dest).isFile()) {
    updateInstallCounter(context.stats, "preserved");
    return;
  }
  return { src, dest, targetRelPath };
}

function installStaticFile(relPath, context) {
  const prepared = prepareStaticInstall(relPath, context);
  if (!prepared) return;
  const { src, dest, targetRelPath } = prepared;
  if (isSharedProjectConfigSource(relPath) && installSharedProjectConfig(relPath, targetRelPath, src, dest, context)) {
    return;
  }
  if (isSharedMarkdown(targetRelPath)) {
    installMarkdown(targetRelPath, fs.readFileSync(src, "utf8"), context);
    return;
  }
  installOrdinaryStatic(relPath, prepared, context);
}

function installOrdinaryStatic(relPath, { src, dest, targetRelPath }, context) {
  const srcHash = fileMd5(src);
  if (preserveUnownedFile(targetRelPath, srcHash, context)) return;
  if (isProjectGuideOverride(targetRelPath, context.oldManifest)) {
    retainProjectGuide(context, targetRelPath);
    return;
  }
  context.manifest.files[targetRelPath] = srcHash;
  if (preserveCustomizedDeliveryProfile(targetRelPath, dest, context)) return;
  if (preserveInstalledReport(relPath, dest, context.stats)) {
    context.manifest.files[targetRelPath] = fileMd5(dest);
    return;
  }
  if (preserveUnchangedFile(context, dest, srcHash)) return;
  if (!dryRun) {
    backupInstallConflict(context, relPath, dest);
    updateInstallCounter(context.stats, copyFileSafe(src, dest));
    return;
  }
  const action = fs.existsSync(dest) ? "updated" : "created";
  console.log(`  ${action === "updated" ? "覆盖" : "新增"}  ${relPath}`);
  updateInstallCounter(context.stats, action);
}

function sharedOwnership(context, rel) {
  return context.oldManifest?.managedJson?.[rel];
}

function recordSharedPlan(context, rel, plan) {
  if (plan.ownership.units.length || plan.ownership.instructions.length) {
    context.manifest.managedJson[rel] = plan.ownership;
    context.manifest.files[rel] = contentMd5(plan.content);
  } else context.manifest.references[rel] = "project-owned";
}

function preserveSharedConfig(context, rel, error) {
  updateInstallCounter(context.stats, "preserved");
  console.warn(`  ⚠ 保留 ${rel}：共享项目配置不是可安全合并的 JSON/JSONC（${error.message}）`);
  const previous = sharedOwnership(context, rel);
  if (previous) {
    context.manifest.managedJson[rel] = previous;
    context.manifest.files[rel] = context.oldManifest.files[rel];
  }
}

function installSharedProjectConfig(sourceRelPath, targetRelPath, src, dest, context) {
  const exists = fs.existsSync(dest);
  let plan;
  try {
    plan = planManagedSharedConfig(sourceRelPath, src, dest, sharedOwnership(context, targetRelPath));
  } catch (error) {
    preserveSharedConfig(context, targetRelPath, error);
    return true;
  }
  recordSharedPlan(context, targetRelPath, plan);
  if (exists && contentMd5(plan.content) === fileMd5(dest)) {
    updateInstallCounter(context.stats, "unchanged");
    return true;
  }
  if (!dryRun) updateInstallCounter(context.stats, writeFile(dest, plan.content));
  else {
    console.log(`  ${exists ? "合并" : "新增"}  ${targetRelPath}  (保留注释及其他项目配置)`);
    updateInstallCounter(context.stats, exists ? "updated" : "created");
  }
  return true;
}

function installStaticFiles(context) {
  if (dryRun) console.log("  [Step 1] files/ 静态文件:\n");
  for (const relPath of installStaticPaths()) {
    installStaticFile(relPath, context);
  }
}

function preserveUnownedFile(relPath, desiredHash, context) {
  const dest = path.join(TARGET_DIR, relPath);
  if (!fs.existsSync(dest) || manifestInstalledHash(context.oldManifest, relPath)) return false;
  context.manifest.references[relPath] = fs.statSync(dest).isFile() && fileMd5(dest) === desiredHash ? "identical" : "project-owned";
  updateInstallCounter(context.stats, "preserved");
  return true;
}

function markdownBaseline(context, rel) {
  return context.oldManifest?.managedBlocks?.[rel];
}

function preserveMarkdown(context, rel, reason) {
  context.manifest.references[rel] = reason;
  const oldHash = manifestInstalledHash(context.oldManifest, rel);
  const baseline = markdownBaseline(context, rel);
  if (oldHash) context.manifest.files[rel] = oldHash;
  if (baseline) context.manifest.managedBlocks[rel] = baseline;
  if (context.oldManifest?.blockAffixes?.[rel]) context.manifest.blockAffixes[rel] = context.oldManifest.blockAffixes[rel];
  updateInstallCounter(context.stats, "preserved");
}

function unownedMarkdownReason(existing, content, context, rel) {
  if (!validMarkers(existing)) return "malformed-block";
  const current = extractBlock(existing);
  if (markdownBaseline(context, rel)) return "";
  if (current) return current === managedBlock(content) ? "identical" : "unowned-block";
  if (!manifestInstalledHash(context.oldManifest, rel) && existing === content) return "identical";
  return "";
}

function installMarkdown(relPath, content, context) {
  const dest = path.join(TARGET_DIR, relPath);
  const existing = fs.existsSync(dest) ? fs.readFileSync(dest, "utf8") : "";
  const reason = unownedMarkdownReason(existing, content, context, relPath);
  if (reason) return preserveMarkdown(context, relPath, reason);
  const plan = planBlock(existing, content, manifestInstalledHash(context.oldManifest, relPath), context.oldManifest?.blockAffixes?.[relPath]);
  if (fs.existsSync(dest) && !manifestInstalledHash(context.oldManifest, relPath)) plan.affixes.keepFile = true;
  const updated = plan.content;
  context.manifest.blockAffixes[relPath] = plan.affixes;
  context.manifest.managedBlocks[relPath] = contentMd5(managedBlock(content));
  context.manifest.files[relPath] = contentMd5(updated);
  if (existing === updated) return updateInstallCounter(context.stats, "unchanged");
  if (!dryRun) {
    backupInstallConflict(context, relPath, dest);
    updateInstallCounter(context.stats, writeFile(dest, updated));
  } else {
    console.log(`  托管区块  ${relPath}`);
    updateInstallCounter(context.stats, existing ? "updated" : "created");
  }
}

function isExistingDirectory(dest) {
  return fs.existsSync(dest) && !fs.statSync(dest).isFile();
}

function preserveMigratedBlock(relPath, dest, context) {
  // 存量迁移保留的用户修改内容：以全新内容哈希登记所有权（磁盘与登记不一致 →
  // 后续 update 冲突停止、clean 保留），不覆盖磁盘内容。
  context.manifest.files[relPath] = context.migratedFreshHash || fileMd5(dest);
  updateInstallCounter(context.stats, "preserved");
}

function writeEditorConfigFile(relPath, content, dest, hash, context) {
  if (!dryRun) {
    backupInstallConflict(context, relPath, dest);
    updateInstallCounter(context.stats, writeFile(dest, content));
    return;
  }
  const action = fs.existsSync(dest) ? "updated" : "created";
  console.log(`  ${action === "updated" ? "覆盖" : "新增"}  [编辑器] ${relPath}`);
  updateInstallCounter(context.stats, action);
}

function installEditorConfig(entry, context) {
  const [relPath, content] = entry;
  const dest = path.join(TARGET_DIR, relPath);
  if (isExistingDirectory(dest)) return updateInstallCounter(context.stats, "preserved");
  if (context.migratedPreserved && context.migratedPreserved.has(relPath)) return preserveMigratedBlock(relPath, dest, context);
  if (isSharedMarkdown(relPath)) return installMarkdown(relPath, content, context);
  const hash = contentMd5(content);
  if (preserveUnownedFile(relPath, hash, context)) return;
  context.manifest.files[relPath] = hash;
  if (context.incremental && fs.existsSync(dest) && hash === fileMd5(dest)) {
    updateInstallCounter(context.stats, "unchanged");
    return;
  }
  writeEditorConfigFile(relPath, content, dest, hash, context);
}

function removeLegacyFile(filePath, label) {
  if (dryRun) console.log(`  迁移清理  ${label}`);
  else removeFileAndEmptyParents(filePath);
}

function keepProjectFact(context, relPath) {
  if (isProjectGuideOverride(relPath, context.oldManifest)) {
    retainProjectGuide(context, relPath);
    return true;
  }
  if (!relPath.startsWith(".wl-skills/contracts/") && !isReportFile(relPath) && !/env\.local\.json$/.test(relPath)) return false;
  context.manifest.references[relPath] = "project-owned";
  return true;
}

function retainProjectGuide(context, relPath) {
  context.manifest.references[relPath] = "project-owned";
  updateInstallCounter(context.stats, "preserved");
  if (dryRun) console.log(`  保留  ${relPath}  (项目已修改的导航/流程文档)`);
}

function retireSharedContribution(context, oldManifest, relPath) {
  const owned = ["managedJson", "managedBlocks"].some(key => oldManifest[key]?.[relPath]);
  if (!owned) return false;
  if (dryRun) { console.log(`  清理本包区块  ${relPath}`); return true; }
  const customized = oldManifest.managedBlocks?.[relPath] && isLocallyModifiedManagedFile(relPath, oldManifest);
  const action = customized ? "preserved" : removeOneManagedFile(relPath, oldManifest);
  updateInstallCounter(context.stats, action === "removed" ? "removed" : "preserved");
  if (action === "preserved") {
    retainContribution(context, oldManifest, relPath);
  }
  return true;
}

function retainContribution(context, oldManifest, relPath) {
  context.manifest.files[relPath] = oldManifest.files[relPath];
  for (const key of ["managedBlocks", "managedJson", "blockAffixes"]) {
    if (oldManifest[key]?.[relPath]) context.manifest[key][relPath] = oldManifest[key][relPath];
  }
}

function cleanupStaleManagedFile(context, oldManifest, relPath) {
  if (skipStaleCleanup(context, oldManifest, relPath)) return;
  const fullPath = path.join(TARGET_DIR, relPath);
  if (!fs.existsSync(fullPath)) return;
  if (!fs.statSync(fullPath).isFile()) {
    context.manifest.references[relPath] = "path-type-changed";
    updateInstallCounter(context.stats, "preserved");
    return;
  }
  // Contracts, reports and local settings are project facts, including unchanged
  // defaults adopted by the project. Retiring package copies must not erase them.
  if (keepProjectFact(context, relPath)) return;
  if (retireSharedContribution(context, oldManifest, relPath)) return;
  if (shouldKeepManagedFile(relPath)) {
    updateInstallCounter(context.stats, "preserved");
    return;
  }
  const installedHash = manifestInstalledHash(oldManifest, relPath);
  if (fileMd5(fullPath) !== installedHash) {
    updateInstallCounter(context.stats, "preserved");
    if (dryRun) console.log(`  保留  ${relPath}  (已被本地修改或所有权不明)`);
    return;
  }
  if (dryRun) console.log(`  清理  ${relPath}  (旧版受管文件)`);
  else removeLegacyFile(fullPath, relPath);
  updateInstallCounter(context.stats, "removed");
}

function skipStaleCleanup(context, manifest, rel) {
  return context.manifest.files[rel] || context.manifest.references[rel] === "project-owned" ||
    Boolean(manifest.managedMcp?.records?.[rel]) && !manifest.managedJson?.[rel];
}

function cleanupStaleManagedFiles(context, oldManifest) {
  if (!context.incremental || !oldManifest?.files) return;
  if (dryRun) console.log("\n  [Step 3] 旧版受管文件检查（仅清理本包拥有且未修改的文件）:\n");
  for (const relPath of Object.keys(oldManifest.files)) {
    cleanupStaleManagedFile(context, oldManifest, relPath);
  }
}

function projectHasUiPackage() {
  const packagePath = path.join(TARGET_DIR, "package.json");
  if (!fs.existsSync(packagePath)) return false;
  try {
    const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    return Boolean(deps["@agile-team/wl-skills-ui"] || deps["@agile-team/wk-skills-ui"]);
  } catch {
    return false;
  }
}

function printOptionalInstallStats(context, oldManifest) {
  const { stats, incremental } = context;
  if (incremental) console.log(`    未变: ${stats.unchanged} 个文件`);
  if (stats.preserved > 0) {
    console.log(`    保留: ${stats.preserved} 个本地/共享文件（未覆盖）`);
  }
  if (stats.removed > 0) console.log(`    清理: ${stats.removed} 个未修改的旧版受管文件`);
  if (stats.backups > 0) {
    console.log(`    备份: ${stats.backups} 个冲突文件 → .wl-skills/.state/backups/${context.backupId}/`);
  }
  if (incremental && oldManifest && oldManifest.version !== PKG.version) {
    console.log(`    版本: ${oldManifest.version} → ${PKG.version}`);
  }
  if (!incremental) console.log(`    总计: ${stats.created + stats.updated} 个文件`);
}

function printInstallStats(context, oldManifest) {
  const { stats, incremental } = context;
  if (dryRun) return printDryRunInstallStats(stats, incremental);
  console.log("  ✔ 完成!");
  console.log(`    新增: ${stats.created} 个文件`);
  console.log(`    ${incremental ? "更新" : "覆盖"}: ${stats.updated} 个文件`);
  printOptionalInstallStats(context, oldManifest);
}

function printDryRunInstallStats(stats, incremental) {
  const total = stats.created + stats.updated + stats.unchanged;
  console.log("");
  if (!incremental) {
    console.log(`  共 ${total} 个文件（未实际写入）`);
    return;
  }
  console.log(`  共 ${total} 个文件（新增 ${stats.created}，变更 ${stats.updated}，未变 ${stats.unchanged}）（未实际写入）`);
}

function printInstallBridge(hasUiPackage) {
  console.log("");
  console.log(
    hasUiPackage
      ? "  ℹ 检测到 @agile-team/wl-skills-ui：两包独立分工，可组合触发 UI 风格对齐流程。"
      : "  ℹ 可选桥接：如需统一 UI 风格/老项目化妆层，可安装 @agile-team/wl-skills-ui。",
  );
  console.log("  ℹ 规范插件：建议执行 pnpm dlx @robot-admin/git-standards init 接入代码质量与提交规范。\n");
}

function getInstallEditorConfigs(legacyMigrationPlanned = false) {
  return getEditorConfigs("").map(([rel, content]) => {
    if (rel === ".clinerules") {
      // 新装默认目录形态；已存在文件时维持原口径（共享区块合并）。
      // 例外：本包已登记的单文件将做存量目录化迁移（见 migrateLegacyClinerulesFile），
      // 此时目标直接切换为目录形态，与迁移步骤配合。
      const exists = fs.existsSync(path.join(TARGET_DIR, rel));
      const isDir = exists && fs.statSync(path.join(TARGET_DIR, rel)).isDirectory();
      if (legacyMigrationPlanned || !exists || isDir) {
        return [".clinerules/wl-skills-kit.md", content];
      }
    }
    return [rel, content];
  });
}

function planLegacyClinerulesMigration(oldManifest) {
  if (currentPolicy(oldManifest).integration === "compact" || currentPolicy(oldManifest).kitProfile.id !== "wl-jh") return false;
  const legacy = path.join(TARGET_DIR, ".clinerules");
  if (!fs.existsSync(legacy) || fs.statSync(legacy).isDirectory()) return false;
  return Boolean(oldManifest?.files?.[".clinerules"]);
}

function applyLegacyClinerulesMigration(legacy, raw, foreign, block, userModified, backupPath) {
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  fs.copyFileSync(legacy, backupPath);
  fs.unlinkSync(legacy);
  fs.mkdirSync(legacy, { recursive: true });
  if (foreign.trim() !== "") fs.writeFileSync(path.join(legacy, "migrated-legacy-content.md"), foreign);
  if (block && userModified) fs.writeFileSync(path.join(legacy, "wl-skills-kit.md"), `${block}\n`);
}

function rollbackLegacyClinerules(legacy, raw) {
  try {
    if (fs.existsSync(legacy) && fs.statSync(legacy).isDirectory()) fs.rmSync(legacy, { recursive: true, force: true });
    fs.writeFileSync(legacy, raw);
  } catch {
    // 尽力恢复失败时字节级备份仍在 backups 目录；向上抛出由调用方终止安装
  }
}

// 存量迁移：本包登记过的单文件 .clinerules 目录化。
// 1) 字节级备份原文件到 .wl-skills/.state/backups/<backupId>/；
// 2) 结构转换：外来内容逐字节保留至 migrated-legacy-content.md；用户修改过的本包区块原样写入 wl-skills-kit.md；
// 3) 任一步失败整体回滚（恢复原单文件字节内容），非零退出；
// 4) 所有权登记使用「本次应安装的全新内容」哈希：磁盘用户内容与登记不一致 →
//    后续正常 update 按本地改动冲突停止（零写入），clean 保留该文件。
// 外来（未登记）单文件不迁移，维持共享区块合并口径。
function migrateLegacyClinerulesFile(context) {
  if (!context.legacyMigrationPlanned) return;
  const legacy = path.join(TARGET_DIR, ".clinerules");
  const installedHash = context.oldManifest?.files?.[".clinerules"];
  const raw = fs.readFileSync(legacy, "utf8");
  if (dryRun) {
    console.log("  迁移  .clinerules（本包登记的单文件 → 目录形态；执行前生成字节级备份）");
    return;
  }
  const { extractBlock, removeBlock } = require("../lib/managed-markdown");
  const block = extractBlock(raw);
  const foreign = removeBlock(raw);
  const userModified = contentMd5(raw) !== installedHash;
  const backupPath = path.join(TARGET_DIR, ".wl-skills", ".state", "backups", context.backupId, "clinerules.original.md");
  try {
    applyLegacyClinerulesMigration(legacy, raw, foreign, block, userModified, backupPath);
  } catch (error) {
    rollbackLegacyClinerules(legacy, raw);
    throw new Error(`存量 .clinerules 迁移失败，已回滚原文件：${error.message}（字节级备份：.wl-skills/.state/backups/${context.backupId}/clinerules.original.md）`);
  }
  if (userModified) {
    context.migratedPreserved = new Set([".clinerules/wl-skills-kit.md"]);
    const freshEntry = context.editorConfigs.find(([rel]) => rel === ".clinerules/wl-skills-kit.md");
    context.migratedFreshHash = freshEntry ? contentMd5(freshEntry[1]) : null;
  }
  context.migrationCommitted = { legacy, raw };
  updateInstallCounter(context.stats, "backups");
  console.log(`    迁移: .clinerules 单文件 → 目录形态（字节级备份：.wl-skills/.state/backups/${context.backupId}/clinerules.original.md）${foreign.trim() !== "" ? "；非本包内容逐字节保留于 migrated-legacy-content.md" : ""}`);
}

function stopForInstallConflicts(conflicts) {
  if (conflicts.length === 0 || force) return false;
  printInstallConflicts(conflicts);
  process.exitCode = 2;
  return true;
}

function assertInstallFile(relPath, allowClinerulesParentFile = false) {
  const full = assertProjectOwnership(TARGET_DIR, relPath);
  let current = path.dirname(full);
  let parentIsLegacyClinerules = false;
  while (current !== TARGET_DIR) {
    if (fs.existsSync(current) && !fs.statSync(current).isDirectory()) {
      // 存量迁移场景：.clinerules 单文件将由 Step 0 目录化后再写入子文件
      if (allowClinerulesParentFile && current === path.join(TARGET_DIR, ".clinerules")) {
        parentIsLegacyClinerules = true;
        break;
      }
      throw new Error(`${relPath} 的父路径不是目录：${path.relative(TARGET_DIR, current)}`);
    }
    current = path.dirname(current);
  }
  if (parentIsLegacyClinerules) return;
  if (fs.existsSync(full) && !fs.lstatSync(full).isFile()) throw new Error(`${relPath} 不是普通文件，未写入`);
}

function assertManagedProjectPaths(files) {
  for (const file of new Set(files)) assertProjectOwnership(TARGET_DIR, file);
}

function installWritePaths(validationConfig, editorConfigs, mcpPlan, infrastructure) {
  const staticPaths = installStaticPaths()
    .filter((rel) => shouldIncludeStaticFile(rel, validationConfig))
    .map((rel) => resolveSharedProjectConfigTarget(TARGET_DIR, rel));
  const policy = currentPolicy();
  const paths = [...staticPaths, ...editorConfigs.map(([rel]) => rel), ...mcpPlan.files.map((item) => item.path),
    ...infrastructureTargets(infrastructure), MANIFEST_NAME, ".wl-skills/state/.gitignore", path.relative(TARGET_DIR, policy.configPath)];
  if (consumedLegacyHash) paths.push(".wl-skills-manifest.json");
  if (policy.kitProfile.id === "wl-jh" && policy.mcp) {
    paths.push(".gitignore");
    if (shouldCreateLocalSyncConfig(TARGET_DIR)) paths.push(LOCAL_SYNC_CONFIG);
  }
  return paths;
}

function preflightInstallPaths(paths, legacyMigrationPlanned) {
  try {
    for (const rel of paths) assertInstallFile(rel, legacyMigrationPlanned);
    assertManagedProjectPaths([".wl-skills/.state/backups"]);
    return true;
  } catch (error) {
    console.error(`  ✖ 安装预检失败，未写入任何文件：${error.message}`);
    process.exitCode = 2;
    return false;
  }
}

function runInstall(incremental) {
  const label = incremental ? "update" : "init";
  printInstallHeader(label);
  if (!fs.existsSync(FILES_DIR)) {
    console.error("  ✖ files/ 目录不存在，包可能已损坏");
    process.exit(1);
  }
  const previousManifest = readManifest();
  assertManagedProjectPaths(Object.keys(previousManifest?.files || {}));
  const currentMcpLayout = hasNativeMcpLayout(previousManifest);
  const oldManifest = prepareMcpManifest(TARGET_DIR, previousManifest);
  installationPolicy = currentPolicy(oldManifest);
  printInstallBinding(installBindingPlan);
  const mcpPlan = planMcpInstall(TARGET_DIR, installationPolicy, oldManifest);
  const infrastructure = installInfrastructurePlan(installationPolicy, oldManifest);
  const mode = resolveInstallMode(oldManifest, incremental, label, mcpPlan, currentMcpLayout, infrastructure);
  if (mode.skip) return;
  const legacyMigrationPlanned = planLegacyClinerulesMigration(oldManifest);
  const validationConfig = loadValidationConfig(TARGET_DIR);
  const editorConfigs = getInstallEditorConfigs(legacyMigrationPlanned);
  const writePaths = installWritePaths(validationConfig, editorConfigs, mcpPlan, infrastructure);
  if (!preflightInstallPaths(writePaths, legacyMigrationPlanned)) return;
  const conflicts = collectInstallConflicts(oldManifest, validationConfig, editorConfigs);
  if (stopForInstallConflicts(conflicts)) return;
  const context = {
    incremental: mode.incremental,
    manifest: { version: PKG.version, kitProfile: installationPolicy.kitProfile, integration: installationPolicy, files: {}, managedBlocks: {}, blockAffixes: {}, managedJson: {}, managedMcp: { layoutVersion: 1, records: {} }, managedInfrastructure: infrastructureRecords(infrastructure), references: {} },
    stats: { created: 0, updated: 0, unchanged: 0, preserved: 0, removed: 0, backups: 0 },
    oldManifest,
    mcpPlan,
    infrastructure,
    writePaths,
    validationConfig,
    editorConfigs,
    legacyMigrationPlanned,
    migratedPreserved: new Set(),
    conflictPaths: new Set(conflicts.map((item) => item.relPath)),
    backedUp: new Set(),
    backupId: installBackupId(),
  };

  commitInstall(context, oldManifest);
  finishInstallReport(context, oldManifest);
}

function commitInstall(context, oldManifest) {
  // 冲突检查完成后才开始写入。后续步骤失败时恢复受管文件和旧布局。
  const paths = [...Object.keys(context.oldManifest?.files || {}), ...context.writePaths];
  const transaction = dryRun ? null : snapshotInstall(paths, context.infrastructure);
  try {
    applyInfrastructure(context.infrastructure, (row) => {
      const action = { preserve: "preserved", remove: "removed" }[row.action]
        || (row.retirement ? "removed" : row.before === null ? "created" : "updated");
      updateInstallCounter(context.stats, action);
    }, transaction?.beforeWrite);
    applyInstallSteps(context, oldManifest);
  } catch (error) {
    if (context.migrationCommitted) rollbackLegacyClinerules(context.migrationCommitted.legacy, context.migrationCommitted.raw);
    transaction?.restore();
    throw error;
  }
}

function finishInstallReport(context, oldManifest) {
  reportInstallationBinding();
  printInstallStats(context, oldManifest);
  if (installationPolicy.kitProfile.id === "wl-jh") printInstallBridge(projectHasUiPackage());
}

function applyInstallSteps(context, oldManifest) {
  // ── Step 0: 存量 .clinerules 单文件目录化迁移（本包已登记所有权） ──────────
  migrateLegacyClinerulesFile(context);

  // ── Step 1: 复制 files/ 静态文件 ───────────────────
  installStaticFiles(context);

  // 本地凭据配置不进入 manifest：init 创建，update/clean 永不覆盖或删除。
  if (!dryRun && currentPolicy().mcp && currentPolicy().kitProfile.id === "wl-jh") {
    const localConfigAction = ensureLocalSyncConfig(TARGET_DIR);
    console.log(
      "    本地配置: " + LOCAL_SYNC_CONFIG +
      (localConfigAction === "created" ? "（已从 example 创建）" : "（已保留）"),
    );
  }

  // ── Step 2: 动态生成编辑器配置文件 ────────────────────────────────
  for (const entry of context.editorConfigs) installEditorConfig(entry, context);

  // ── Step 3: 迁移清理（仅 update，清理旧版遗留文件）──────────────────
  cleanupStaleManagedFiles(context, oldManifest);

  // Legacy non-MCP units may have retired above. Re-plan against the resulting
  // shared bytes inside the same preflighted transaction before native node writes.
  context.mcpPlan = planMcpInstall(TARGET_DIR, currentPolicy(), oldManifest);
  applyNativeMcpPlan(context);

  // ── Step 4: 写 manifest ────────────────────────────────────────────
  if (!dryRun) {
    saveKitProjectConfig(TARGET_DIR, currentPolicy());
    ensureStateIgnore(TARGET_DIR);
    writeManifest(context.manifest);
    removeConsumedLegacyManifest();
  }
}

function removeConsumedLegacyManifest() {
  if (consumedLegacyHash && fs.existsSync(LEGACY_MANIFEST_PATH) && fileMd5(LEGACY_MANIFEST_PATH) === consumedLegacyHash) fs.unlinkSync(LEGACY_MANIFEST_PATH);
}

function snapshotInstall(paths, plan) {
  const infrastructurePaths = new Set(infrastructureTargets(plan));
  const touched = new Set();
  const entries = [...new Set(paths)].map(rel => {
    const file = resolveProjectPath(TARGET_DIR, rel);
    return [rel, file, fs.existsSync(file) && fs.statSync(file).isFile() ? { bytes: fs.readFileSync(file), mode: fs.statSync(file).mode } : null];
  });
  function restore() {
    // Skip untouched infrastructure so a detected concurrent edit survives rollback.
    for (const [relative, file, original] of entries.reverse()) {
      const infrastructure = infrastructurePaths.has(relative);
      if (infrastructure && !touched.has(relative)) continue;
      if (original) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, original.bytes); fs.chmodSync(file, original.mode); }
      else if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        if (infrastructure) fs.unlinkSync(file);
        else removeFileAndEmptyParents(file);
      }
    }
  }
  return { restore, beforeWrite: (relative) => touched.add(relative) };
}

function applyNativeMcpPlan(context) {
  const actions = { none: "unchanged", preserve: "preserved", remove: "removed" };
  applyMcpInstall(context.mcpPlan, { projectRoot: TARGET_DIR, manifest: context.manifest, dryRun,
    write: writeFile, remove: removeFileAndEmptyParents,
    onAction: (item) => updateInstallCounter(context.stats, item.action === "write" ? item.before === null ? "created" : "updated" : actions[item.action]),
  });
}

// ─── 命令: clean ────────────────────────────────────────────────────────

function shouldKeepManagedFile(relPath) {
  if (isProtected(relPath)) return true;
  if (isSharedProjectConfig(relPath)) return true;
  if (!keepReports) return false;
  return [".wl-skills/reports/", ".github/reports/"].some((prefix) =>
    relPath.startsWith(prefix),
  );
}

function isLocallyModifiedManagedFile(file, manifest) {
  const fullPath = resolveProjectPath(TARGET_DIR, file);
  if (!fs.existsSync(fullPath)) return false;
  if (!fs.statSync(fullPath).isFile()) return true;
  const baseline = manifest.managedBlocks?.[file];
  if (baseline) return contentMd5(extractBlock(fs.readFileSync(fullPath, "utf8"))) !== baseline;
  const installedHash = manifestInstalledHash(manifest, file);
  return !installedHash || fileMd5(fullPath) !== installedHash;
}

function previewClean(toRemove, toKeep, manifest) {
  console.log("  将要删除（" + toRemove.length + " 个文件）:\n");
  for (const file of toRemove) {
    const exists = fs.existsSync(resolveProjectPath(TARGET_DIR, file));
    const modified = exists && isLocallyModifiedManagedFile(file, manifest);
    console.log("  " + (modified && !force ? "保留(本地修改)" : exists ? "删除" : "跳过(不存在)") + "  " + file);
  }
  console.log("\n  保留（" + toKeep.length + " 个文件）:\n");
  for (const file of toKeep) console.log("  保留  " + file);
}

function removeSharedFile(file, fullPath, manifest) {
  try {
    const result = removeManagedSharedConfig(fs.readFileSync(fullPath, "utf8"), manifest.managedJson[file]);
    atomicWriteFile(fullPath, result.content);
    if (!result.ownership.units.length && !result.ownership.instructions.length) return "removed";
    manifest.managedJson[file] = result.ownership;
  } catch (error) { console.warn(`  保留 ${file}：${error.message}`); }
  return "preserved";
}

function preserveCleanMarkdown(file, fullPath, manifest) {
  if (!fs.statSync(fullPath).isFile()) return true;
  const baseline = manifest.managedBlocks?.[file];
  if (baseline && !validMarkers(fs.readFileSync(fullPath, "utf8"))) return true;
  const legacyShared = isSharedMarkdown(file) && !baseline;
  return (!force || legacyShared) && isLocallyModifiedManagedFile(file, manifest);
}

function removeMarkdownContribution(file, fullPath, manifest) {
  const affixes = manifest.blockAffixes?.[file];
  const remaining = removeBlock(fs.readFileSync(fullPath, "utf8"), affixes);
  if (remaining.length || affixes?.keepFile) atomicWriteFile(fullPath, remaining);
  else removeFileAndEmptyParents(fullPath);
}

function removeOneManagedFile(file, manifest) {
  const fullPath = resolveProjectPath(TARGET_DIR, file);
  if (!fs.existsSync(fullPath)) return "skipped";
  if (manifest.managedJson?.[file]) return removeSharedFile(file, fullPath, manifest);
  if (manifest.managedMcp?.records?.[file]) return "skipped";
  if (preserveCleanMarkdown(file, fullPath, manifest)) {
    console.log("  保留  " + file + "  (本地修改或所有权不明)");
    return "preserved";
  }
  if (manifest.managedBlocks?.[file]) {
    removeMarkdownContribution(file, fullPath, manifest);
  } else removeFileAndEmptyParents(fullPath);
  return "removed";
}

function finishCleanManifest(manifest, files) {
  if (!Object.keys(files).length && !Object.keys(manifest.managedInfrastructure).length) {
    if (fs.existsSync(MANIFEST_PATH)) fs.unlinkSync(MANIFEST_PATH);
    return;
  }
  const managedBlocks = Object.fromEntries(Object.entries(manifest.managedBlocks || {}).filter(([rel]) => files[rel]));
  const managedJson = Object.fromEntries(Object.entries(manifest.managedJson || {}).filter(([rel]) => files[rel]));
  const blockAffixes = Object.fromEntries(Object.entries(manifest.blockAffixes || {}).filter(([rel]) => files[rel]));
  atomicWriteFile(MANIFEST_PATH, JSON.stringify({ ...manifest, files, managedBlocks, managedJson, blockAffixes }, null, 2) + "\n");
}

function removeManagedFiles(toRemove, manifest, infrastructure, beforeWrite) {
  const result = { removed: 0, skipped: 0, preserved: 0 };
  const preservedFiles = {};
  for (const file of toRemove) {
    if (manifest.managedMcp?.records?.[file] && !manifest.managedJson?.[file]) continue;
    const action = removeOneManagedFile(file, manifest);
    result[action]++;
    if (action === "preserved") preservedFiles[file] = manifest.files[file];
  }
  manifest.files = preservedFiles;
  const mcpPlan = planMcpInstall(TARGET_DIR, currentPolicy(), manifest, true);
  applyMcpInstall(mcpPlan, { projectRoot: TARGET_DIR, manifest, dryRun: false, write: writeFile, remove: removeFileAndEmptyParents,
    onAction: (item) => { result[item.action === "preserve" ? "preserved" : ["write", "remove"].includes(item.action) ? "removed" : "skipped"]++; },
  });
  applyInfrastructure(infrastructure, row => { result[row.action === "preserve" ? "preserved" : "removed"]++; }, beforeWrite);
  manifest.managedInfrastructure = infrastructureRecords(infrastructure);
  finishCleanManifest(manifest, preservedFiles);
  removeConsumedLegacyManifest();
  return result;
}

function printCleanResult(result, kept) {
  console.log("  ✔ 清理完成!");
  console.log("    清理贡献: " + result.removed + " 项");
  if (result.skipped > 0) console.log("    跳过: " + result.skipped + " 项（无待移除贡献或已不存在）");
  if (result.preserved > 0) console.log("    保留本地修改: " + result.preserved + " 个文件");
  const suffix = keepReports
    ? "src/components/ + src/types/ + .wl-skills/reports/"
    : "src/components/ + src/types/";
  console.log(`    保留: ${kept} 个文件（${suffix}）`);
}

function runClean() {
  console.log("");
  console.log("  wl-skills-kit v" + PKG.version + "  [clean]");
  console.log("  目标目录: " + TARGET_DIR);
  if (dryRun) console.log("  模式: --dry-run（预览）");
  console.log("");

  const currentManifest = readManifest();
  assertManagedProjectPaths(Object.keys(currentManifest?.files || {}));
  const manifest = prepareMcpManifest(TARGET_DIR, currentManifest);
  if (!manifest) {
    console.log("  ⚠ 未找到 " + MANIFEST_NAME);
    console.log(`  可以用 ${installationRunner(resolveKitProfile(TARGET_DIR).id)} init 安装。`);
    console.log("");
    process.exit(1);
  }

  const policy = currentPolicy(manifest);
  const infrastructure = installInfrastructurePlan(policy, manifest, true);
  const mcpPlan = planMcpInstall(TARGET_DIR, policy, manifest, true);
  const allFiles = [...new Set([...Object.keys(manifest.files), ...mcpPlan.files.map((item) => item.path)])];
  assertManagedProjectPaths(mcpPlan.files.map(item => item.path));
  const keep = (file) => !manifest.managedJson?.[file] && !manifest.managedMcp?.records?.[file] && shouldKeepManagedFile(file);
  const toRemove = allFiles.filter((file) => !keep(file));
  const toKeep = allFiles.filter(keep);

  if (dryRun) {
    previewClean(toRemove, toKeep, manifest);
    applyMcpInstall(mcpPlan, { projectRoot: TARGET_DIR, manifest: { ...manifest, files: { ...manifest.files } }, dryRun: true });
    applyInfrastructure(infrastructure);
  } else {
    const paths = [...allFiles, ...infrastructureTargets(infrastructure), MANIFEST_NAME];
    if (consumedLegacyHash) paths.push(".wl-skills-manifest.json");
    const transaction = snapshotInstall(paths, infrastructure);
    try { printCleanResult(removeManagedFiles(toRemove, manifest, infrastructure, transaction.beforeWrite), toKeep.length); }
    catch (error) { transaction.restore(); throw error; }
  }
  console.log("");
}

function expectedStaticHash(relPath, targetRelPath) {
  const src = installStaticSource(relPath);
  const dest = path.join(TARGET_DIR, targetRelPath);
  if (isSharedProjectConfigSource(relPath) && fs.existsSync(dest)) {
    try { return contentMd5(planManagedSharedConfig(relPath, src, dest, sharedOwnership({ oldManifest: readManifest() }, targetRelPath)).content); }
    catch { return null; }
  }
  return isSharedMarkdown(targetRelPath) ? contentMd5(managedBlock(fs.readFileSync(src, "utf8"))) : fileMd5(src);
}

function expectedManifestFiles() {
  const expected = {};
  const validationConfig = loadValidationConfig(TARGET_DIR);
  for (const relPath of installStaticPaths()) {
    if (relPath === "eslint.config.wl-skills.cjs") continue;
    if (!shouldIncludeStaticFile(relPath, validationConfig)) continue;
    const targetRelPath = resolveSharedProjectConfigTarget(TARGET_DIR, relPath);
    const hash = expectedStaticHash(relPath, targetRelPath);
    if (hash) expected[targetRelPath] = hash;
  }
  for (const [ecPath, ecContent] of getInstallEditorConfigs()) {
    expected[ecPath] = contentMd5(isSharedMarkdown(ecPath) ? managedBlock(ecContent) : ecContent);
  }
  return expected;
}

function statusIcon(ok) {
  return ok ? "✔" : "✖";
}

function createCheck(name, ok, detail) {
  return { name, ok: Boolean(ok), detail };
}

function checkNodeRuntime() {
  const major = Number(process.versions.node.split(".")[0]);
  return createCheck("Node 版本", major >= 22, `${process.versions.node}（要求 >=22）`);
}

function checkProjectConfig(name, candidates) {
  const exists = candidates.some((relPath) =>
    fs.existsSync(path.join(TARGET_DIR, relPath)),
  );
  return createCheck(name, exists, exists ? "存在" : "缺失");
}

function hasWlSkillsValidateInvocation(content, flag) {
  const invocation = new RegExp(
    `(?:^|[\\s/\\\\])wl-skills(?:\\.js)?["']?\\s+validate\\s+${flag.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}(?:\\s|$)`,
  );
  return String(content || "")
    .split(/\r?\n/)
    .some((line) => {
      const trimmed = line.trim();
      return trimmed && !trimmed.startsWith("#") && invocation.test(trimmed);
    });
}

function checkPreCommitHook(huskyExists) {
  const name = ".husky/pre-commit (wl-skills validate)";
  if (!huskyExists) return createCheck(name, false, "不存在");
  try {
    const hookPath = assertProjectOwnership(TARGET_DIR, ".husky/pre-commit");
    const entry = fs.lstatSync(hookPath, { throwIfNoEntry: false });
    if (!entry?.isFile()) return createCheck(name, false, "项目内普通钩子文件缺失");
    const configured = hasWlSkillsValidateInvocation(fs.readFileSync(hookPath, "utf8"), "--pre-commit");
    return createCheck(name, configured, configured ? "已配置规范检测" : "存在但未配置 wl-skills validate");
  } catch (error) {
    return createCheck(name, false, `无法检查项目内钩子：${error.message}`);
  }
}

function syncEnvironmentPath() {
  return [
    ".wl-skills/config/kit-sync.local.json",
    ".wl-skills/skills/sync/env.local.json",
    ".github/skills/sync/env.local.json",
  ].map((relPath) => path.join(TARGET_DIR, relPath))
    .find((filePath) => fs.existsSync(filePath));
}

function hasConfiguredToken(env) {
  const value = String(env.token || "");
  return Boolean(env.token) && !["Bearer Token", "你的", "请填入"].some((text) =>
    value.includes(text),
  );
}

function checkSyncEnvironment() {
  const envPath = syncEnvironmentPath();
  if (!envPath && !currentPolicy().mcp) return createCheck("MCP env.local.json", true, "未启用 MCP；需要时显式 --mcp 并配置凭据");
  if (!envPath) return createCheck("MCP env.local.json", false, "缺失");
  try {
    const env = JSON.parse(fs.readFileSync(envPath, "utf8"));
    const gatewayOk = Boolean(env.gatewayPath) && !String(env.gatewayPath).includes("你的网关");
    const ok = gatewayOk && hasConfiguredToken(env);
    return createCheck("MCP env.local.json", ok, ok ? "已填写 gatewayPath/token" : "存在但仍含占位值");
  } catch (error) {
    return createCheck("MCP env.local.json", false, "JSON 解析失败：" + error.message);
  }
}

function checkMcpServer() {
  const installed = path.join(
    TARGET_DIR,
    "node_modules",
    "@agile-team",
    "wl-skills-kit",
    "mcp",
    "server.js",
  );
  const bundled = path.join(__dirname, "..", "mcp", "server.js");
  return createCheck("MCP server", [installed, bundled].some(fs.existsSync), "server.js 可发现");
}

function checkWlProjectTooling(integration) {
  const huskyExists = fs.existsSync(path.join(TARGET_DIR, ".husky"));
  const checks = [
    checkProjectConfig(".prettierrc", [".prettierrc.js", ".prettierrc", ".prettierrc.cjs"]),
    checkProjectConfig("eslint.config", ["eslint.config.ts", "eslint.config.mts", "eslint.config.cts", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.js"]),
    createCheck(".husky", huskyExists, huskyExists ? "存在" : "缺失"),
    checkPreCommitHook(huskyExists),
  ];
  if (integration !== "compact") return checks;
  return checks.map(check => check.ok ? check : createCheck(check.name, true, `可选工程配置：${check.detail}`));
}

function collectEnvironmentChecks() {
  const manifest = readManifest();
  const policy = currentPolicy(manifest);
  const isWl = policy.kitProfile.id === "wl-jh";
  const checks = [
    checkNodeRuntime(),
    ...(isWl ? checkWlProjectTooling(policy.integration) : []),
    createCheck(MANIFEST_NAME, manifest, manifest ? `已安装 v${manifest.version}` : "未安装"),
    checkMcpServer(),
    createCheck("Kit 预设", true, policy.kitProfile.id),
  ];
  if (isWl) checks.push(checkSyncEnvironment());
  if (policy.mcp) {
    for (const host of policy.hosts) {
      const inspected = inspectMcpInstall(TARGET_DIR, host);
      checks.push(createCheck(`MCP ${host}`, inspected.status === "configured", `${inspected.status}；内容已检查=${inspected.contentsInspected === true}；连接未验证`));
    }
  }
  return checks;
}

function runCheck() {
  console.log("");
  console.log("  wl-skills-kit v" + PKG.version + "  [check]");
  console.log("  目标目录: " + TARGET_DIR);
  console.log("");

  const checks = collectEnvironmentChecks();

  for (const item of checks) {
    console.log(
      "  " + statusIcon(item.ok) + " " + item.name + " — " + item.detail,
    );
  }
  printProfileGuidance(installBindingPlan.profile);
  const failed = checks.filter((item) => !item.ok).length;
  console.log("");
  console.log(
    failed === 0
      ? "  ✔ 环境预检通过"
      : "  ⚠ 环境预检完成，发现 " + failed + " 项需处理",
  );
  console.log("");
  if (failed > 0) process.exitCode = 1;
}

function printProfileGuidance(profile, scope) {
  const { profileBindingGuidance } = require("../lib/project/profile-catalog.cjs");
  const guidance = profileBindingGuidance(profile, scope);
  if (guidance) {
    console.log(`  ${guidance.message}`);
    for (const item of guidance.actions ?? []) {
      if (item.commandHint) console.log(`  ${item.message} · ${item.commandHint}`);
    }
  }
}

function printRecommendationEvidence(profile) {
  for (const item of profile.recommendation?.evidence ?? []) console.log(`  识别依据 ${item.source} · ${item.detail}`);
}

function canPromptForPreset() {
  return !dryRun && requestedKitProfile() === undefined && process.stdin.isTTY && process.stdout.isTTY;
}

async function readTerminalPreset(choices) {
  for (const [index, choice] of choices.entries()) {
    console.log(`  ${index + 1}. ${choice.title}${choice.trial ? "（试用）" : ""}`);
    if (choice.coverageNotice) console.log(`     ${choice.coverageNotice}`);
  }
  const readline = require("node:readline/promises").createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await readline.question("输入选项编号确认绑定，回车暂不绑定：")).trim();
    return /^[1-9]\d*$/.test(answer) ? choices[Number(answer) - 1] : choices.find(({ id }) => id === answer);
  } finally {
    readline.close();
  }
}

async function confirmPresetInTerminal() {
  if (!canPromptForPreset()) return;
  currentPolicy();
  if (installBindingPlan.action === "keep") return;
  const { profile } = installBindingPlan;
  const { profileBindingGuidance } = require("../lib/project/profile-catalog.cjs");
  const guidance = profileBindingGuidance(profile);
  if (!guidance?.choices?.length) return;
  console.log(guidance.message);
  printRecommendationEvidence(profile);
  const option = await readTerminalPreset(guidance.choices);
  if (option) {
    interactivePreset = option.id;
    installationPolicy = undefined;
  }
}

async function runInstallEntry() {
  if (command === "diff") return runDiff();
  assertKitInstallationScope(TARGET_DIR);
  await confirmPresetInTerminal();
  runInstall(command === "update");
}

function printInstallBinding({ profile, action, persist }) {
  if (!persist) printProfileGuidance(profile);
  else console.log(`  Kit 预设: ${profile.id}`);
  if (action !== "keep") printRecommendationEvidence(profile);
  const { profileCoverageNotice } = require("../lib/project/profile-catalog.cjs");
  const coverage = profileCoverageNotice(profile);
  if (coverage) console.log(`  ${coverage}`);
}

function reportInstallationBinding() {
  if (dryRun) return;
  if (installBindingPlan.action === "bind") console.log(`  ✔ 已绑定 Kit 预设 ${installationPolicy.kitProfile.id}`);
  if (installBindingPlan.action === "unbound") console.log("  已准备通用入口，等待用户确认项目预设");
}

function runProfile() {
  const { resolveScope } = require("../lib/project-scope.cjs");
  const { profileBindingGuidance, profileCoverageNotice, scopeAllowsKitBinding } = require("../lib/project/profile-catalog.cjs");
  const { scope } = resolveScope({ projectRoot: TARGET_DIR, packageName: PKG.name });
  const active = resolveKitProfile(TARGET_DIR, { inspectSources: true });
  const requested = requestedKitProfile();
  const previewAllowed = scopeAllowsKitBinding(scope);
  const profile = !previewAllowed ? null : requested === undefined ? active : resolveKitProfile(TARGET_DIR, { requested });
  const guidance = profileBindingGuidance(active, scope);
  const coverage = profileCoverageNotice(profile);
  const available = previewAllowed ? bindableKitProfileIds() : [];
  const effectiveMode = active.valid && scope.status === "applicable" ? active.id : null;
  const report = { projectRoot: TARGET_DIR, scope, available, effectiveMode, active, selected: profile, guidance, coverageNotice: coverage };
  if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else printProfileReport(report, requested);
  if (!profile?.valid) process.exitCode = 1;
}

function printProfileReport({ scope, effectiveMode, active, selected, guidance, coverageNotice }, requested) {
  if (!selected) return console.error(guidance.message);
  if (!selected.valid) return console.error(selected.diagnostics.join("；"));
  const title = requested !== undefined ? "预览预设" : effectiveMode ? "当前检查" : "预设识别";
  console.log(`${title} ${selected.id}（${selected.source}）`);
  printProfileGuidance(active, scope);
  printRecommendationEvidence(selected);
  if (coverageNotice) console.log(`  ${coverageNotice}`);
  if (requested !== undefined || effectiveMode) {
    console.log(`技能 ${Object.keys(selected.manifest.skills).join("、")}\nMCP ${selected.manifest.tools.join("、")}`);
  }
}

function expectedInstallState(relPath, expectedHash) {
  const target = path.join(TARGET_DIR, relPath);
  if (!fs.existsSync(target)) return "added";
  if (!fs.statSync(target).isFile()) return "preserved";
  if (isSharedMarkdown(relPath)) return contentMd5(extractBlock(fs.readFileSync(target, "utf8"))) === expectedHash ? "same" : "changed";
  if (fileMd5(target) === expectedHash) return "same";
  if (isInstallPreserved(relPath, target)) return "preserved";
  return "changed";
}

function appendInstallDiff(items, buckets) {
  for (const row of items) {
    const bucket = { remove: "removed", preserve: "preserved", none: "same" }[row.action]
      || (row.retirement ? "removed" : row.before === null ? "added" : "changed");
    buckets[bucket].push(row.path);
  }
}

function runDiff() {
  console.log("");
  console.log("  wl-skills-kit v" + PKG.version + "  [diff]");
  console.log("  目标目录: " + TARGET_DIR);
  console.log("");

  const manifest = prepareMcpManifest(TARGET_DIR, readManifest());
  const expected = expectedManifestFiles();
  const policy = currentPolicy(manifest);
  const mcpPlan = planMcpInstall(TARGET_DIR, policy, manifest);
  const mcpPaths = new Set(mcpPlan.files.map((item) => item.path));
  const current = manifest && manifest.files ? manifest.files : {};
  const added = [];
  const changed = [];
  const preserved = [];
  const removed = [];
  const same = [];
  const buckets = { added, changed, preserved, removed, same };

  for (const relPath of Object.keys(expected).filter((rel) => !mcpPaths.has(rel)).sort()) {
    buckets[expectedInstallState(relPath, expected[relPath])].push(relPath);
  }

  for (const relPath of Object.keys(current).filter((rel) => !mcpPaths.has(rel)).sort()) {
    if (!expected[relPath] && fs.existsSync(path.join(TARGET_DIR, relPath))) {
      removed.push(relPath);
    }
  }
  appendInstallDiff([...mcpPlan.files, ...installInfrastructurePlan(policy, manifest)], buckets);
  mcpMessages(mcpPlan).forEach((message) => console.warn(`  [MCP] ${message}`));

  console.log(
    "  当前 manifest: " + (manifest ? "v" + manifest.version : "未找到"),
  );
  console.log("  最新 kit: v" + PKG.version);
  console.log("  新增/缺失: " + added.length);
  console.log("  内容不同: " + changed.length);
  console.log("  本地保留: " + preserved.length);
  console.log("  旧版残留: " + removed.length);
  console.log("  相同: " + same.length);
  console.log("");

  function printGroup(title, list) {
    if (list.length === 0) return;
    console.log("  " + title + "：");
    for (const relPath of list.slice(0, 80)) console.log("    - " + relPath);
    if (list.length > 80)
      console.log("    ... 还有 " + (list.length - 80) + " 项");
    console.log("");
  }

  printGroup("新增/缺失（update 会写入）", added);
  printGroup("内容不同（update 会覆盖）", changed);
  printGroup("本地保留（update 不覆盖）", preserved);
  printGroup("旧版残留（update 会迁移清理）", removed);
}

function groupFilesByDirectory(files) {
  const dirs = new Map();
  for (const rel of files) {
    const dir = path.dirname(rel).replace(/\\/g, "/");
    const name = path.basename(rel);
    if (!dirs.has(dir)) dirs.set(dir, new Set());
    dirs.get(dir).add(name);
  }
  return dirs;
}

function readPageSource(dir, name) {
  const filePath = ownedValidationFile(TARGET_DIR, path.join(dir, name));
  return filePath ? fs.readFileSync(filePath, "utf8") : "";
}

// 只追踪项目内静态导入，认可 composables 中统一调用列预设，不要求每页重复包装。
function localSourceFile(importer, source) {
  let base;
  if (source.startsWith("@/")) base = path.join(TARGET_DIR, "src", source.slice(2));
  else if (source.startsWith(".")) base = path.resolve(path.dirname(importer), source);
  else return null;
  if (!base.startsWith(`${path.resolve(TARGET_DIR)}${path.sep}`)) return null;
  return [base, `${base}.ts`, `${base}.js`, `${base}.vue`, path.join(base, "index.ts")]
    .find((candidate) => ownedValidationFile(TARGET_DIR, candidate)) || null;
}

function containsColumnPreset(file, visited = new Set()) {
  if (visited.has(file) || !ownedValidationFile(TARGET_DIR, file)) return false;
  visited.add(file);
  const source = fs.readFileSync(file, "utf8");
  if (/\bdefineColumns\s*\(/.test(source)) return true;
  const imports = Array.from(source.matchAll(/(?:import|export)\s+[^;]*?\s+from\s*["']([^"']+)["']/g));
  return imports.some((match) => {
    const dependency = localSourceFile(file, match[1]);
    return dependency ? containsColumnPreset(dependency, visited) : false;
  });
}

function inspectPageDirectory(dir, names) {
  const indexContent = readPageSource(dir, "index.vue");
  const dataContent = readPageSource(dir, "data.ts");
  return {
    dir,
    dataContent,
    hasDataTs: names.has("data.ts"),
    hasIndexScss: names.has("index.scss"),
    hasApiMd: names.has("api.md"),
    apiConfigCount: (dataContent.match(/API_CONFIG/g) || []).length,
    baseTableCount: (indexContent.match(/<BaseTable\b/g) || []).length,
    agGridCount: (indexContent.match(/render-type=["']agGrid["']/g) || [])
      .length,
    cidBindCount: (indexContent.match(/\bcid=|:cid=/g) || []).length,
    hasDefineColumns: containsColumnPreset(path.join(TARGET_DIR, dir, "data.ts")),
    hasRenderOps: /renderOps\s*\(/.test(dataContent),
    hasOperationsArray: /operations\s*:/.test(dataContent),
    hasEmptyOnClick: /onClick\s*:\s*\(\s*[^)]*\s*\)\s*=>\s*\{\s*\}/.test(
      dataContent,
    ),
    apiUrls: Array.from(
      dataContent.matchAll(/:\s*["']([^"']+\/[^"']+)["']/g),
    ).map((match) => match[1]),
    headerIssues: [
      ["index.vue", indexContent, "vue"],
      ["data.ts", dataContent, "ts"],
      ["index.scss", readPageSource(dir, "index.scss"), "scss"],
    ].flatMap(([file, source, kind]) => {
      const issue = headerCommentIssue(source, kind);
      return issue ? [{ ...issue, file }] : [];
    }),
  };
}

function scanPageDirs(scanRel, validationConfig, pageFiles) {
  const scanDir = resolveProjectPath(TARGET_DIR, scanRel || "src/views", { allowRoot: true });
  if (!fs.existsSync(scanDir)) return [];
  const dirs = groupFilesByDirectory(pageFiles || walkValidationFiles(scanDir, TARGET_DIR));
  const pages = [];
  for (const [dir, names] of dirs.entries()) {
    if (!names.has("index.vue")) continue;
    if (validationConfig?.isPageExcluded(dir)) continue;
    pages.push(inspectPageDirectory(dir, names));
  }
  return pages.sort((a, b) => a.dir.localeCompare(b.dir));
}

function findMockFiles() {
  const mockDir = path.join(TARGET_DIR, "mock");
  if (!fs.existsSync(mockDir)) return [];
  return walkDir(mockDir, TARGET_DIR).filter((rel) => /\.(ts|js)$/.test(rel));
}

function addDictsUnder(root, result) {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return;
  for (const rel of walkValidationFiles(root, TARGET_DIR)) {
    if (path.basename(rel) === "dicts.ts") result.add(path.join(TARGET_DIR, rel));
  }
}

function findRelevantDictContracts(scanPath) {
  const result = new Set();
  const viewsRoot = path.join(TARGET_DIR, "src", "views");
  let scanRoot = path.resolve(TARGET_DIR, scanPath);
  if (fs.existsSync(scanRoot) && fs.statSync(scanRoot).isFile()) scanRoot = path.dirname(scanRoot);
  addDictsUnder(scanRoot, result);
  let cursor = scanRoot;
  while (isPathWithin(path.relative(TARGET_DIR, cursor), path.relative(TARGET_DIR, viewsRoot))) {
    const candidate = path.join(cursor, "dicts.ts");
    if (ownedValidationFile(TARGET_DIR, candidate)) result.add(candidate);
    if (cursor === viewsRoot) break;
    cursor = path.dirname(cursor);
  }
  return Array.from(result).sort();
}

function appendDictionaryWarnings(issues, dir, file, warnings, references, scope) {
  const sourceChanged = scope.changedApis.some(source => isPathWithin(source, path.dirname(file)));
  for (const text of warnings) {
    const removedSource = sourceChanged && /未在模块 api\.md 中找到 dict-contract/.test(text)
      && (references.references.length > 0 || require("../lib/dict-contract").readModuleContract(file).dictionaries.length > 0);
    issues.push({ level: removedSource ? "error" : "warn", dir, text, rule: "D1" });
  }
}

function appendDictionaryContractIssues(issues, scope) {
  const checkedFiles = [];
  for (const file of scope.files) {
    const dir = path.relative(TARGET_DIR, file).replace(/\\/g, "/");
    if (!fs.existsSync(file)) {
      issues.push({ level: "error", dir, text: `${dir}: 删除字典契约后仍存在字典来源或引用`, rule: "D1" });
      continue;
    }
    resolveProjectPath(TARGET_DIR, file);
    const result = validateContractAlignment(path.dirname(file));
    for (const text of result.errors) issues.push({ level: "error", dir, text, rule: "D1" });
    const references = validateDictionaryReferences(path.dirname(file), {
      projectRoot: TARGET_DIR,
    });
    checkedFiles.push(dir);
    appendDictionaryWarnings(issues, dir, file, result.warnings, references, scope);
    for (const text of references.errors) {
      issues.push({ level: "error", dir, text, rule: "D2" });
    }
    for (const text of references.warnings) {
      issues.push({ level: "warn", dir, text, rule: "D2" });
    }
  }
  return { count: scope.files.length, checkedFiles };
}

let validationUnstaged = new Set();

function getValidationStagedSet() {
  if (!preCommit) return null;
  let staged;
  try {
    staged = getStagedFiles(TARGET_DIR, { required: true });
    validationUnstaged = new Set(getUnstagedFiles(TARGET_DIR, { required: true }));
  } catch (error) {
    console.error(`  ✖ ${error.message}\n`);
    process.exitCode = 1;
    return undefined;
  }
  if (staged.length > 0) {
    const partiallyStaged = staged.filter((file) => validationUnstaged.has(file));
    if (partiallyStaged.length > 0) {
      console.error("  ✖ 暂存文件仍有未暂存修改，工作区内容与本次提交不一致：");
      for (const file of partiallyStaged) console.error("    - " + file);
      console.error("  请先完成暂存或撤销未暂存修改，再执行提交前校验。\n");
      process.exitCode = 1;
      return undefined;
    }
    return new Set(staged.map((file) => file.replace(/\\/g, "/")));
  }
  console.log("");
  console.log("  wl-skills-kit v" + PKG.version + "  [validate --pre-commit]");
  console.log("  ⚠ 无 staged 的页面代码、样式或契约文件，跳过检测");
  console.log("");
  return undefined;
}

function rejectBrokenPageEntrypoints(stagedSet) {
  if (!preCommit || !stagedSet) return false;
  const remaining = ["data.ts", "index.scss", "api.md", "page-spec.json", "definition.ts"];
  const broken = Array.from(stagedSet).filter((file) => {
    if (!file.endsWith("/index.vue") || fs.existsSync(path.join(TARGET_DIR, file))) return false;
    const dir = path.dirname(file);
    return remaining.some((name) => fs.existsSync(path.join(TARGET_DIR, dir, name)));
  });
  if (broken.length === 0) return false;
  console.error("  ✖ 暂存变更删除了页面入口 index.vue，但页面目录仍保留其他文件：");
  for (const file of broken) console.error("    - " + file);
  process.exitCode = 1;
  return true;
}

function scenarioSourceForPage(page) {
  try {
    const specPath = assertProjectOwnership(TARGET_DIR, path.join(page.dir, "page-spec.json"));
    if (!fs.existsSync(specPath)) return "";
    const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
    const ref = scenarioReference(spec);
    return typeof ref === "string" && ref ? resolveScenarioSource(page.dir, ref) : "";
  } catch {
    return "";
  }
}

function resolveScenarioSource(pageDir, ref) {
  const source = assertProjectOwnership(TARGET_DIR, path.resolve(TARGET_DIR, pageDir, ref));
  return path.relative(TARGET_DIR, source).replace(/\\/g, "/");
}

function stagedTouchesPage(stagedFiles, page) {
  if (stagedFiles.some((file) => isPathWithin(file, page.dir))) return true;
  const scenarioSource = scenarioSourceForPage(page);
  if (scenarioSource && stagedFiles.includes(scenarioSource)) return true;
  const pageStyles = new Set(getPageStyleFiles(TARGET_DIR, page.dir));
  return stagedFiles.some((file) => pageStyles.has(file));
}

function globallyRelevantStaged(stagedFiles, validationConfig) {
  if (stagedFiles.some((file) => file === ".wl-skills-validate.json"
    || file === DELIVERY_PROFILE_RELATIVE
    || file.endsWith("/dicts.ts") || file.endsWith("/api.md"))) return true;
  return Array.from(validationConfig.definitionValidators.keys()).some((source) =>
    stagedFiles.some((file) => isPathWithin(file, source)));
}

function selectValidationPages(allPages, stagedSet, validationConfig) {
  if (!preCommit || !stagedSet) return allPages;
  const stagedFiles = Array.from(stagedSet);
  if (globallyRelevantStaged(stagedFiles, validationConfig)) return allPages;
  return allPages.filter((page) => stagedTouchesPage(stagedFiles, page));
}

/**
 * staged 文件是否"可被校验管线实际覆盖"。
 * 判定口径与 selectValidationPages 的可选范围严格对齐：
 *   1. 位于某个含 index.vue 的页面目录内；或
 *   2. 页面契约文件（dicts.ts / api.md）；或
 *   3. 位于 definitionValidators 登记的集中定义/共享目录内。
 * 注意：不再把「位于 src/views 下」本身视为可校验——共享模块等无 index.vue 的
 * 目录不属于任何页面，校验管线对它们无从下手（2.18.2 修复：此前这种 staged
 * 文件会落入"未发现包含 index.vue 的页面目录"误报并阻断提交）。
 */
function hasValidationRelevantStagedFiles(stagedSet, scanPath, validationConfig, allPages) {
  if (!stagedSet) return true;
  const stagedFiles = Array.from(stagedSet);
  if (globallyRelevantStaged(stagedFiles, validationConfig)) return true;
  return allPages.some((page) => stagedTouchesPage(stagedFiles, page));
}

function rejectDirtyValidationInputs(pages, validationConfig, dictionaryScope) {
  if (!preCommit || validationUnstaged.size === 0 || (pages.length === 0 && !dictionaryScope.explicit)) return false;
  const dependencies = new Set([".wl-skills-validate.json", "package.json", DELIVERY_PROFILE_RELATIVE, ...dictionaryScope.inputs.map(file => path.relative(TARGET_DIR, file).replace(/\\/g, "/"))]);
  for (const page of pages) {
    const source = scenarioSourceForPage(page);
    if (source) dependencies.add(source);
    for (const style of getPageStyleFiles(TARGET_DIR, page.dir)) dependencies.add(style);
  }
  const dirty = Array.from(validationUnstaged).filter((file) => {
    if (dependencies.has(file)) return true;
    if (validationConfig.mockPolicy !== "disabled" && isPathWithin(file, "mock")) return true;
    return pages.some((page) => isPathWithin(file, page.dir));
  });
  if (dirty.length === 0) return false;
  console.error("  ✖ 本次校验会读取未暂存或未跟踪的文件，结果与提交内容不一致：");
  for (const file of dirty) console.error("    - " + file);
  process.exitCode = 1;
  return true;
}

function appendMockArchitectureIssues(issues, mockFiles, mockPolicy) {
  if (mockPolicy === "disabled") return;
  const mockDir = path.join(TARGET_DIR, "mock");
  const hasMockDir = fs.existsSync(mockDir);
  const hasUtils = ["_utils.ts", "_utils.js"].some((name) =>
    fs.existsSync(path.join(mockDir, name)),
  );
  if (hasMockDir && mockFiles.length > 0 && !hasUtils) {
    issues.push({
      level: mockPolicy === "required" ? "error" : "warn",
      dir: "mock/",
      text: "缺少 mock/_utils.ts 共享工具文件（建议 wl-skills init 补充）",
    });
  }
  appendMockPlacementIssues(issues, mockFiles);
  appendMockUtilityIssues(issues, mockFiles, hasUtils);
}

function appendMockPlacementIssues(issues, mockFiles) {
  for (const rel of mockFiles) {
    const parts = rel.replace(/\\/g, "/").replace(/^mock\//, "").split("/");
    const basename = parts[parts.length - 1];
    if (parts.length !== 1 || basename.startsWith("_")) continue;
    issues.push({
      level: "info",
      dir: "mock/",
      text: `${basename} 直接放在 mock/ 根目录，建议按业务域分子目录（如 mock/sale/${basename}）`,
    });
  }
}

function appendMockUtilityIssues(issues, mockFiles, hasUtils) {
  if (!hasUtils) return;
  for (const rel of mockFiles) {
    if (path.basename(rel).startsWith("_")) continue;
    const content = fs.readFileSync(path.join(TARGET_DIR, rel), "utf8");
    if (/_utils/.test(content)) continue;
    issues.push({
      level: "info",
      dir: rel,
      text: "未引用 mock/_utils 共享工具，建议统一使用 pageResult/ok/paginate",
    });
  }
}

function appendPageFileIssues(issues, page) {
  // K22：文件头 @Description 占位（结构事实检查——只查注释节点；语义正确性需人工/事实源审查）
  for (const issue of page.headerIssues) {
    issues.push({ ...issue, dir: page.dir, rule: "K22", text: `${issue.file}：${issue.text}` });
  }
  if (!page.hasDataTs) {
    issues.push({ level: "warn", dir: page.dir, text: "缺 data.ts（需结合页面复杂度判断）" });
  }
  if (!page.hasIndexScss) {
    issues.push({ level: "warn", dir: page.dir, text: "缺 index.scss" });
  }
  if (page.apiConfigCount > 0 && !page.hasApiMd) {
    issues.push({ level: "warn", dir: page.dir, text: "检测到 API_CONFIG 但缺 api.md" });
  }
}

function appendPageTableIssues(issues, page) {
  if (page.baseTableCount > 0 && page.agGridCount < page.baseTableCount) {
    issues.push({ level: "warn", dir: page.dir, text: '建议 BaseTable 显式 render-type="agGrid"；已有其他有效渲染方案可保留' });
  }
  if (page.baseTableCount > 0 && page.cidBindCount < page.baseTableCount) {
    issues.push({ level: "warn", dir: page.dir, text: "需要持久化列配置时，建议 BaseTable 配置稳定唯一的 cid / :cid" });
  }
  if (page.hasDataTs && page.baseTableCount > 0 && !page.hasDefineColumns) {
    issues.push({ level: "warn", dir: page.dir, text: "建议通过 defineColumns() 或已有组合函数统一列配置；有效的原生列写法可以保留" });
  }
  appendRenderOpsIssue(issues, page);
}

function appendRenderOpsIssue(issues, page) {
  if (page.baseTableCount > 0 && !page.hasRenderOps && /操作|_action/.test(page.dataContent)) {
    issues.push({ level: "warn", dir: page.dir, text: "疑似存在操作列但未使用 renderOps()" });
  }
}

function appendPageBehaviorIssues(issues, page) {
  const checks = [
    [page.hasOperationsArray, "warn", "建议操作列使用 defaultSlot + renderOps()；已有有效 operations 配置可保留"],
    [page.hasEmptyOnClick, "error", "存在空 onClick: () => {}"],
  ];
  for (const [matched, level, text] of checks) {
    if (matched) issues.push({ level, dir: page.dir, text });
  }
}

function pageHasMockEndpoint(page, mockEndpoints) {
  return page.apiUrls
    .filter((item) => item.startsWith("/"))
    .some((url) => mockEndpoints.has(`/dev-api${url.split("?")[0]}`));
}

function appendMockEndpointIssues(issues, page, mockEndpoints, required) {
  for (const url of page.apiUrls.filter((item) => item.startsWith("/"))) {
    const mockUrl = `/dev-api${url.split("?")[0]}`;
    if (mockEndpoints.has(mockUrl)) continue;
    issues.push({
      level: required ? "error" : "warn",
      dir: page.dir,
      text: "mock 中未发现端点 " + mockUrl,
    });
  }
}

function appendPageMockIssues(issues, page, mockFiles, mockEndpoints, mockPolicy) {
  if (mockPolicy === "disabled") return;
  if (page.apiConfigCount === 0) return;
  const required = mockPolicy === "required";
  if (mockFiles.length === 0) {
    if (required) {
      issues.push({ level: "error", dir: page.dir, text: "mockPolicy=required，但项目 mock/ 目录无 mock 文件" });
    }
    return;
  }
  // optional 只校验已显式接入 mock 的页面，避免部分 mock 项目被误判为必须全量 mock。
  if (!required && !pageHasMockEndpoint(page, mockEndpoints)) return;
  appendMockEndpointIssues(issues, page, mockEndpoints, required);
}

function appendAllPageIssues(issues, pages, mockFiles, mockEndpoints, mockPolicy) {
  for (const page of pages) {
    appendPageFileIssues(issues, page);
    appendPageTableIssues(issues, page);
    appendPageBehaviorIssues(issues, page);
    appendPageMockIssues(issues, page, mockFiles, mockEndpoints, mockPolicy);
  }
}

function appendSpecIssues(issues, pages) {
  let alignedPages = 0;
  const definitionSources = new Set();
  const specsByDir = new Map();
  for (const page of pages) {
    try { assertProjectOwnership(TARGET_DIR, path.join(page.dir, "page-spec.json")); }
    catch (error) {
      issues.push({ level: "error", dir: page.dir, rule: "S0", text: `page-spec.json 无法在当前项目内读取：${error.message}` });
      continue;
    }
    const result = alignPage(path.join(TARGET_DIR, page.dir), page.dir, { projectRoot: TARGET_DIR, strict });
    if (result.hasSpec) alignedPages++;
    if (result.definitionSource) definitionSources.add(result.definitionSource);
    // 复用 alignPage 已读取的 spec，供 W1 漂移核对免于二次读盘
    if (result.spec) specsByDir.set(page.dir, result.spec);
    issues.push(...result.issues);
  }
  return { alignedPages, definitionSources, specsByDir };
}

// ── scenario 防漂移 W1：page-spec.scenarioRef 指向事实源时自动逐字节核对 ──
function loadScenarioForDrift(ref, page, issues, checkedFiles) {
  try {
    const source = resolveScenarioSource(page.dir, ref);
    const scenarioAbs = path.join(TARGET_DIR, source);
    if (!fs.existsSync(scenarioAbs)) {
      issues.push({ level: "error", dir: page.dir, rule: "W1",
        text: `page-spec.scenarioRef 指向的 scenario JSON 不存在：${ref}` });
      return null;
    }
    const content = fs.readFileSync(scenarioAbs, "utf8");
    checkedFiles.add(source);
    return JSON.parse(content);
  } catch (error) {
    issues.push({ level: "error", dir: page.dir, rule: "W1",
      text: `scenario JSON 读取或解析失败（${ref}）：${error.message}` });
    return null;
  }
}

function verifyScenarioForDrift(doc, absDir, ref, page, issues, profileId) {
  try {
    return verifyScenarioRender(doc, {
      readFile: (name) => {
        const target = assertProjectOwnership(TARGET_DIR, path.join(absDir, name));
        return fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
      },
    }, { scenarioRef: ref, profileId });
  } catch (error) {
    issues.push({ level: "error", dir: page.dir, rule: "W1", text: `scenario 渲染核对失败：${error.message}` });
    return null;
  }
}

function scenarioReference(spec) {
  return spec?.role === "mirror" ? "" : spec?.scenarioRef;
}

function appendScenarioDriftIssues(issues, pages, specsByDir, profileId) {
  const checkedFiles = new Set();
  for (const page of pages) {
    const absDir = path.join(TARGET_DIR, page.dir);
    const spec = specsByDir ? specsByDir.get(page.dir) : null;
    const ref = scenarioReference(spec);
    if (!ref) continue;
    const doc = loadScenarioForDrift(ref, page, issues, checkedFiles);
    if (!doc) continue;
    const result = verifyScenarioForDrift(doc, absDir, ref, page, issues, profileId);
    if (!result) continue;
    for (const error of result.errors) {
      issues.push({ level: "error", dir: page.dir, rule: "W1", text: error });
    }
    for (const drift of result.issues) {
      issues.push({
        level: "error",
        dir: page.dir,
        rule: "W1",
        text: drift.kind === "missing"
          ? `scenario 渲染产物缺失：${drift.file}（事实源 ${ref}）`
          : `${drift.file} 与 scenario 事实源漂移：手改产物必须回写 ${ref} 后重新 render`,
      });
    }
  }
  return checkedFiles;
}

function readProjectScripts() {
  const packagePath = path.join(TARGET_DIR, "package.json");
  if (!fs.existsSync(packagePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(packagePath, "utf8")).scripts || {};
  } catch {
    return {};
  }
}

function runDefinitionValidator(script) {
  const windows = process.platform === "win32";
  const command = windows ? (process.env.ComSpec || "cmd.exe") : "npm";
  const commandArgs = windows
    ? ["/d", "/s", "/c", `npm run --silent ${script}`]
    : ["run", "--silent", script];
  return spawnSync(command, commandArgs, {
    cwd: TARGET_DIR,
    encoding: "utf8",
    timeout: 180000,
    windowsHide: true,
    env: { ...process.env, WL_SKILLS_DEFINITION_VALIDATION: "1" },
  });
}

function runDefinitionValidatorOnce(resultsByScript, script) {
  const previous = resultsByScript.get(script);
  if (previous) return { result: previous, executed: false };
  const result = runDefinitionValidator(script);
  resultsByScript.set(script, result);
  return { result, executed: true };
}

function appendDefinitionValidatorIssues(issues, definitionSources, validationConfig) {
  const scripts = readProjectScripts();
  const resultsByScript = new Map();
  let executed = 0;
  for (const source of definitionSources) {
    const script = validationConfig.definitionValidatorFor(source);
    if (!script) {
      issues.push({
        level: "warn",
        dir: source,
        rule: "D3",
        text: "集中定义仅完成 import/export 委托链校验；请在 .wl-skills-validate.json 配置 definitionValidators，逐字段核对显式 dictCode 等业务语义；禁止按字段名猜字典",
      });
      continue;
    }
    const command = scripts[script];
    if (!command) {
      issues.push({
        level: "error",
        dir: source,
        rule: "S0",
        text: `definitionValidators 引用的 package.json 脚本不存在：${script}`,
      });
      continue;
    }
    if (/wl-skills(?:-kit)?(?:\.js)?\s+validate\b/.test(command)) {
      issues.push({
        level: "error",
        dir: source,
        rule: "S0",
        text: `定义语义校验脚本 ${script} 不得再次调用 wl-skills validate，避免递归`,
      });
      continue;
    }
    if (process.env.WL_SKILLS_DEFINITION_VALIDATION === "1") {
      issues.push({
        level: "error",
        dir: source,
        rule: "S0",
        text: `定义语义校验脚本 ${script} 发生递归调用，已终止`,
      });
      continue;
    }
    const validation = runDefinitionValidatorOnce(resultsByScript, script);
    const { result } = validation;
    executed += Number(validation.executed);
    if (result.error || result.status !== 0) {
      const reason = result.error
        ? result.error.message
        : `退出码 ${result.status}${result.signal ? ` / ${result.signal}` : ""}`;
      issues.push({
        level: "error",
        dir: source,
        rule: "S0",
        text: `定义语义校验脚本 ${script} 执行失败（${reason}）；请单独运行 npm run ${script} 查看明细`,
      });
      continue;
    }
    issues.push({
      level: "info",
      dir: source,
      rule: "S0",
      text: `定义语义校验已通过（package.json#scripts.${script}）`,
    });
  }
  return executed;
}

function appendTypeCheckIssues(issues, options = {}) {
  if (!typeCheck) return { ran: false, errors: 0 };
  const { runTypeCheck } = require("../lib/typescript-check.cjs");
  const result = runTypeCheck(TARGET_DIR, { ...options, required: true });
  issues.push(...result.issues);
  return { ran: result.ran, errors: result.errorCount || 0 };
}

function printValidationIssues(issues) {
  for (const issue of issues) {
    const icons = { error: "✖", info: "ℹ", warn: "⚠" };
    const location = issue.line ? `${issue.dir}:${issue.line}` : issue.dir;
    console.log("  " + (icons[issue.level] || "⚠") + " " + location + " — " + issue.text);
  }
  if (issues.length === 0) console.log("  ✔ 页面文件完整性检查通过");
  console.log("");
}

function finishValidation(issues, errors, warns, profile) {
  const blocking = issues.filter(
    (issue) => issue.level === "error" || (strict && issue.level === "warn"),
  );
  const isRobot = profile.id === "robot-admin";
  if (blocking.length > 0) printFixSuggestions(blocking, isRobot ? require("../profiles/robot-admin/fix-suggestions.cjs") : null);
  if (preCommit) return finishPreCommitValidation(issues, errors, warns, isRobot);
  if (strict) return finishStrictValidation(errors, warns);
  if (errors > 0) {
    console.log(`  ✖ 检查发现 ${errors} 个 error，命令失败；另有 ${warns} 个 warn\n`);
    process.exitCode = 1;
    return;
  }
  if (warns > 0) console.log(`  ✔ 检查通过（${warns} 个 warn 不阻断；--strict 下会阻断）\n`);
  else console.log("  ✔ 检查全部通过\n");
}

function finishPreCommitValidation(issues, errors, warns, isRobot) {
  const failCount = strict ? errors + warns : errors;
  if (failCount === 0) {
    console.log(`  ✔ pre-commit 检查通过（${issues.length} 个提示项不阻断提交）\n`);
    return;
  }
  const warnText = strict && warns > 0 ? ` + ${warns} 个 warn（strict 模式）` : "";
  console.log(`  ✖ pre-commit 检查发现 ${errors} 个 error${warnText}，提交已阻断`);
  if (isRobot) {
    console.log("  → 修复后重新暂存相关文件，并运行 wl-skills validate --pre-commit 复验\n");
  } else {
    console.log("  → 请修复后重新 git add + git commit");
    console.log("  → 如需 AI 辅助修复，请触发：规范审计 → 自动修复 → 复扫验证\n");
  }
  process.exitCode = 1;
}

function finishStrictValidation(errors, warns) {
  if (errors === 0 && warns === 0) {
    console.log("  ✔ strict 模式检查全部通过\n");
    return;
  }
  console.log(`  ✖ strict 模式检查发现 ${errors} error / ${warns} warn，CI 已阻断`);
  console.log("  → --strict 模式下 warn 也会失败，请修复\n");
  process.exitCode = 1;
}

function validationScanPath() {
  return require("../lib/validation-scope").validationScope(args, positional);
}

function printValidationHeader(scanPath) {
  const mode = preCommit ? "  [pre-commit]" : "";
  const scope = preCommit ? "（仅 staged 文件）" : "";
  console.log("");
  console.log(`  wl-skills-kit v${PKG.version}  [${command}]${mode}`);
  console.log(`  扫描目录: ${scanPath}${scope}\n`);
}

function runValidationAst(issues, scanPath, stagedSet, pageFiles) {
  const stagedFiles = preCommit && stagedSet && !stagedSet.has(DELIVERY_PROFILE_RELATIVE) ? Array.from(stagedSet) : undefined;
  const result = runAstRules(TARGET_DIR, scanPath, { stagedFiles, strict, pageFiles, requireAst: preCommit || strict });
  issues.push(...result.issues);
  return result;
}

function validationTypeSummary(result) {
  if (!typeCheck) return "";
  return result.ran
    ? `（类型检查 已执行 ${result.errors} error）`
    : "（类型检查 已跳过）";
}

function printValidationSummary(context) {
  const parts = [
    context.astPages ? `（AST 扫描 ${context.astPages}）` : "",
    context.astCacheHits || context.astCacheMisses
      ? `（AST 缓存命中 ${context.astCacheHits || 0} / 重扫 ${context.astCacheMisses || 0}）`
      : "",
    context.specPages ? `（spec-align ${context.specPages}）` : "",
    context.dictContracts ? `（字典契约 ${context.dictContracts}）` : "",
    context.components ? `（标准组件 ${context.components}）` : "",
    context.definitionValidators ? `（集中定义校验 ${context.definitionValidators}）` : "",
    validationTypeSummary(context.typeCheckResult),
  ];
  console.log(`  页面目录: ${context.pages}${parts.join("")}`);
  console.log(`  提示项: ${context.issues}\n`);
}

function countValidationIssues(issues, level) {
  if (level === "warn") {
    return issues.filter((issue) => !issue.level || issue.level === "warn").length;
  }
  return issues.filter((issue) => issue.level === level).length;
}

/**
 * 零页面分支处理（2.18.2 从 runValidate 抽出，保持圈复杂度 ≤10）。
 * 返回 true 表示已处理完毕（调用方直接 return），false 表示无页面且需报错阻断。
 */
function handleEmptyValidationPages(stagedSet, scanPath, validationConfig, allPages) {
  if (preCommit && stagedSet) {
    const relevant = hasValidationRelevantStagedFiles(stagedSet, scanPath, validationConfig, allPages);
    if (!relevant) {
      console.log("  ✔ staged 变更不涉及页面、页面契约或集中定义，跳过页面检测");
      const nonPageCode = Array.from(stagedSet).some((file) => isPathWithin(file, scanPath));
      if (nonPageCode) {
        console.log("  ℹ staged 含扫描范围内的非页面代码（共享模块等无 index.vue 的目录），默认不校验");
        console.log("    如需纳入校验，在 .wl-skills-validate.json 的 definitionValidators 登记该目录");
      }
      console.log("");
      return true;
    }
  }
  console.log("  ⚠ 未发现包含 index.vue 的页面目录");
  console.log("");
  process.exitCode = 1;
  return true;
}

function collectValidation({ scanPath, pages, pageFiles, stagedSet, validationConfig, dictionaryScope, profile }) {
  const issues = [];
  const mockFiles = validationConfig.mockPolicy === "disabled" ? [] : findMockFiles();
  const mockEndpoints = collectMockEndpoints(TARGET_DIR, mockFiles);
  for (const warning of validationConfig.warnings) {
    issues.push({ level: "warn", dir: ".wl-skills-validate.json", text: warning });
  }
  appendMockArchitectureIssues(issues, mockFiles, validationConfig.mockPolicy);
  appendAllPageIssues(issues, pages, mockFiles, mockEndpoints, validationConfig.mockPolicy);

  const componentResult = componentIssues({
    projectRoot: TARGET_DIR,
    scanPath,
    sourceFiles: preCommit && stagedSet ? Array.from(stagedSet) : pageFiles,
  });
  issues.push(...componentResult.issues);
  const dictionaries = appendDictionaryContractIssues(issues, dictionaryScope);
  const astResult = runValidationAst(issues, scanPath, stagedSet, pageFiles);
  const specResult = appendSpecIssues(issues, pages);
  const definitionValidators = appendDefinitionValidatorIssues(
    issues, specResult.definitionSources, validationConfig,
  );
  const scenarioFiles = appendScenarioDriftIssues(issues, pages, specResult.specsByDir, profile.id);
  const typeCheckResult = appendTypeCheckIssues(issues);
  return {
    issues,
    summary: {
      pages: pages.length,
      checkedFiles: [...new Set([
        ...pages.flatMap((page) => ["index.vue", "data.ts"].map((name) => path.join(page.dir, name)).filter((rel) => ownedValidationFile(TARGET_DIR, rel))),
        ...(astResult.checkedFiles || []),
        ...dictionaries.checkedFiles,
        ...scenarioFiles,
      ])],
      astPages: astResult.pages,
      astAvailable: astResult.astAvailable,
      astCacheHits: astResult.cacheHits,
      astCacheMisses: astResult.cacheMisses,
      apiBindings: astResult.apiBindingPaths?.length ? { count: astResult.apiBindingPaths.length, files: astResult.apiBindingPaths.slice(0, 20) } : undefined,
      specPages: specResult.alignedPages,
      dictContracts: dictionaries.count,
      components: componentResult.selected.length,
      definitionValidators,
      typeCheckResult,
      issues: issues.length,
    },
  };
}

let validationReceipt;

function reportJsonValidation(scanPath, summary, issues) {
  const errors = countValidationIssues(issues, "error");
  const warns = countValidationIssues(issues, "warn");
  const ok = errors === 0 && (!strict || warns === 0);
  console.log(JSON.stringify({ ok, scanPath, requestedTarget: validationScanPath(), summary: { ...summary, errors, warns },
    ...(validationReceipt ? { runId: validationReceipt.runId, executionStatus: validationReceipt.executionStatus, validationStatus: validationReceipt.validationStatus, checks: validationReceipt.checks, receiptPath: validationReceipt.recordPath } : {}),
    issues: issues.map((issue) => ({ level: issue.level || "warn", dir: issue.dir,
      rule: issue.rule || null, text: issue.text, ...(issue.line ? { line: issue.line } : {}), ...(issue.check ? { check: issue.check } : {}) })) }));
  if (!ok) process.exitCode = 1;
}

function reportEmptyValidation(scanPath, jsonOutput, stagedSet, validationConfig, allPages) {
  if (jsonOutput && !preCommit) {
    const issues = [
      { level: "error", dir: scanPath, rule: "PAGE", text: "未发现包含 index.vue 的页面目录" },
    ];
    recordValidation({ pages: 0, checkedFiles: [] }, issues);
    reportJsonValidation(scanPath, { pages: 0 }, issues);
    return;
  }
  handleEmptyValidationPages(stagedSet, scanPath, validationConfig, allPages);
}

let validationHandle;

function recordValidation(summary, issues) {
  const integration = require("../lib/task-integration");
  summary.requestedTarget = validationScanPath();
  if (command !== "validate") summary.invokedAs = command;
  validationReceipt = integration.core.finishExecution(validationHandle, integration.scopedValidationFacts(validationHandle, summary, issues, strict, readOption("--page-verifier") || undefined));
}

function requestedProfileBaseline() {
  return args.some(arg => arg === "--profile-base" || arg.startsWith("--profile-base=")) ? readOption("--profile-base") : undefined;
}

function changeRangeForValidation(profile, target) {
  const base = readOption("--changed-from");
  if (!base) return undefined;
  if (profile.id !== "robot-admin") throw new Error("--changed-from 当前支持 RobotAdmin 预设。");
  if (preCommit || target !== ".") throw new Error("--changed-from 校验整个项目的合并差异，不能同时指定子目录、文件或 --pre-commit。");
  return require("../lib/project/profile-diff.cjs").committedDiff(TARGET_DIR, base);
}

function runValidate() {
  const integration = require("../lib/task-integration");
  const target = validationScanPath();
  let scanPath = target;
  let profile;
  let changeRange;
  let scopeError;
  try {
    assertTargetProject(TARGET_DIR, target);
    const { resolveProfileForValidation } = require("../lib/project/profile-baseline.cjs");
    profile = resolveProfileForValidation(TARGET_DIR, { base: requestedProfileBaseline(), legacyStandalone: true });
    const { acceptsProfileValidationFile } = require("../lib/adapters/vue-profile-validation.cjs");
    scanPath = require("../lib/validation-scope").validationPageScope(TARGET_DIR, target, {
      acceptFile: relative => acceptsProfileValidationFile(profile, relative),
    });
    changeRange = changeRangeForValidation(profile, scanPath);
  } catch (error) {
    scopeError = error;
  }
  const opts = integration.taskOptions(TARGET_DIR, {
    runId: readOption("--run-id") || undefined, targets: [scanPath], tool: "validate", readOnlyVerification: true, profile, typecheck: typeCheck,
  });
  validationHandle = integration.core.beginExecution(opts);
  try {
    if (scopeError) throw scopeError;
    if (profile.id === "wl-jh") runValidatePipeline(scanPath, profile);
    else runProfileValidatePipeline(scanPath, profile, changeRange);
  }
  catch (error) { reportValidationFailure(error); }
  finally {
    if (!validationReceipt) validationReceipt = integration.core.finishExecution(validationHandle, { exitCode: process.exitCode || 0, validationStatus: "unverified", checks: [], summary: { reason: "Validation stopped before a page pipeline completed" } });
    console.error(integration.core.formatStatus(integration.core.readStatus(opts)));
  }
}

function reportValidationFailure(error) {
  process.exitCode = 1;
  const scanPath = validationScanPath();
  const issues = [{ level: "error", dir: scanPath, rule: "VALIDATION", text: error.message || String(error) }];
  recordValidation({ pages: 0, checkedFiles: [] }, issues);
  if (args.includes("--json") && !preCommit) reportJsonValidation(scanPath, { pages: 0 }, issues);
  else console.error(`  ✖ 校验未完成：${issues[0].text}`);
}

function hasValidationWork(pages, dictionaryScope) {
  return pages.length > 0 || (preCommit && dictionaryScope.explicit && dictionaryScope.files.length > 0);
}

function reportProfileValidation(scanPath, profile, summary, issues, jsonOutput) {
  const conflict = profile.baselineConflict;
  const { profileInfo, profileBindingGuidance } = require("../lib/project/profile-catalog.cjs");
  summary.profile = profileInfo(profile);
  const guidance = profileBindingGuidance(profile);
  if (guidance) summary.profileGuidance = guidance;
  if (conflict) {
    const status = (binding) => binding === "unbound" ? "未绑定" : binding === "legacy" ? "历史兼容" : "已绑定";
    issues.push({ level: "error", rule: "PROFILE_BINDING", dir: "package.json",
      text: `当前预设 ${conflict.active}（${status(conflict.activeStatus)}）与基线 ${conflict.commit} 的 ${conflict.approved}（${status(conflict.approvedStatus)}）不同。本次仍按已批准的规则校验。` });
  }
  summary.issues = issues.length;
  recordValidation(summary, issues);
  if (jsonOutput && !preCommit) return reportJsonValidation(scanPath, summary, issues);
  const errors = countValidationIssues(issues, "error");
  const warns = countValidationIssues(issues, "warn");
  console.log(`  Kit 预设: ${profile.id}`);
  printProfileGuidance(profile);
  printValidationSummary(summary);
  printValidationIssues(issues);
  finishValidation(issues, errors, warns, profile);
}

function runProfileValidatePipeline(scanPath, profile, changeRange) {
  const jsonOutput = args.includes("--json");
  loadValidateEngines();
  const staged = changeRange ? new Set(changeRange.entries.map(({ file }) => file)) : getValidationStagedSet();
  if (preCommit && staged === undefined) return;
  if (rejectBrokenPageEntrypoints(staged)) return;
  const { acceptsProfileValidationFile, runProfileValidation } = require("../lib/adapters/vue-profile-validation.cjs");
  const { issues, summary } = runProfileValidation(TARGET_DIR, scanPath, profile, { staged });
  const dirty = summary.checkedFiles.filter((file) => validationUnstaged.has(file));
  if (dirty.length) {
    issues.push({ level: "error", rule: "STAGED_PROFILE_INPUT", dir: ".", text: `已读取的校验输入存在未暂存修改：${dirty.join("、")}` });
  }
  if (changeRange) require("../lib/project/profile-diff.cjs").recordDiffCoverage(changeRange, summary, issues,
    file => acceptsProfileValidationFile(profile, file));
  summary.typeCheckResult = appendTypeCheckIssues(issues, { buildMode: profile.id === "robot-admin" });
  if (!jsonOutput) printValidationHeader(scanPath);
  reportProfileValidation(scanPath, profile, summary, issues, jsonOutput);
}

function runValidatePipeline(scanPath, profile) {
  const jsonOutput = args.includes("--json");
  loadValidateEngines();
  const stagedSet = getValidationStagedSet();
  if (preCommit && stagedSet === undefined) return;
  if (rejectBrokenPageEntrypoints(stagedSet)) return;
  const validationConfig = loadValidationConfig(TARGET_DIR);
  const scanDir = resolveProjectPath(TARGET_DIR, scanPath, { allowRoot: true });
  const pageFiles = fs.existsSync(scanDir) ? walkValidationFiles(scanDir, TARGET_DIR) : [];
  const allPages = scanPageDirs(scanPath, validationConfig, pageFiles);
  const pages = selectValidationPages(allPages, stagedSet, validationConfig);
  const dictionaryScope = require("../lib/dictionary-validation-scope").resolveDictionaryValidationScope(
    TARGET_DIR, scanPath, findRelevantDictContracts(scanPath), stagedSet,
  );
  if (rejectDirtyValidationInputs(pages, validationConfig, dictionaryScope)) return;
  if (!jsonOutput) printValidationHeader(scanPath);
  if (!hasValidationWork(pages, dictionaryScope)) {
    if (profile.baselineConflict) {
      reportProfileValidation(scanPath, profile, { pages: 0, checkedFiles: [] }, [], jsonOutput);
      return;
    }
    reportEmptyValidation(scanPath, jsonOutput, stagedSet, validationConfig, allPages);
    return;
  }
  const { issues, summary } = collectValidation({ scanPath, pages, pageFiles, stagedSet, validationConfig, dictionaryScope, profile });
  reportProfileValidation(scanPath, profile, summary, issues, jsonOutput);
}

// ── 修复建议映射表（P0：让开发者知道怎么修）──────────────────────────────
const FIX_SUGGESTIONS = {
  // \u6b63\u5219\u7ea7\u68c0\u67e5
  'render-type="agGrid"': {
    fix: '<BaseTable render-type="agGrid" ...>',
    ref: 'standards/12-base-table.md',
    auto: false,
  },
  'cid / :cid': {
    fix: '\u7ed9 BaseTable \u52a0 cid="{\u6a21\u5757\u7f29\u5199}-{\u529f\u80fd}"\uff0c\u5168\u5c40\u552f\u4e00',
    ref: 'standards/12-base-table.md',
    auto: false,
  },
  'defineColumns()': {
    fix: 'import { defineColumns } from "@agile-team/wl-skills-ui/runtime" \u5e76\u7528\u4e8e\u5217\u5b9a\u4e49',
    ref: 'standards/12-base-table.md',
    auto: false,
  },
  'renderOps()': {
    fix: "操作列优先复用 renderOps，已有有效的 operations 实现兼容",
    ref: 'standards/12-base-table.md',
    auto: false,
  },
  'onClick: () => {}': {
    fix: '\u586b\u5145\u5b9e\u9645\u4e8b\u4ef6\u5904\u7406\u903b\u8f91\uff0c\u6216\u8054\u52a8 code-fix \u81ea\u52a8\u4fee\u590d',
    ref: 'standards/04-coding-basics.md',
    auto: false,
  },
};

const AST_FIX_SUGGESTIONS = {
  "PROFILE-FOREIGN-IMPORT": { fix: "更换为当前预设的组件或请求入口。迁移预设前先核对项目绑定", ref: "docs/kit-profiles.md", auto: false },
  K1: { fix: "建议将较多的业务逻辑集中在 data.ts，保留简洁的视图绑定", ref: "standards/02-code-structure.md", auto: false },
  K2: { fix: "建议集中业务调用与上下文读取，现有有效放置方式兼容", ref: "standards/02-code-structure.md", auto: false },
  K3: { fix: "优先复用 BaseTable；现有有效 el-table 不要求强制替换", ref: "standards/12-base-table.md", auto: false },
  K4: { fix: '\u4fee\u6539\u91cd\u590d cid \u4e3a\u5168\u5c40\u552f\u4e00\u503c\uff08\u683c\u5f0f: {\u6a21\u5757\u7f29\u5199}-{\u529f\u80fd}\uff09', ref: 'standards/12-base-table.md', auto: true },
  K5: { fix: "使用清晰的组合函数或既有 AbstractPageQueryHook，保持查询和分页行为", ref: "standards/02-code-structure.md", auto: false },
  K6: { fix: "优先复用项目请求封装；有效的既有 axios 调用兼容，按契约核验", ref: "standards/06-security.md", auto: false },
  K7: { fix: '\u5220\u9664 eval/new Function\uff0c\u7528\u5b89\u5168\u7684\u66ff\u4ee3\u65b9\u6848', ref: 'standards/06-security.md', auto: false },
  K8: { fix: "建议三文件分离，现有有效结构兼容；避免新增空文件或转发层", ref: "standards/02-code-structure.md", auto: false },
  K9: { fix: '\u66f4\u65b0 api.md\uff0c\u786e\u4fdd URL \u4e0e data.ts API_CONFIG \u4e00\u81f4', ref: 'standards/02-code-structure.md', auto: true },
  K10: { fix: "优先评估平台组件复用，有效原生控件的事件、校验及样式可保留", ref: "standards/13-platform-components.md", auto: false },
  K11: { fix: "Store 在实际使用它的组件或组合函数中读取，明确所属 Pinia 和生命周期", ref: "standards/10-pinia.md", auto: false },
  K12: { fix: '\u5c06\u786c\u7f16\u7801 IP/URL \u79fb\u81f3 .env.* \u73af\u5883\u53d8\u91cf', ref: 'standards/07-config.md', auto: true },
  K13: { fix: '\u62c6\u5206\u9ad8\u590d\u6742\u5ea6\u51fd\u6570\uff1a\u6309\u804c\u8d23\u62bd\u53d6\u5b50\u51fd\u6570\u3001\u7528\u63d0\u524d return \u4ee3\u66ff\u5d4c\u5957 if\u3001\u67e5\u8868\u9a71\u52a8\u53d6\u4ee3 if-else \u94fe\u3001\u7b56\u7565\u6a21\u5f0f\u6d88\u9664\u591a\u5206\u652f', ref: 'standards/04-coding-basics.md', auto: false },
  K14: { fix: '\u6309 TS \u9519\u8bef\u4fee\u590d\u7c7b\u578b\uff08\u8865\u7c7b\u578b\u6807\u6ce8 / \u4fee\u6b63\u8c03\u7528\u53c2\u6570 / \u8865 any \u8fb9\u754c\u6ce8\u91ca\uff09\uff1b\u672a\u88c5 vue-tsc \u65f6\u5b89\u88c5\u540e\u7eb3\u5165 CI', ref: 'standards/09-typescript.md', auto: false },
  K20: { fix: '\u5728 app-page-container \u6839\u5bb9\u5668\u6837\u5f0f\u6216\u5176\u5f15\u5165\u7684\u5171\u4eab SCSS \u4e2d\u8bbe\u7f6e overflow:auto/scroll\uff0c\u4fdd\u7559\u552f\u4e00\u9875\u9762\u7eb5\u5411\u6eda\u52a8\u6240\u6709\u8005', ref: 'standards/14-layout-containers.md', auto: false },
  K21: { fix: '\u8865\u9f50\u9875\u9762\u6839\u5bb9\u5668\u3001Tabs\u3001el-tabs__content\u3001el-tab-pane\u3001jh-drag \u7236\u5bb9\u5668\u4e0e drager_row/col \u7684 height/min-height/flex \u9ad8\u5ea6\u94fe', ref: 'standards/14-layout-containers.md', auto: false },
  // S 系列：page-spec 约定 vs 代码确定性核对（v2.11.1+）
  S0: { fix: '\u4fee\u6b63 page-spec.json \u7ed3\u6784\uff08page/query/columns/toolbar/operations\uff09', ref: '.wl-skills/skills/core/page-codegen/SKILL.md', auto: false },
  S1: { fix: "先核实实际查询绑定与契约，解析不确定性只给建议", ref: "standards/02-code-structure.md", auto: false },
  S2: { fix: "先核实实际列绑定与 page-spec，已确认的缺列或错列需要修复", ref: "standards/12-base-table.md", auto: false },
  S3: { fix: "先核实实际工具栏与 page-spec，已确认的缺失、顺序或样式错误需要修复", ref: ".wl-skills/skills/core/page-codegen/SKILL.md", auto: false },
  S4: { fix: '\u64cd\u4f5c\u5217\u6309\u94ae\u4e0e page-spec.json operations \u4e25\u683c\u5bf9\u5e94\uff0c\u4e0d\u591a\u4e0d\u5c11', ref: '.wl-skills/skills/core/page-codegen/SKILL.md', auto: true },
  D1: { fix: '\u5c06\u9875\u9762 api.md \u7684 dict-contract \u5408\u5e76\u5230\u6a21\u5757 dicts.ts\uff0c\u4fee\u6b63\u540c value/label \u6216\u6392\u5e8f\u51b2\u7a81', ref: 'docs/dictionary-contract.md', auto: false },
  D2: { fix: '\u5c06\u9875\u9762\u5b9e\u9645\u5f15\u7528\u7684 dictCode/logicValue/useDictOpts \u7f16\u7801\u7eb3\u5165\u6a21\u5757 dicts.ts \u4e0e api.md dict-contract\uff0c\u7981\u6b62\u524d\u7aef\u81ea\u9020\u5b57\u5178\u7f16\u7801', ref: 'docs/dictionary-contract.md', auto: false },
  D3: { fix: '\u4ee5 page-spec/api.md \u7684\u663e\u5f0f dictCode \u4e3a\u51c6\u4fee\u6b63\u5b57\u6bb5\u7ed1\u5b9a\uff1b\u96c6\u4e2d\u5b9a\u4e49\u9879\u76ee\u914d\u7f6e definitionValidators\uff0c\u7981\u6b62\u6309\u5b57\u6bb5\u540d\u731c\u6d4b\u901a\u7528\u662f\u5426\u5b57\u5178', ref: 'docs/dictionary-contract.md', auto: false },
  C1: { fix: '\u5148\u6267\u884c component ensure \u9884\u89c8\uff0c\u518d\u643a\u5e26 planHash \u663e\u5f0f\u786e\u8ba4\u6309\u9700\u843d\u76d8', ref: 'skills/core/page-codegen/references/component-materialization.md', auto: false },
  C2: { fix: '\u4fee\u6b63\u7ec4\u4ef6\u76ee\u6807\u8def\u5f84\uff0c\u6216\u8865\u9f50\u8fd0\u884c\u4f9d\u8d56\u4e0e\u5fc5\u9700\u9879\u76ee\u6587\u4ef6\u540e\u91cd\u65b0\u9884\u89c8', ref: 'skills/core/page-codegen/references/component-materialization.md', auto: false },
  C3: { fix: '\u8bc4\u4f30 kit \u540c\u5951\u7ea6\u65b0\u5feb\u7167\uff1b\u9ed8\u8ba4\u4fdd\u7559\u9879\u76ee\u5f53\u524d\u5b9e\u73b0', ref: 'skills/core/page-codegen/references/component-materialization.md', auto: false },
  C4: { fix: '\u751f\u6210\u9875\u9762\u524d\u8bfb\u53d6\u9879\u76ee\u7ec4\u4ef6\u7684 Props/Events/Slots/Expose \u771f\u5b9e\u5951\u7ea6', ref: 'skills/core/page-codegen/references/component-materialization.md', auto: false },
};

function groupIssuesByRule(blockingIssues) {
  const ruleGroups = new Map();
  for (const issue of blockingIssues) {
    const key = issue.rule || guessRuleFromText(issue.text);
    if (!key) continue;
    if (!ruleGroups.has(key)) ruleGroups.set(key, []);
    ruleGroups.get(key).push(issue);
  }
  return ruleGroups;
}

function printProfileRuleSuggestion(rule, count, guide) {
  const fix = Object.hasOwn(guide.suggestions, rule) ? guide.suggestions[rule] : "按上方本次校验的诊断和项目约定修正后复验。";
  console.log(`  │  ${rule}（${count} 处） [✋需人工]`);
  console.log("  │    → " + fix);
  console.log("  │    规范 " + guide.refPath);
  console.log("  │");
  return false;
}

function printRuleSuggestion(rule, ruleIssues, profileGuide) {
  if (profileGuide) return printProfileRuleSuggestion(rule, ruleIssues.length, profileGuide);
  const suggestion = AST_FIX_SUGGESTIONS[rule] || findRegexSuggestion(ruleIssues[0].text);
  const count = ruleIssues.length;
  if (!suggestion) {
    console.log("  \u2502  " + rule + "\uff08" + count + " \u5904\uff09 [\u2753\u672a\u77e5\u89c4\u5219]");
    console.log("  \u2502    \u2192 \u8bf7\u67e5\u770b .wl-skills/standards/ \u76f8\u5173\u89c4\u8303\u6216\u89e6\u53d1\u89c4\u8303\u5ba1\u8ba1");
    console.log("  \u2502");
    return false;
  }
  const autoTag = suggestion.auto ? " [\u2705\u53ef\u81ea\u52a8\u4fee]" : " [\u270b\u9700\u4eba\u5de5]";
  console.log("  \u2502  " + rule + "\uff08" + count + " \u5904\uff09" + autoTag);
  console.log("  \u2502    \u2192 " + suggestion.fix);
  console.log("  \u2502    \u53c2\u8003: .wl-skills/" + suggestion.ref);
  console.log("  \u2502");
  return suggestion.auto;
}

function printFixSuggestions(blockingIssues, profileGuide) {
  const ruleGroups = groupIssuesByRule(blockingIssues);

  if (ruleGroups.size === 0) return;

  console.log("  \u250c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2510");
  console.log("  \u2502 \ud83d\udd27 \u4fee\u590d\u5efa\u8bae                                              \u2502");
  console.log("  \u251c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2524");

  let hasAutoFix = false;
  for (const [rule, ruleIssues] of ruleGroups.entries()) {
    hasAutoFix = printRuleSuggestion(rule, ruleIssues, profileGuide) || hasAutoFix;
  }

  console.log("  \u251c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2524");
  if (hasAutoFix) {
    console.log("  \u2502 \ud83d\ude80 \u5feb\u901f\u4fee\u590d\uff1a\u5728 AI \u7f16\u8f91\u5668\u4e2d\u8f93\u5165\uff1a                       \u2502");
    console.log("  \u2502    \"\u89c4\u8303\u5ba1\u8ba1\" \u2192 \"\u81ea\u52a8\u4fee\u590d\" \u2192 \"\u590d\u626b\u9a8c\u8bc1\"              \u2502");
  } else {
    console.log("  \u2502 \ud83d\udcdd \u8bf7\u53c2\u7167\u4e0a\u8ff0\u89c4\u8303\u6587\u6863\u624b\u52a8\u4fee\u590d                       \u2502");
  }
  console.log("  \u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2518");
  console.log("");
}

function guessRuleFromText(text) {
  for (const key of Object.keys(FIX_SUGGESTIONS)) {
    if (text.includes(key)) return key;
  }
  return null;
}

function findRegexSuggestion(text) {
  for (const [key, suggestion] of Object.entries(FIX_SUGGESTIONS)) {
    if (text.includes(key)) return suggestion;
  }
  return null;
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function collectDoctorFiles() {
  return fs.existsSync(TARGET_DIR) ? walkDir(TARGET_DIR, TARGET_DIR) : [];
}

function collectDoctorSource(files) {
  return files
    .filter((rel) => /\.(ts|vue|scss|html)$/.test(rel))
    .filter((rel) => !rel.startsWith("node_modules/"))
    .map((rel) => fs.readFileSync(path.join(TARGET_DIR, rel), "utf8"))
    .join("\n");
}

function createUiIntegrationChecks(deps, source) {
  const uiVersion = deps["@agile-team/wl-skills-ui"] || deps["@agile-team/wk-skills-ui"];
  return [
    createCheck("@agile-team/wl-skills-ui", uiVersion, uiVersion || "未安装"),
    createCheck("@element-plus/icons-vue", deps["@element-plus/icons-vue"], deps["@element-plus/icons-vue"] || "未安装"),
    createCheck("design tokens", /@agile-team\/w[lk]-skills-ui\/design\/tokens|dist\/tokens\.css/.test(source), "需引入 design tokens"),
    createCheck("styles preset", /@agile-team\/w[lk]-skills-ui\/styles/.test(source), "需引入 styles 或 skin preset"),
    createCheck("installCommonPreset", /installCommonPreset\s*\(/.test(source), "需在入口或业务 preset 中调用"),
    createCheck("defineColumns", /defineColumns\s*\(/.test(source), "页面列定义需使用 defineColumns"),
    createCheck("renderOps", /renderOps\s*\(/.test(source), "操作列需使用 renderOps"),
  ];
}

function printDoctorChecks(checks) {
  for (const item of checks) {
    const icon = item.warn ? "⚠" : statusIcon(item.ok);
    console.log(`  ${icon} ${item.name} — ${item.detail}`);
  }
}

function runDoctorUi() {
  const pkg = readJsonSafe(path.join(TARGET_DIR, "package.json"));
  const deps = pkg ? { ...pkg.dependencies, ...pkg.devDependencies } : {};
  const checks = createUiIntegrationChecks(deps, collectDoctorSource(collectDoctorFiles()));
  const failed = checks.filter((item) => !item.ok).length;
  if (failed > 0) process.exitCode = 1;
  if (args.includes("--json")) {
    console.log(JSON.stringify({ ok: failed === 0, checks, summary: { failed, total: checks.length } }, null, 2));
    return;
  }

  console.log("");
  console.log("  wl-skills-kit v" + PKG.version + "  [doctor-ui]");
  console.log("  目标目录: " + TARGET_DIR);
  console.log("");

  printDoctorChecks(checks);
  console.log("");
  console.log(
      failed === 0
        ? "  ✔ wl-skills-ui 接入检查通过"
        : "  ⚠ wl-skills-ui 接入仍有 " + failed + " 项需处理",
  );
  console.log("");
}

function parseMarkdownTable(content) {
  return content
    .split(/\r?\n/)
    .filter((line) => /^\|.*\|$/.test(line) && !/^\|\s*-+/.test(line))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}

async function runExport() {
  console.log("");
  console.log("  wl-skills-kit v" + PKG.version + "  [export]");
  console.log("  目标目录: " + TARGET_DIR);
  console.log("");

  const reportDir =
    [
      path.join(TARGET_DIR, ".wl-skills", "reports"),
      path.join(TARGET_DIR, ".github", "reports"),
    ].find((dir) => fs.existsSync(dir)) ||
    path.join(TARGET_DIR, ".wl-skills", "reports");
  const files = [
    ["菜单", "SYS_MENU_INFO.md"],
    ["字典", "SYS_DICT_INFO.md"],
    ["权限", "SYS_PERMISSION_INFO.md"],
  ];
  const sheets = [];
  let addedSheets = 0;
  for (const [sheetName, fileName] of files) {
    const full = resolveKitProjectPath(TARGET_DIR, path.join(reportDir, fileName));
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, "utf8");
    let rows = parseMarkdownTable(content);
    if (rows.length === 0)
      rows = content
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => [line]);
    sheets.push([sheetName, rows]);
    addedSheets++;
  }

  if (addedSheets === 0) {
    console.log("  ⚠ 未找到可导出的 SYS_* 报告");
    console.log("");
    process.exitCode = 1;
    return;
  }

  const outDir = path.join(reportDir, "exports");
  const outFile = resolveKitProjectPath(TARGET_DIR, path.join(outDir, "wl-skills-sys-export.xlsx"));
  if (dryRun) {
    console.log("  将导出: " + outFile);
    console.log("  sheet 数: " + addedSheets);
  } else {
    let writeXlsxFile;
    try {
      writeXlsxFile = require("write-excel-file/node");
    } catch {
      console.error(
        "  ✖ 未找到 write-excel-file 依赖，请重新安装最新 @agile-team/wl-skills-kit",
      );
      process.exit(1);
    }
    fs.mkdirSync(outDir, { recursive: true });
    await writeXlsxFile(
      sheets.map(([sheetName, rows]) => ({
        sheet: sheetName,
        data: rows,
      })),
    ).toFile(outFile);
    console.log("  ✔ 已导出: " + outFile);
    console.log("  sheet 数: " + addedSheets);
  }
  console.log("");
}

// ─── mock-clean ──────────────────────────────────────────────────────────

function mockCleanOptions() {
  return { domain: readOption("domain"), domainProvided: args.some((arg) => arg === "--domain" || arg.startsWith("--domain=")), cleanAll: args.includes("--all") };
}

function mockCleanOptionsError(options) {
  if (options.cleanAll && options.domainProvided) return "--domain 与 --all 不能同时使用";
  if (!options.domain && !options.cleanAll) return "请指定 --domain <name> 或 --all";
  return "";
}

function mockCleanTargets(mockDir, options) {
  if (!options.cleanAll) {
    if (!options.domain || options.domain === "." || options.domain === ".."
      || /[\\/:]/.test(options.domain)) {
      throw new Error("--domain 必须是 mock/ 下的单个目录名");
    }
    const domainDir = resolveProjectPath(mockDir, options.domain);
    return fs.existsSync(domainDir) ? [domainDir] : [];
  }
  return fs
    .readdirSync(mockDir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("_"))
    .map((entry) => resolveProjectPath(mockDir, entry.name));
}

function assertMockDirectoryScope(directory) {
  if (isNestedProject(TARGET_DIR, directory)) {
    throw new Error(`清理范围包含独立项目：${path.relative(TARGET_DIR, directory)}`);
  }
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) assertMockDirectoryScope(path.join(directory, entry.name));
  }
}

function removeMockTargets(targets) {
  for (const target of targets) {
    const rel = path.relative(TARGET_DIR, target);
    if (dryRun) console.log("  [dry-run] 将删除: " + rel);
    else {
      fs.rmSync(target, { recursive: true, force: true });
      console.log("  ✔ 已删除: " + rel);
    }
  }
}

function preflightMockClean(mockDir, options) {
  const targets = mockCleanTargets(mockDir, options);
  for (const target of targets) {
    assertTargetProject(TARGET_DIR, path.relative(TARGET_DIR, target));
    if (fs.lstatSync(target).isDirectory()) assertMockDirectoryScope(target);
  }
  return targets;
}

function runMockClean() {
  console.log("");
  console.log("  wl-skills-kit v" + PKG.version + "  [mock-clean]");
  console.log("");

  const mockDir = resolveKitProjectPath(TARGET_DIR, "mock");
  if (!fs.existsSync(mockDir)) {
    console.log("  ⚠ mock/ 目录不存在，无需清理");
    console.log("");
    return;
  }
  if (!fs.lstatSync(mockDir).isDirectory()) throw new Error("mock/ 必须是当前项目的实际目录");

  const options = mockCleanOptions();
  const optionsError = mockCleanOptionsError(options);
  if (optionsError) {
    console.error("  ✖ " + optionsError);
    console.error("  示例: wl-skills mock-clean --domain mdata");
    console.error("        wl-skills mock-clean --all");
    console.error("");
    process.exitCode = 1;
    return;
  }

  let toRemove;
  try {
    toRemove = preflightMockClean(mockDir, options);
  } catch (error) {
    console.error("  ✖ " + error.message);
    process.exitCode = 1;
    return;
  }
  if (!options.cleanAll && toRemove.length === 0) {
    console.log(`  ⚠ mock/${options.domain}/ 不存在\n`);
    return;
  }

  if (toRemove.length === 0) {
    console.log("  ✔ 无需清理（仅剩 _utils.ts）");
    console.log("");
    return;
  }

  removeMockTargets(toRemove);

  console.log("");
  if (!dryRun) {
    console.log("  建议：将 .env.dev 中 ENV_MOCK 改为 false");
    console.log("  然后运行 wl-skills validate 检查页面无 mock 依赖残留");
    console.log("");
  }
}

// ─── 主路由 ─────────────────────────────────────────────────────────────

// ─── 命令: fix（确定性机械修复）──────────────────────────────────────────

function runEnv() {
  console.log("");
  console.error("  ✖ env 旧标准化命令已停用，避免生成多份 .env.*");
  console.error("  → 请使用 wl-skills standard-env scan/plan/apply/verify");
  console.log("");
  process.exitCode = 1;
}

function buildStandardEnvOptions() {
  const options = {};
  for (const [flag, key] of [
    ["--profile", "profile"],
    ["--profile-file", "profileFile"],
    ["--module-name", "moduleName"],
    ["--local-api", "localApi"],
    ["--local-public", "localPublic"],
    ["--local-mode", "localMode"],
    ["--local-routes", "localRoutes"],
  ]) {
    const value = readOption(flag);
    if (value) options[key] = value;
  }
  return options;
}

function verifyStandardEnvAction(options) {
  const profile = options.profile || options.profileFile
    ? resolveStandardEnvProfile(options, TARGET_DIR)
    : undefined;
  const validation = verifyStandardEnv(TARGET_DIR, {
    profile,
    runBuild: args.includes("--build"),
  });
  return {
    action: "verify",
    root: TARGET_DIR,
    status: validation.valid ? "standard" : "invalid",
    inspection: validation.inspection,
    profile,
    moduleName: validation.inspection.module.resolved,
    warnings: validation.warnings.map((item) => item.message),
    errors: validation.errors.map((item) => item.message),
    changes: [],
    validation,
  };
}

function executeStandardEnvAction(action, options) {
  const actions = {
    scan: () => scanStandardEnv(TARGET_DIR),
    plan: () => planStandardEnv(TARGET_DIR, options),
    apply: () => applyStandardEnv(TARGET_DIR, {
      ...options,
      confirmApply: args.includes("--confirm") && !dryRun,
    }),
    verify: () => verifyStandardEnvAction(options),
  };
  return actions[action]();
}

function isStandardEnvAction(action) {
  return ["scan", "plan", "apply", "verify"].includes(action);
}

function runStandardEnv() {
  loadStandardEnvEngines();
  const action = positional[1] || "scan";
  if (!isStandardEnvAction(action)) {
    console.error("");
    console.error(`  ✖ 未知 standard-env 子命令: "${action}"`);
    console.error("  可用子命令: scan / plan / apply / verify");
    console.error("");
    process.exitCode = 1;
    return;
  }

  const options = buildStandardEnvOptions();
  let result;
  try {
    result = executeStandardEnvAction(action, options);
  } catch (error) {
    console.error("");
    console.error("  ✖ 标准环境配置失败: " + error.message);
    console.error("");
    process.exitCode = 1;
    return;
  }

  console.log("");
  console.log(formatStandardEnvResult(result));
  if (action === "apply" && !args.includes("--confirm")) {
    console.log("提示：apply 默认只预览；确认写入必须加 --confirm。");
  }
  console.log("");
  if (result.blocked || result.validation?.valid === false) process.exitCode = 1;
}

function fixTarget() {
  const flags = args.filter(arg => arg === "--target" || arg.startsWith("--target="));
  if (flags.length > 1 || positional.length > 2) throw new Error("fix 只接受一个目标文件或目录");
  const target = readOption("--target");
  if (flags.length && !target) throw new Error("--target 缺少有效路径");
  if (target && positional[1] && target !== positional[1]) throw new Error("fix 的位置目标与 --target 冲突");
  return target || positional[1] || "src/views";
}

function runFix() {
  loadFixEngines();
  const scanPath = fixTarget();
  console.log("");
  console.log("  wl-skills-kit v" + PKG.version + "  [fix]" + (dryRun ? "  [dry-run]" : ""));
  console.log("  扫描目录: " + scanPath);
  console.log("");

  const { requireKitProfile } = require("../lib/project/kit-profile.cjs");
  const profile = requireKitProfile(TARGET_DIR, { legacyStandalone: true });
  const result = runSafeFix(TARGET_DIR, scanPath, { dryRun, platformFixes: profile.id === "wl-jh" });
  if (result.files.length === 0) {
    console.log("  ✔ 未发现可自动修复的机械偏差");
    console.log("");
    return;
  }
  for (const f of result.files) {
    for (const change of f.changes) {
      console.log("  " + (dryRun ? "将修复" : "已修复") + "  " + f.rel + " — " + change);
    }
  }
  console.log("");
  console.log(
    "  " + (dryRun ? "预览" : "完成") + "：" + result.fixedCount + " 处机械修复，涉及 " + result.files.length + " 个文件",
  );
  if (!dryRun) {
    console.log("");
    console.log("  → 建议执行 wl-skills validate 复扫确认；语义级偏差仍需 AI 或人工处理");
  }
  console.log("");
}

function loadDeliveryProfile() {
  const profileFile = readOption("profile-file");
  if (!profileFile) {
    const profileName = readOption("profile", DEFAULT_DELIVERY_PROFILE.profileId);
    if (profileName !== DEFAULT_DELIVERY_PROFILE.profileId) {
      throw new Error(`未知内置交付 profile：${profileName}；自定义 profile 请使用 --profile-file`);
    }
    return DEFAULT_DELIVERY_PROFILE;
  }
  const resolved = resolveKitProjectPath(TARGET_DIR, profileFile);
  const profile = JSON.parse(fs.readFileSync(resolved, "utf8"));
  if (!profile.profileId || !profile.protocolVersion || !profile.transport?.operations) {
    throw new Error("自定义交付 profile 缺少 profileId/protocolVersion/transport.operations");
  }
  return profile;
}

function printContractResult(result) {
  if (args.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  printContractItems(result.errors, "✖", console.error);
  printContractItems(result.warnings, "⚠", console.warn);
  console.log(`  ${result.ok ? "✔" : "✖"} errors=${result.summary?.errors || 0}, warnings=${result.summary?.warnings || 0}`);
}

function printContractItems(items, symbol, logger) {
  for (const item of items || []) logger(`  ${symbol} ${item.code} ${item.location}: ${item.message}`);
}

function writeContractOutput(requested, content) {
  const output = resolveKitProjectPath(TARGET_DIR, requested);
  if (fs.existsSync(output) && !force) {
    throw new Error(`输出已存在：${requested}；确认覆盖请加 --force`);
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  if (fs.existsSync(output)) {
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "");
    fs.copyFileSync(output, `${output}.bak.${stamp}`, fs.constants.COPYFILE_EXCL);
  }
  atomicWriteFile(output, content);
  return path.relative(TARGET_DIR, output).replace(/\\/g, "/");
}

function runContractInit(profile) {
  const contract = buildStandaloneContract({
    profile,
    contractId: readOption("contract-id"),
    service: readOption("service"),
    resource: readOption("resource"),
    module: readOption("module"),
    permissionPrefix: readOption("permission-prefix"),
    entity: readOption("entity"),
    description: readOption("description"),
    externalId: readOption("external-id"),
    sourceMode: readOption("source-mode", "requirements"),
  });
  const output = readOption("output", "wl-api-contract.json");
  resolveKitProjectPath(TARGET_DIR, output);
  if (!args.includes("--confirm") || dryRun) {
    const result = { ok: true, preview: true, output, contract };
    if (args.includes("--json")) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`  预览：将创建 ${output}`);
      console.log("  默认不写入；确认后执行同一命令并加 --confirm");
    }
    return;
  }
  const written = writeContractOutput(output, `${JSON.stringify(contract, null, 2)}\n`);
  if (args.includes("--json")) console.log(JSON.stringify({ ok: true, preview: false, output: written, contract }, null, 2));
  else console.log(`  ✔ 已创建独立 API 契约：${written}`);
}

function reportContractValidation(result) {
  printContractResult(result);
  if (!result.ok) process.exitCode = 1;
}

function runContractValidate(profile) {
  const input = readOption("input") || positional[2];
  if (!input) throw new Error("contract validate 缺少 --input <file>");
  reportContractValidation(validateApiContract(
    readApiContract(resolveKitProjectPath(TARGET_DIR, input)),
    { profile, strict },
  ));
}

function runContractCompare(profile) {
  const left = readOption("left");
  const right = readOption("right");
  if (!left || !right) throw new Error("contract compare 需要 --left <file> --right <file>");
  reportContractValidation(compareApiContracts(
    readApiContract(resolveKitProjectPath(TARGET_DIR, left)),
    readApiContract(resolveKitProjectPath(TARGET_DIR, right)),
    { profile, strict },
  ));
}

function runContractRender(profile) {
  const input = readOption("input");
  if (!input) throw new Error("contract render 缺少 --input <file>");
  const contract = readApiContract(resolveKitProjectPath(TARGET_DIR, input));
  const validation = validateApiContract(contract, { profile, strict });
  if (!validation.ok) {
    reportContractValidation(validation);
    return;
  }
  const output = readOption("output", "api.md");
  resolveKitProjectPath(TARGET_DIR, output);
  if (!args.includes("--confirm") || dryRun) {
    if (args.includes("--json")) console.log(JSON.stringify({ ok: true, preview: true, output }, null, 2));
    else console.log(`  预览：将从 ${input} 渲染 ${output}；确认写入请加 --confirm`);
    return;
  }
  const written = writeContractOutput(output, renderApiMarkdown(contract));
  if (args.includes("--json")) console.log(JSON.stringify({ ok: true, preview: false, output: written }, null, 2));
  else console.log(`  ✔ 已生成：${written}`);
}

function runContractAction(action, profile) {
  const actions = {
    profile: () => console.log(JSON.stringify(profile, null, 2)),
    init: () => runContractInit(profile),
    validate: () => runContractValidate(profile),
    compare: () => runContractCompare(profile),
    render: () => runContractRender(profile),
  };
  if (!actions[action]) throw new Error(`未知 contract 子命令：${action}`);
  actions[action]();
}

function runContract() {
  loadContractEngines();
  try {
    runContractAction(positional[1] || "profile", loadDeliveryProfile());
  } catch (error) {
    console.error(`  ✖ API 契约失败：${error.message}`);
    process.exitCode = 1;
  }
}

function templateAction() {
  return positional.slice(1).find((value) => ["extract", "mirror", "validate", "search", "diff", "audit"].includes(value)) || "extract";
}

function runTemplateMirror() {
  const { buildPageMirror, writePageMirror } = require("../lib/page-mirror");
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
  loadTemplateEngines();
  try {
    const action = templateAction();
    const inputPath = readOption("path", "src/views");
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
  const { inspectPageMirror } = require("../lib/page-mirror");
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
  loadTemplateEngines();
  try {
    const snapshot = buildProjectSnapshot(TARGET_DIR, {
      scanPath: readOption("path", "src/views"),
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

function requestedComponentNames() {
  return readOption("components")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

async function runComponent() {
  loadComponentEngines();
  const result = await runComponentCommand({
    action: positional[1] || "check",
    projectRoot: TARGET_DIR,
    components: requestedComponentNames(),
    all: args.includes("--all"),
    confirm: args.includes("--confirm"),
    dryRun,
    json: args.includes("--json"),
    planHash: readOption("plan-hash"),
    version: PKG.version,
  });
  if (!result.ok) process.exitCode = 1;
}

const wlCommands = new Set(["doctor-ui", "export", "mock-clean", "env", "standard-env", "contract", "flow", "component", "template", "snapshot"]);
if (wlCommands.has(command)) {
  try {
    assertTargetProject(TARGET_DIR, ".");
    const profile = requireKitProfile(TARGET_DIR, { legacyStandalone: true });
    if (profile.id !== "wl-jh") throw new Error(`Kit 预设 ${profile.id} 尚未提供 ${command} 能力；可用入口以项目预设目录为准`);
  } catch (error) { console.error(error.message); process.exit(1); }
}

switch (command) {
  case "task":
  case "route":
  case "explain":
  case "status":
  case "doctor-host":
    require("../lib/task-integration").taskCli(command, args.slice(1), TARGET_DIR);
    break;
  case "protocol":
    require("../lib/protocol-cli").runCli(args.slice(1)).then((code) => { process.exitCode = code; }, (error) => {
      console.error(`协议入口异常：${error.message}`);
      process.exitCode = 2;
    });
    break;
  case "init":
  case "update":
  case "diff":
    runInstallEntry().catch((error) => {
      console.error(`  ✖ ${command} 未完成：${error.message}`);
      process.exitCode = 1;
    });
    break;
  case "clean":
    try { runClean(); } catch (error) { console.error(`  ✖ 清理未执行：${error.message}`); process.exitCode = 1; }
    break;
  case "check":
    try { runCheck(); } catch (error) { console.error(`  ✖ 检查未完成：${error.message}`); process.exitCode = 1; }
    break;
  case "profile":
    try { runProfile(); } catch (error) { console.error(error.message); process.exitCode = 1; }
    break;
  case "validate":
  case "validate-page":
    runValidate();
    break;
  case "verify-project":
    require("../lib/commands/verify-project.cjs").verifyProjectCli(TARGET_DIR, args.slice(1)).then(code => {
      process.exitCode = code;
    });
    break;
  case "doctor-ui":
    runDoctorUi();
    break;
  case "export":
    runExport().catch((e) => {
      console.error("  ✖ 导出失败: " + (e && e.message ? e.message : e));
      process.exit(1);
    });
    break;
  case "mock-clean":
    try { runMockClean(); } catch (error) { console.error(`  ✖ Mock 清理未执行：${error.message}`); process.exitCode = 1; }
    break;
  case "fix":
    try { runFix(); } catch (error) {
      console.error(`  ✖ 修复未执行：${error.message}`);
      process.exitCode = 1;
    }
    break;
  case "env":
    runEnv();
    break;
  case "standard-env":
    runStandardEnv();
    break;
  case "contract":
    runContract();
    break;
  case "flow":
    require("../lib/flow-template/cli").runFlowCli(args, TARGET_DIR).then((code) => {
      process.exitCode = code;
    });
    break;
  case "component":
    runComponent().catch((error) => {
      console.error(`  ✖ 标准业务组件处理失败：${error.message}`);
      process.exitCode = 1;
    });
    break;
  case "template":
    runTemplate();
    break;
  case "snapshot":
    runSnapshot();
    break;
  case "scenario":
    require("../lib/commands/scenario.js").runScenario({
      projectRoot: TARGET_DIR, action: positional[1], input: readOption("input") || positional[2],
      output: readOption("output"), page: readOption("page"), track: readOption("track"),
      serviceShort: readOption("service"), resourceName: readOption("resource"),
      tableCid: readOption("table-cid"), pageAbbr: readOption("page-abbr"), dryRun, force,
      confirm: args.includes("--confirm"), jsonOutput: args.includes("--json"),
      runId: readOption("--run-id") || process.env.WL_TASK_RUN_ID,
    });
    break;
  default:
    console.error(
      '  ✖ 未知命令: "' + command + '"，请使用 --help 查看可用命令',
    );
    process.exit(1);
}
