"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { resolveProjectPath } = require("../project-path.js");
const { assertTargetProject } = require("../project/target-scope.cjs");
const { requireKitProfile, kitScenarioActions } = require("../project/kit-profile.cjs");
const { writeScenarioFiles } = require("../scenario-file-writer.js");
const { compileScenario, validateScenarioForProfile, scenarioProjectRequirements, scenarioGenerationGaps, verifyScenarioRender } = require("../scenario-compiler.js");

function scenarioPath(projectRoot, requested) {
  const target = resolveProjectPath(projectRoot, requested);
  assertTargetProject(projectRoot, target);
  return target;
}

// ─── scenario：领域场景模板（JSON 事实源 → 双轨确定性渲染） ───────────────

function readScenarioInput({ projectRoot, input }) {
  if (!input) throw new Error("scenario 缺少 --input <scenario.json>");
  const abs = scenarioPath(projectRoot, input);
  if (!fs.existsSync(abs)) throw new Error(`scenario 输入不存在：${input}`);
  return { abs, doc: JSON.parse(fs.readFileSync(abs, "utf8")) };
}

function reportScenarioFailure(context, title, errors) {
  if (context.jsonOutput) {
    console.log(JSON.stringify({ ok: false, errors }));
  } else {
    console.log(`  ✖ ${title}：`);
    for (const error of errors) console.log(`    - ${error}`);
  }
  process.exitCode = 1;
}

function requestedPagination(context, doc) {
  if (doc.renderTrack !== "codegen" || !["list", "tree-list", "master-detail"].includes(doc.pattern)) return null;
  return context.profile?.options?.components?.pagination;
}

function tableMismatch(decision, doc) {
  const pattern = decision?.pageDelivery?.pattern;
  if (pattern && pattern !== doc.pattern) return `当前任务要求 ${pattern}，场景为 ${doc.pattern}。请核对是否需要只读行详情并同步场景。`;
  const expected = decision?.pageDelivery?.tableComponent;
  const actual = doc.tableComponent ?? "C_Table";
  if (!expected || expected === actual) return null;
  return `当前任务使用 ${expected}，场景使用 ${actual}。请核对场景顶层 tableComponent 或重新确认本次任务的组件。`;
}

function plannedTableGap(context, doc) {
  if (!context.runId) return null;
  const { core, taskOptions } = require("../task-integration.js");
  const opts = taskOptions(context.projectRoot, { runId: context.runId });
  return tableMismatch(core.readStatus(opts).decision, doc);
}

function scenarioReadiness(context, doc, profileId, decision) {
  const errors = validateScenarioForProfile(doc, { profileId });
  if (errors.length) return { errors, gaps: [] };
  const gaps = validateScenarioForProfile(doc, { profileId, requireImplemented: true });
  const component = requestedPagination(context, doc);
  if (component && (doc.paginationComponent || "jh-pagination") !== component) {
    gaps.push(`当前项目的分页组件为 ${component}。请在场景中声明 paginationComponent="${component}" 后再生成，旧产物可用 scenario verify 复核。`);
  }
  gaps.push(...scenarioGenerationGaps(doc, { profileId, projectRoot: context.projectRoot }));
  const mismatch = profileId === "robot-admin" && (decision ? tableMismatch(decision, doc) : plannedTableGap(context, doc));
  if (mismatch) gaps.push(mismatch);
  const dependencies = new Set();
  gaps.push(...checkScenarioProjectRequirements(context.projectRoot, doc, profileId, dependencies));
  if (doc.renderTrack === "runtime") gaps.push(...checkRuntimeRenderer(context.projectRoot, doc));
  return { errors, gaps, dependencies };
}

function runScenarioValidate(context, profileId) {
  const { doc } = readScenarioInput(context);
  const { errors, gaps } = scenarioReadiness(context, doc, profileId);
  if (errors.length) return reportScenarioFailure(context, "scenario 校验失败", errors);
  if (context.jsonOutput) {
    console.log(JSON.stringify({ ok: true, ready: gaps.length === 0, gaps }));
    return;
  }
  console.log("  ✔ scenario 结构合法");
  for (const gap of gaps) console.log(`  ⚠ 生成前需要处理：${gap}`);
}

function resolveRendererAbs(projectRoot, renderer) {
  const target = renderer.startsWith("@/") ? path.join("src", renderer.slice(2)) : renderer;
  return scenarioPath(projectRoot, target);
}

