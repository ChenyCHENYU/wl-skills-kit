"use strict";
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const test = require('node:test');
const workspace = require('../support/workspace-root.cjs');
const core = require('../support/task-observability.cjs');
const names = ['design', 'kit', 'ui', 'bd', 'test'];
const bins = { design: 'wl-skills-design.js', kit: 'wl-skills.js', ui: 'wl-ui.js', bd: 'wl-skills-bd.js', test: 'wl-skills-test.js' };
const tasks = { design: '编写需求说明书', kit: '前端代码审查', ui: 'UI扫描', bd: '模块上下文', test: '接入测试' };
const states = new Set(['matched', 'baseline', 'ambiguous', 'gap', 'not-applicable', 'needs-context']);
function execute(command, args, cwd, allowed = [0]) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  assert.ok(allowed.includes(result.status), `${command} ${args.join(' ')}\n${result.error || ''}\n${result.stderr}\n${result.stdout.slice(-4000)}`);
  return result.stdout;
}
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wl-observation-adapter-')));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"observation-fixture","private":true}');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# User-owned task instructions\n');
  const foreign = '.agents/skills/company/SKILL.md';
  fs.mkdirSync(path.dirname(path.join(root, foreign)), { recursive: true });
  fs.writeFileSync(path.join(root, foreign), 'Company workflow survives.\n');
  return root;
}
function call(name, source, command, project, extra = [], allowed = [0]) {
  const args = [path.join(source, 'bin', bins[name]), command];
  if (name === 'design') args.push('--target', project);
  if (name === 'bd') args.push('--target', project);
  if (name === 'ui' || name === 'kit') args.push('--project', project);
  return execute(process.execPath, [...args, ...extra], project, allowed);
}
function install(name, source, project, editors = 'all') {
  const extra = ['--hosts', editors];
  if (name === 'ui') extra.push('--profile', 'native-element', '--skills-only');
  if (name === 'bd') {
    const preview = JSON.parse(call(name, source, 'init', project, [...extra, '--json']));
    extra.push('--json', '--confirm', '--plan-hash', preview.planHash);
  }
  call(name, source, 'init', project, extra);
}
function applyMcpUpdate(name, source, project, options = []) {
  if (name === 'bd') {
    const preview = JSON.parse(call(name, source, 'update', project, [...options, '--json']));
    assert.match(preview.planHash, /^[a-f0-9]{64}$/);
    options = [...options, '--confirm', '--plan-hash', preview.planHash];
  }
  call(name, source, 'update', project, options);
}
function verifyRelocation(name, source, project) {
  const config = '.codex/config.toml', userPrefix = '# independent user settings\n[profiles.user]\nmodel = "example"\n';
  fs.mkdirSync(path.dirname(path.join(project, config)), { recursive: true });
  const file = path.join(project, config);
  const originalBody = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  fs.writeFileSync(file, userPrefix + originalBody);
  applyMcpUpdate(name, source, project, ['--mcp', '--hosts', 'codex,zcode']);
  const original = fs.readFileSync(path.join(project, config), 'utf8');
  const copied = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-relocated project-'));
  const root = fs.realpathSync(copied);
  try {
    fs.cpSync(project, root, { recursive: true, verbatimSymlinks: true });
    const local = path.join(root, path.relative(project, source));
    const diagnose = (host = 'codex') => JSON.parse(call(name, local, 'doctor-host', root, ['--host', host, '--json'], [0, 1]));
    const moved = diagnose();
    assert.equal(moved.mcpConfiguration.status, 'managed-project-relocated', JSON.stringify(moved.mcpConfiguration));
    assert.match(moved.summary, /MCP 仍指向旧目录/);
    assert.doesNotMatch(moved.summary, /静态入口就绪|MCP 已配置/);
    assert.deepEqual(moved.mcpConfiguration.relocation, { previousProjectRoot: project, projectRoot: root });
    assert.equal(moved.mcpConnection, 'unverified');
    const preview = moved.nextActions.find(action => action.code === 'repair-relocated-project-mcp');
    assert.equal(preview.cwd, root);
    assert.ok(preview.argv.includes('--dry-run'));
    assert.equal(preview.argv.at(-1), root);
    if (name === 'bd') assert.match(preview.message, /--confirm --plan-hash <planHash>/);
    execute(preview.argv[0], preview.argv.slice(1), preview.cwd);
    assert.equal(fs.readFileSync(path.join(root, config), 'utf8'), original, 'preview does not write');
    applyMcpUpdate(name, local, root);
    assert.ok(fs.readFileSync(path.join(root, config), 'utf8').startsWith(userPrefix));
    assert.equal(diagnose().mcpConfiguration.status, 'configured');
    assert.match(diagnose().summary, /MCP 已配置，连接待验证/);
    assert.equal(diagnose('zcode').mcpConfiguration.status, 'configured', 'retains the other selected host');
    assert.equal(fs.readFileSync(path.join(project, config), 'utf8'), original, 'the original project remains unchanged');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
function events(project, name) {
  const dir = path.join(project, core.STORAGE[`@agile-team/wl-skills-${name}`]);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap(run => fs.readdirSync(path.join(dir, run)).filter(file => file.endsWith('.json')).map(file => JSON.parse(fs.readFileSync(path.join(dir, run, file), 'utf8'))));
}
function taskProtocol(name, source, project, runId) {
  const gateway = path.join(project, '.agents/skills', `wl-skills-${name}`, 'SKILL.md');
  const originalGateway = fs.readFileSync(gateway, 'utf8');
  const diagnose = () => JSON.parse(call(name, source, 'doctor-host', project, ['--host', 'codex', '--json'], [0, 1]));
  const cleanHost = diagnose();
  if (name !== 'design') {
    assert.equal(cleanHost.mcpConfiguration.status, 'configured', name + ' fresh installation has MCP by default');
    assert.ok(cleanHost.nextActions.some(action => action.code === 'verify-mcp-connection'));
    assert.equal(cleanHost.mcpConnection, 'unverified');
  }
  assert.equal(cleanHost.entryReadiness, 'ready', `${name}: installed gateway must pass its actual manifest baseline`);
  assert.equal(cleanHost.gateways[0].frontmatter.name, `wl-skills-${name}`);
  assert.equal(cleanHost.gateways[0].ownership.status, 'verified');
  try {
    fs.writeFileSync(gateway, originalGateway.replace(`name: wl-skills-${name}`, 'name: unrelated-package'));
    const wrongName = diagnose();
    assert.equal(wrongName.entryReadiness, 'incomplete', `${name}: an unrelated skill must not be ready`);
    assert.equal(wrongName.gateways[0].status, 'invalid');
    fs.writeFileSync(gateway, originalGateway + '\nChanged instructions with valid metadata.\n');
    const changed = diagnose();
    assert.equal(changed.entryReadiness, 'incomplete', `${name}: changed owned gateway must not be ready`);
    assert.equal(changed.gateways[0].ownership.status, 'modified');
    assert.equal(changed.hostDiscovery, 'unverified');
  } finally { fs.writeFileSync(gateway, originalGateway); }
  const before = events(project, name).length;
  const routed = JSON.parse(call(name, source, 'route', project, [tasks[name], '--json'], [0, 1, 2]));
  const routeDecision = routed.decision || routed;
  assert.ok(states.has(routeDecision.status), JSON.stringify(routed));
  assert.equal(events(project, name).length, before, `${name} route must remain read-only`);
  const planned = JSON.parse(call(name, source, 'task', project, [tasks[name], '--run-id', runId, '--json'], [0, 1, 2]));
  assert.equal(planned.runId, runId, JSON.stringify(planned));
  assert.equal(planned.executionStatus, 'not-executed');
  assert.equal(planned.validationStatus, 'unverified');
  assert.equal(planned.notice.packageName, `@agile-team/wl-skills-${name}`);
  assert.equal(planned.notice.packageVersion, JSON.parse(fs.readFileSync(path.join(source, 'package.json'))).version);
  assert.equal(planned.notice.runId, runId);
  assert.equal(planned.notice.decision, (planned.decision || planned).status);
  assert.equal(planned.notice.displayEvidence, 'unverified');
  assert.ok(planned.notice.summary.includes(`${name}@`), `${name} JSON consumers need a displayable summary`);
  assert.deepEqual(planned.notice.usageChain.map(stage => stage.stage), ['routing', 'host-discovery', 'content-loading', 'tool-execution', 'validation']);
  assert.equal(planned.notice.usageChain.find(stage => stage.stage === 'tool-execution').status, 'not-executed');
  assert.ok(planned.notice.nextActions.length, `${name} must tell the consumer how to continue`);
  assert.ok(planned.notice.rules.length, `${name} must explain its actual applicable rules`);
  assert.ok(planned.notice.requiredChecks.length, `${name} must list pending checks`);
  const visible = call(name, source, 'task', project, [tasks[name], '--run-id', runId], [0, 1, 2]);
  assert.match(visible, new RegExp(`${name}@`));
  assert.match(visible, /适用规则：/);
  assert.match(visible, /验证=unverified/);
  assert.match(visible, /使用链：任务路由/);
  assert.ok(visible.includes(runId));
  const status = JSON.parse(call(name, source, 'status', project, ['--run-id', runId, '--json'], [0, 1]));
  assert.equal(status.runId, runId);
  assert.equal(status.packageName, `@agile-team/wl-skills-${name}`);
  assert.equal(status.executionStatus, 'not-executed');
  assert.equal(status.validationStatus, 'unverified');
  assert.equal(status.stages.contentLoaded, 'unverified');
  assert.equal(status.stages.hostDiscovered, 'unverified');
  assert.ok(status.notice.summary.includes('执行工具尚未运行'));
  const missing = JSON.parse(call(name, source, 'status', project, ['--run-id', 'not-started', '--json'], [0, 1]));
  assert.ok(missing.notice.summary.includes('没有任务记录'));
  assert.ok(missing.notice.nextActions.some(action => action.code === 'start-task'));
  const suggested = missing.notice.nextActions.find(action => action.code === 'start-task');
  assert.ok(suggested.argv, `${name} isolated local executor must produce an actual command`);
  const rootFlag = { kit: '--project', ui: '--project', test: '--root', bd: '--target', design: '--target' }[name];
  assert.ok(suggested.argv.includes(rootFlag), `${name} command must use its real CLI project-root flag`);
  const suggestedArgs = suggested.argv.slice(1).map(value => value === '<任务描述>' ? tasks[name] : value === 'not-started' ? runId : value);
  const fromSuggestion = execute(suggested.argv[0], suggestedArgs, suggested.cwd, [0, 1, 2]);
  assert.ok(fromSuggestion.includes(`${name}@`), `${name} suggested argv must execute the actual local CLI`);
  const modelOnly = JSON.parse(call(name, source, 'doctor-host', project, ['--host', 'glm', '--json'], [0, 1]));
  assert.equal(modelOnly.entryReadiness, 'needs-host', `${name} must require a host rather than infer a host from GLM`);
  assert.equal(modelOnly.hostDiscovery, 'unverified');
  assert.equal(modelOnly.launchCwd, 'unverified');
  return status;
}
for (const name of names) test(`published ${name}: task protocol and native gateway work independently without sibling packages`, () => {
  const project = fixture();
  try {
    const source = path.join(workspace, `wl-skills-${name}`);
    const packed = JSON.parse(execute('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', project, '--cache', path.join(project, 'npm-cache')], source))[0];
    const payloadNames = new Set(packed.files.map(file => file.path));
    const support = name === 'ui' ? 'bin' : 'lib';
    assert.ok(payloadNames.has(`${support}/task-observability.cjs`));
    assert.ok(payloadNames.has(`${support}/host-profiles.cjs`));
    assert.ok(payloadNames.has(`${support}/task-observability.schema.json`));
    assert.equal([...payloadNames].some(file => /(?:conformance|kit-internal)/.test(file)), false);
    const isolated = path.join(project, 'isolated'); fs.mkdirSync(isolated);
    execute('tar', ['-xzf', path.join(project, packed.filename), '-C', isolated], project);
    const extracted = path.join(project, 'node_modules', '@agile-team', `wl-skills-${name}`);
    fs.mkdirSync(path.dirname(extracted), { recursive: true });
    fs.renameSync(path.join(isolated, 'package'), extracted);
    const pkg = JSON.parse(fs.readFileSync(path.join(extracted, 'package.json'), 'utf8'));
    assert.equal(Object.keys(pkg.dependencies || {}).some(dep => /^@agile-team\/wl-skills-/.test(dep)), false);
    if (Object.keys(JSON.parse(fs.readFileSync(path.join(extracted, 'package.json'))).dependencies || {}).length) fs.symlinkSync(path.join(source, 'node_modules'), path.join(extracted, 'node_modules'), 'dir');
    install(name, extracted, project);
    const gateway = path.join(project, '.agents/skills', `wl-skills-${name}`, 'SKILL.md');
    assert.ok(fs.existsSync(gateway));
    assert.match(fs.readFileSync(gateway, 'utf8'), new RegExp(`name: wl-skills-${name}`));
    assert.equal(fs.readFileSync(path.join(project, '.agents/skills/company/SKILL.md'), 'utf8'), 'Company workflow survives.\n');
    assert.ok(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8').includes('# User-owned task instructions\n'));
    taskProtocol(name, extracted, project, `independent-${name}`);
    if (name !== 'design') verifyRelocation(name, extracted, project);
    for (const other of names.filter(other => other !== name)) assert.equal(events(project, other).length, 0);
  } finally { fs.rmSync(project, { recursive: true, force: true }); }
});
for (const editors of ['all', 'codex,zcode']) test('five-package composition: distinct native gateways and own receipts correlate one user task ' + editors, () => {
  const project = fixture();
  try {
    const sources = {};
    for (const name of names) {
      const source = path.join(workspace, `wl-skills-${name}`);
      const packed = JSON.parse(execute('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', project, '--cache', path.join(project, 'npm-cache')], source))[0];
      const staging = path.join(project, `unpack-${name}`); fs.mkdirSync(staging);
      execute('tar', ['-xzf', path.join(project, packed.filename), '-C', staging], project);
      const extracted = path.join(project, 'node_modules', '@agile-team', `wl-skills-${name}`);
      fs.mkdirSync(path.dirname(extracted), { recursive: true }); fs.renameSync(path.join(staging, 'package'), extracted);
      if (Object.keys(JSON.parse(fs.readFileSync(path.join(extracted, 'package.json'))).dependencies || {}).length) fs.symlinkSync(path.join(source, 'node_modules'), path.join(extracted, 'node_modules'), 'dir');
      sources[name] = extracted;
      install(name, extracted, project, editors);
      if (editors !== 'all') {
        const policy = require('../support/project-integration.cjs').resolveIntegration({ projectRoot: project, packageKey: name });
        assert.deepEqual(policy.hosts, editors.split(','), name + ' must preserve the package selection');
      }
    }
    const gateways = fs.readdirSync(path.join(project, '.agents/skills'));
    for (const name of names) assert.ok(gateways.includes(`wl-skills-${name}`));
    assert.ok(gateways.includes('company'));
    verifyGeminiComposition(project, sources, editors);
    const statuses = names.map(name => taskProtocol(name, sources[name], project, 'one-user-task'));
    const combined = core.aggregateStatus(statuses);
    assert.equal(combined.correlated, true); assert.equal(combined.runId, 'one-user-task');
    assert.equal(combined.packages.length, 5); assert.equal(combined.mixedRuns, false);
    for (const name of names) for (const event of events(project, name)) {
      assert.equal(event.packageName, `@agile-team/wl-skills-${name}`); assert.equal(event.runId, 'one-user-task');
    }
  } finally { fs.rmSync(project, { recursive: true, force: true }); }
});

for (const preset of ['wl-jh', 'robot-admin']) test('kit and ui keep the same project and independent checks for ' + preset, t => {
  const project = fixture();
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const robot = preset === 'robot-admin';
  const page = 'src/views/orders/index.vue';
  const runId = 'component-review';
  const task = '检查订单列表页面的表格和按钮样式';
  const dependencies = robot ? { 'naive-ui': '*', '@robot-admin/naive-ui-components': '*' }
    : { 'element-plus': '*', '@jhlc/common-core': '*', 'ag-grid-community': '*' };
  const packagePath = path.join(project, 'package.json');
  const metadata = { private: true, dependencies: { vue: '3', ...dependencies }, wlSkills: { kit: { profile: preset } } };
  fs.mkdirSync(path.dirname(path.join(project, page)), { recursive: true });
  fs.writeFileSync(path.join(project, page), '<template><NButton>保存</NButton><el-button>保存</el-button></template>');
  const installed = path.join(project, 'node_modules', '@agile-team');
  fs.mkdirSync(installed, { recursive: true });
  const sources = {};
  for (const name of ['kit', 'ui']) {
    sources[name] = path.join(workspace, 'wl-skills-' + name);
    fs.symlinkSync(sources[name], path.join(installed, 'wl-skills-' + name), 'dir');
    metadata.dependencies['@agile-team/wl-skills-' + name] = '*';
  }
  fs.writeFileSync(packagePath, JSON.stringify(metadata));
  const decisions = {};
  for (const name of ['kit', 'ui']) {
    decisions[name] = JSON.parse(call(name, sources[name], 'task', project, [task, '--run-id', runId, '--target', page, '--json']));
    assert.equal(decisions[name].runId, runId);
    assert.equal(decisions[name].ready, true);
  }
  assert.deepEqual(decisions.kit.selectedSkills, ['convention-audit']);
  assert.equal(decisions.ui.profile, robot ? 'robot-admin' : 'legacy-jh-ag');
  assert.equal(decisions.ui.requiredRules.includes('R048'), robot);
  const scan = JSON.parse(call('ui', sources.ui, 'scan', project, ['--target', page, '--run-id', runId, '--output', 'summary']));
  assert.equal(scan.profile.id, decisions.ui.profile);
  assert.equal(Boolean(scan.summary.byRule.R048), robot);
  const status = JSON.parse(call('kit', sources.kit, 'status', project, ['--run-id', runId, '--json']));
  assert.equal(status.tools.length, 0, 'a UI scan is not a Kit validation');
  assert.notEqual(status.validationStatus, 'passed');
  assert.deepEqual(JSON.parse(fs.readFileSync(packagePath)), metadata);
});

function verifyGeminiComposition(project, sources, editors) {
  const settings = path.join(project, '.gemini/settings.json');
  if (editors === 'all') {
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(settings, 'utf8')).mcpServers).length, 4);
    for (const name of names) {
      const host = JSON.parse(call(name, sources[name], 'doctor-host', project, ['--host', 'gemini', '--json'], [0, 1]));
      assert.equal(host.entryReadiness, 'ready', name + ' shared Gemini gateway ' + JSON.stringify({
        warnings: host.warnings, scope: host.scope.reason, gateway: host.gateway.status,
        missing: host.skills.filter(skill => skill.status !== 'present').map(skill => skill.path).slice(0, 2),
      }));
      if (name !== 'design') {
        assert.equal(host.mcpConfiguration.status, 'configured', name + ' Gemini server');
        assert.equal(host.mcpConnection, 'unverified');
      }
    }
  } else {
    assert.equal(fs.existsSync(settings), false, 'client selection must not install Gemini');
  }
}