function checkRuntimeRenderer(projectRoot, doc) {
  const { renderer } = doc.requires;
  const rendererAbs = resolveRendererAbs(projectRoot, renderer);
  if (fs.existsSync(rendererAbs)) return [];
  return [
    `runtime 轨渲染器不存在：${renderer}（${path.relative(projectRoot, rendererAbs)}）`,
    "请先在项目内提供 PatternPageRenderer 组件，或改用 --track codegen 生成全代码",
  ];
}

function previewScenarioRender(files, output, track) {
  console.log(`  预览（track=${track}）：将写入 ${files.length} 个文件到 ${output}`);
  for (const file of files) console.log(`    - ${file.name}`);
  console.log("  默认不写入；确认后执行同一命令并加 --confirm");
}

function reportScenarioRender(files, profileId) {
  for (const name of files) console.log(`  ✔ 已生成：${name}`);
  const instructions = profileId === "wl-jh"
    ? "请用已确认接口编写或复用 api.md，再执行页面检查、项目类型检查和交互验收。"
    : "请执行页面检查、项目类型检查和交互验收。";
  console.log(`  ${instructions} 页面检查命令为 wl-skills validate-page <生成目录>。`);
}

function scenarioRefFor(projectRoot, outputDir, input) {
  // page-spec 内的 scenarioRef 以页面目录为基准（项目移动/重命名 cwd 无关）
  return path
    .relative(path.resolve(projectRoot, outputDir), path.resolve(projectRoot, input))
    .replace(/\\/g, "/");
}

function planScenarioRender(context, doc, inputPath, profileId) {
  const { projectRoot, track, input } = context;
  const output = context.output || doc.dir;
  if (!output) throw new Error("scenario render 需要 --output <dir> 或 scenario 声明 dir");
  const outputDir = path.relative(projectRoot, scenarioPath(projectRoot, output)).replace(/\\/g, "/");
  const result = compileScenario(doc, { track: track || undefined, scenarioRef: scenarioRefFor(projectRoot, output, input), outputDir, profileId });
  if (!result.ok) return result;
  const files = Object.entries(result.files).map(([name, content]) => {
    const fullName = path.join(output, name);
    assertSeparateOutput(projectRoot, inputPath, fullName);
    return { name: fullName, content };
  });
  return { ...result, output, files };
}

function assertGenerationTask(status, outputDir, projectRoot) {
  const { decision } = status;
  if (status.planStale || decision?.status !== "matched" || decision.action?.mode !== "apply"
      || !decision.selectedSkills.includes("page-codegen") || decision.pageDelivery?.stage !== "produce-code") {
    throw new Error("当前任务未批准此页面生成。请核对项目预设、组件要求和任务目标，再用同一 runId 明确生成需求。");
  }
  assertOutputScope(status.targets, outputDir, projectRoot);
}

function assertOutputScope(targets, outputDir, projectRoot) {
  const { isWithin } = require("../project-path.js");
  const output = path.resolve(projectRoot, outputDir);
  if (targets.length && !targets.some(target => isWithin(path.resolve(projectRoot, target), output))) {
    throw new Error("输出目录超出当前任务的页面范围，请重新核对输出位置。");
  }
}

// 仅绑定任务的复验需要项目当前实现。独立的历史核验继续逐字节比较。
function bindVerificationInputs(context, opts, doc, profileId, decision) {
  const { errors, gaps, dependencies } = scenarioReadiness(context, doc, profileId, decision);
  if (errors.length || gaps.length) throw new Error([...errors, ...gaps].join("。"));
  opts.configFiles.push(...dependencies);
}

function prepareScenarioExecution(context, profileId, opts, outputDir, core, doc) {
  const status = core.readStatus(opts);
  if (opts.tool === "scenario-render") assertGenerationTask(status, outputDir, context.projectRoot);
  if (profileId === "robot-admin") {
    const mismatch = tableMismatch(status.decision, doc);
    if (mismatch) throw new Error(mismatch);
    if (opts.readOnlyVerification && status.decision?.pageDelivery?.pattern) {
      bindVerificationInputs(context, opts, doc, profileId, status.decision);
    }
    opts.ruleFiles.push(__filename, ...["list-generator.cjs", "list-detail.cjs", "list-project-readiness.cjs", "list-api-types.cjs"]
      .map(name => path.resolve(__dirname, "../../profiles/robot-admin/templates", name)));
    return;
  }
  if (doc.generator?.revision === 5) bindFormInputs(context, opts, doc, profileId);
  bindCompanyRules(opts);
}

function bindFormInputs(context, opts, doc, profileId) {
  if (opts.readOnlyVerification) bindVerificationInputs(context, opts, doc, profileId);
  opts.ruleFiles.push(require.resolve("../../profiles/wl-jh/templates/form-editor.cjs"),
    require.resolve("../../profiles/wl-jh/templates/form-contract.cjs"));
}

function bindCompanyRules(opts) {
  opts.ruleFiles.push(__filename, require.resolve("../scenario-template.js"), require.resolve("../../files/.wl-skills/contracts/wl-scenario-template.schema.json"),
    ...["scenario-compiler.js", "scenario-compiler-pinned.cjs", "generation-readiness.cjs", "scenario-emitters-extra.js", "master-detail.cjs", "pagination.cjs"]
    .map(name => path.resolve(__dirname, "../../profiles/wl-jh/templates", name)));
}

function scenarioExecution(context, { profileId, tool, outputDir, input, doc, dependencies = [] }, operation) {
  if (!context.runId) return { result: operation() };
  const { core, taskOptions } = require("../task-integration.js");
  const opts = taskOptions(context.projectRoot, { runId: context.runId, tool, targets: [outputDir, input] });
  const requested = profileId || "wl-jh";
  if (tool === "scenario-verify" && opts.profile.id !== requested) return { result: operation() };
  if (!opts.profile.valid || opts.profile.id !== requested) throw new Error("任务预设与当前页面生成器不一致。");
  opts.readOnlyVerification = tool === "scenario-verify";
  prepareScenarioExecution(context, requested, opts, outputDir, core, doc);
  opts.configFiles = [...new Set([...opts.configFiles, ...dependencies])];
  return runWithReceipt(core, opts, outputDir, operation);
}

function runWithReceipt(core, opts, outputDir, operation) {
  const handle = core.beginExecution(opts);
  try {
    const result = operation();
    const receipt = core.finishExecution(handle, { exitCode: result.ok === false ? 1 : 0, validationStatus: "unverified",
      summary: { outputDir, ...(opts.readOnlyVerification ? { filesMatch: result.ok } : {}) }, artifacts: result.files || [] });
    return { result, receipt };
  } catch (error) {
    core.finishExecution(handle, { exitCode: 1, validationStatus: "unverified", summary: { outputDir }, errorCode: error.code || error.name });
    throw error;
  }
}

function scenarioRunId(receipt) {
  return receipt ? { runId: receipt.runId, receiptPath: receipt.recordPath } : {};
}

function runScenarioRender(context, profileId) {
  const { doc, abs } = readScenarioInput(context);
  const { errors, gaps, dependencies } = scenarioReadiness(context, doc, profileId);
  if (errors.length + gaps.length) return reportScenarioFailure(context, "生成前检查未通过", [...errors, ...gaps]);
  const result = planScenarioRender(context, doc, abs, profileId);
  if (!result.ok) return reportScenarioFailure(context, "scenario render 失败", result.errors);
  const preview = context.dryRun || !context.confirm;
  if (preview) {
    if (context.jsonOutput) console.log(JSON.stringify({ ok: true, state: "preview", validationStatus: "unverified", track: result.track,
      files: result.files.map(file => file.name) }));
    else previewScenarioRender(result.files, result.output, result.track);
    return;
  }
  const outputDir = path.relative(context.projectRoot, scenarioPath(context.projectRoot, result.output)).replace(/\\/g, "/");
  const { result: written, receipt } = scenarioExecution(context, { profileId, tool: "scenario-render", outputDir, input: abs, doc, dependencies },
    () => ({ files: writeScenarioFiles(context.projectRoot, result.files, { force: context.force }) }));
  if (context.jsonOutput) console.log(JSON.stringify({ ok: true, state: "generated", validationStatus: "unverified", track: result.track,
    files: written.files, ...scenarioRunId(receipt) }));
  else reportScenarioRender(written.files, profileId);
}

const MAX_REQUIREMENT_SOURCE = 256 * 1024;

function requirementSourceReader(projectRoot, dependencies) {
  const sources = new Map();
  return relativePath => {
    const absolute = scenarioPath(projectRoot, relativePath);
    if (sources.has(absolute)) return sources.get(absolute);
    const stats = fs.statSync(absolute, { throwIfNoEntry: false });
    const source = stats?.isFile() && stats.size <= MAX_REQUIREMENT_SOURCE ? fs.readFileSync(absolute, "utf8") : null;
    if (source !== null) dependencies.add(absolute);
    sources.set(absolute, source);
    return source;
  };
}

function inspectRequirement(projectRoot, requirement, readSource) {
  for (const candidate of requirement.candidates) {
    const abs = scenarioPath(projectRoot, candidate);
    const stats = fs.statSync(abs, { throwIfNoEntry: false });
    if (!stats?.isFile()) continue;
    if (!requirement.inspect) return null;
    const source = readSource(candidate);
    if (source === null) return `${candidate} 无法读取或超出生成前检查大小，请绑定项目内较小的实现文件`;
    return requirement.inspect(source, candidate, readSource);
  }
  return `场景源项目缺少 ${requirement.label}；请绑定项目内已存在的实现`;
}

function checkScenarioProjectRequirements(projectRoot, doc, profileId, dependencies) {
  const requirements = scenarioProjectRequirements(doc, { profileId, projectRoot });
  if (requirements.length === 0) return [];
  const readSource = requirementSourceReader(projectRoot, dependencies);
  return requirements.map(requirement => inspectRequirement(projectRoot, requirement, readSource)).filter(Boolean);
}

function assertSeparateOutput(projectRoot, inputPath, output) {
  const target = scenarioPath(projectRoot, output);
  if (target === inputPath || (fs.existsSync(target) && fs.realpathSync(target) === fs.realpathSync(inputPath))) {
    throw new Error(`场景输出不能覆盖输入文件：${output}`);
  }
}

function runScenarioExtract({ projectRoot, page: pageDir, output, dryRun, force, jsonOutput }) {
  const { extractScenario } = require("../scenario-extract");
  const { readPageSpec } = require("../page-spec");
  if (!pageDir) throw new Error("scenario extract 缺少 --page <dir>");
  const abs = scenarioPath(projectRoot, pageDir);
  const readIfExists = (name) => {
    const p = scenarioPath(projectRoot, path.join(abs, name));
    return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
  };
  scenarioPath(projectRoot, path.join(abs, "page-spec.json"));
  const inputs = {
    dataContent: readIfExists("data.ts"),
    vueContent: readIfExists("index.vue"),
    definitionContent: readIfExists("definition.ts"),
    pageSpec: readPageSpec(abs).spec,
  };
  if (!inputs.dataContent) throw new Error(`页面目录缺少 data.ts：${pageDir}`);
  const pageAbbr = path.basename(abs).replace(/[^a-z0-9]+/gi, "").slice(0, 8) || "page";
  const { doc, warnings } = extractScenario({
    ...inputs,
    options: { fallbackTableCid: `${pageAbbr}-${Date.now().toString(36)}` },
  });
  for (const warning of warnings) (jsonOutput ? console.error : console.log)(`  ⚠ ${warning}`);
  const json = JSON.stringify(doc, null, 2) + "\n";
  if (output && !dryRun) return writeScenarioExtract({ projectRoot, abs, output, force, jsonOutput }, json);
  if (jsonOutput) {
    console.log(json);
    return;
  }
  console.log(`  预览：scenario JSON（${doc.pattern}/${doc.renderTrack} 轨）已提取，加 --output <file> 落盘`);
  console.log(`  定点验证：scenario render --input <file> 后与源页面 diff`);
}

function writeScenarioExtract({ projectRoot, abs, output, force, jsonOutput }, json) {
  for (const file of ["data.ts", "index.vue", "definition.ts", "page-spec.json"]) {
    const source = path.join(abs, file);
    if (fs.existsSync(source)) assertSeparateOutput(projectRoot, source, output);
  }
  const [written] = writeScenarioFiles(projectRoot, [{ name: output, content: json }], { force });
  if (jsonOutput) console.log(json);
  else console.log(`  ✔ 已提取：${written}`);
}

function runScenarioVerify(context) {
  const { projectRoot, page: pageDir, input } = context;
  const { doc, abs: inputPath } = readScenarioInput(context);
  if (!pageDir) throw new Error("scenario verify 缺少 --page <dir>");
  const outputDir = path.relative(projectRoot, scenarioPath(projectRoot, pageDir)).replace(/\\/g, "/");
  const ref = scenarioRefFor(projectRoot, pageDir, input);
  const { result, receipt } = scenarioExecution(context,
    { profileId: doc.generator?.profile, tool: "scenario-verify", outputDir, input: inputPath, doc }, () => verifyScenarioRender(doc, {
    readFile: (name) => {
      const abs = scenarioPath(projectRoot, path.resolve(projectRoot, pageDir, name));
      return fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
    },
    }, { scenarioRef: ref, outputDir }));
  if (context.jsonOutput) {
    console.log(JSON.stringify({ ...result, ...scenarioRunId(receipt) }));
    if (!result.ok) process.exitCode = 1;
  } else reportScenarioVerify(result, pageDir);
}

function writeFromSpecOutput(context, inputPath, json) {
  const { projectRoot, output, force } = context;
  assertSeparateOutput(projectRoot, inputPath, output);
  const [written] = writeScenarioFiles(projectRoot, [{ name: output, content: json }], { force });
  if (context.jsonOutput) return console.log(json);
  console.log(`  ✔ 已生成：${written}`);
  console.log("  下一步：实现 notes 中的 TODO handler → scenario validate → render --confirm");
}

function pinPagination(context, doc) {
  const pagination = requestedPagination(context, doc);
  if (pagination && pagination !== "jh-pagination") doc.paginationComponent = pagination;
}

function runScenarioFromSpec(context) {
  const { projectRoot, input, output, dryRun, confirm, jsonOutput, serviceShort, resourceName, tableCid, pageAbbr } = context;
  const { scenarioFromPageSpec } = require("../scenario-fromspec");
  const { normalizePageSpec } = require("../page-spec");
  if (!input) throw new Error("scenario from-spec 缺少 --input <page-spec.json>");
  const abs = scenarioPath(projectRoot, input);
  if (!fs.existsSync(abs)) throw new Error(`page-spec 不存在：${input}`);
  const spec = normalizePageSpec(JSON.parse(fs.readFileSync(abs, "utf8")));
  const result = scenarioFromPageSpec(spec, {
    serviceShort, resourceName, tableCid, pageAbbr,
  });
  for (const warning of result.warnings) (jsonOutput ? console.error : console.log)(`  ⚠ ${warning}`);
  if (result.errors.length) return reportScenarioFailure(context, "转换后校验未通过，请补齐参数", result.errors);
  pinPagination(context, result.doc);
  const json = JSON.stringify(result.doc, null, 2) + "\n";
  if (output && confirm && !dryRun) {
    writeFromSpecOutput(context, abs, json);
    return;
  }
  if (jsonOutput) {
    console.log(json);
    return;
  }
  console.log(`  预览：scenario JSON（${result.doc.pattern}/${result.doc.renderTrack} 轨）转换成功；加 --output <file> --confirm 落盘`);
}

function reportScenarioVerify(result, pageDir) {
  for (const error of result.errors || []) console.log(`  ✖ ${error}`);
  for (const issue of result.issues || []) {
    const reason = issue.kind === "missing" ? "产物缺失" : "与 JSON 事实源漂移（疑似手改产物未回写 scenario JSON）";
    console.log(`  ✖ ${path.posix.join(pageDir, issue.file)}：${reason}`);
  }
  if (result.ok) {
    console.log(`  ✔ scenario 渲染产物与 ${pageDir} 字节级一致（零漂移）`);
    return;
  }
  process.exitCode = 1;
}

function runScenario(context) {
  const { projectRoot, action } = context;
  try {
    const actions = {
      validate: runScenarioValidate,
      render: runScenarioRender,
      extract: runScenarioExtract,
      verify: runScenarioVerify,
      "from-spec": runScenarioFromSpec,
    };
    if (!Object.hasOwn(actions, action)) {
      throw new Error("用法：wl-skills scenario <validate|render|extract|verify|from-spec>（见 --help）");
    }
    if (action === "verify") return actions.verify(context);
    const profile = requireKitProfile(projectRoot, { legacyStandalone: true });
    if (!kitScenarioActions(profile).includes(action)) {
      const guidance = profile.id === "robot-admin" ? "；RobotAdmin 普通列表请直接声明 scenario JSON" : "";
      throw new Error(`预设 ${profile.id} 暂未实现 scenario ${action}${guidance}`);
    }
    actions[action]({ ...context, profile }, profile.id);
  } catch (error) {
    if (context.jsonOutput) return reportScenarioFailure(context, "scenario 命令失败", [error.message]);
    console.error(`  ✖ scenario 命令失败：${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { runScenario };
