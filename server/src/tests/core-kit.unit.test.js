// specs/plugins/plugin-core-kit.md — the kit a plugin tests itself in. A tiny fake tree: no install, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const script = (name) => import(path.join(ROOT, 'scripts', name));

function tree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-core-kit-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

test('rule 1: the kit holds the core and its test helpers, no core test, no plugin, no screen asset', async () => {
  const { kitFiles } = await script('build-core-kit.mjs');
  const kept = ['server/src/index.js', 'server/src/tests/fakeRes.js', 'server/src/plugins/sdk/testing.js', 'client/src/__tests__/apiDomainMocks.js',
    'scripts/core-kit/run.mjs', '.nvmrc', 'e2e/projects.js'];
  const left = ['server/src/tests/a.unit.test.js', 'client/src/__tests__/App.drawer.test.jsx', 'server/src/plugins/alpha/manifest.json',
    'server/src/plugins/alpha/index.js', 'client/src/plugins/alpha/index.js', 'client/public/photo.png', 'server/.gitignore', 'specs/INDEX.md', 'e2e/smoke.spec.js'];
  assert.deepEqual(kitFiles([...kept, ...left]), kept);
});

test('rule 2: the dependencies are those of the server and the client, at the locked versions; two versions of one name stop the build', async () => {
  const { kitDependencies } = await script('build-core-kit.mjs');
  const side = (dependencies, devDependencies, locked) => ({
    pkg: { dependencies, devDependencies },
    lock: { packages: Object.fromEntries(Object.entries(locked).map(([name, version]) => [`node_modules/${name}`, { version }])) },
  });
  const server = side({ express: '^5.0.0' }, {}, { express: '5.3.0' });
  assert.deepEqual(kitDependencies([server, side({ react: '^19.0.0' }, { vite: '^8' }, { react: '19.3.1', vite: '8.4.1' })]),
    { express: '5.3.0', react: '19.3.1', vite: '8.4.1' });
  assert.throws(() => kitDependencies([server, side({ express: '^4' }, {}, { express: '4.0.0' })]), /express/);
});

test('rule 2: the server and the client of this tree lock no dependency at two versions', async () => {
  const { kitDependencies, sidesOf } = await script('build-core-kit.mjs');
  assert.ok(kitDependencies(sidesOf(ROOT)).express);
});

const kitTree = (extra = {}) => tree({
  '.nvmrc': '24\n',
  'package.json': { version: '5.0.0' },
  'server/package.json': { dependencies: { express: '^5' } },
  'server/src/plugins/index.js': "module.exports = [\n  require('./alpha'),\n  require('./beta'),\n];\n",
  'server/src/plugins/sdk/version.js': "const SDK_VERSION = '2.4.0';\n",
  'server/src/plugins/sdk/coreModules.json': { money: ['toCents'] },
  'client/src/plugins/index.js': "import alpha from './alpha';\nimport beta from './beta';\nconst PLUGIN_MODULES = [alpha, beta];\n",
  'client/src/plugins/sdk/index.js': "export { api } from './coreApi';\nexport const Toast = 1;\n",
  'client/src/plugins/sdk/ui.js': 'export const Chart = 1;\n',
  ...extra,
});

const cloneTree = (extra = {}) => tree({
  'manifest.json': { id: 'alpha', version: '1.0.0', guestflow: '>=5.0.0', sdk: '^2.0.0' },
  'server/index.js': "const sdk = require('../sdk');\n// see money.md\nconst money = sdk.coreModule('money');\nmoney.toCents(1);\n",
  'client/index.js': "import { api, Toast } from '../sdk';\n",
  'server/tests/inside.unit.test.js': "const a = require('../index');\nconst b = require('../../sdk/testing');\n",
  'server/tests/outside.unit.test.js': "const c = require('../../../tests/fakeRes');\n",
  'client/__tests__/outside.test.jsx': "import x from '../../../services/api';\n",
  'package.json': { scripts: { test: 'x' } },
  ...extra,
});

async function laid(extra) {
  const run = await script('core-kit/run.mjs');
  const kit = kitTree();
  const clone = cloneTree(extra);
  return { run, clone, ...run.layPlugin({ kit, clone, deps: { server: kit, client: kit } }) };
}

test('rules 2, 5: the plugin is laid alone in a folder git ignores; its package.json is not laid', async () => {
  const { core, id } = await laid();
  assert.equal(id, 'alpha');
  assert.equal(fs.readFileSync(path.join(core, '.gitignore'), 'utf8'), '*\n');
  assert.doesNotMatch(fs.readFileSync(path.join(core, 'server/src/plugins/index.js'), 'utf8'), /beta/);
  assert.match(fs.readFileSync(path.join(core, 'client/src/plugins/index.js'), 'utf8'), /PLUGIN_MODULES = \[alpha\]/);
  assert.equal(fs.existsSync(path.join(core, 'server/src/plugins/alpha/package.json')), false);
});

test('rule 6: a plugin inside the contract has no problem; a missing module, name, SDK export or SDK version is named', async () => {
  const ok = await laid();
  assert.deepEqual(ok.run.contractProblems(ok.core, ok.id), []);
  const broken = await laid({
    'manifest.json': { id: 'alpha', version: '1.0.0', guestflow: '>=5.0.0', sdk: '^2.9.0' },
    'server/other.js': "const { toCents, gone } = sdk.coreModule('money');\nsdk.coreModule('nowhere');\n",
    'client/page.jsx': "import {\n  api,\n  Missing as M,\n} from '../sdk';\n",
  });
  const problems = broken.run.contractProblems(broken.core, broken.id).join('\n');
  for (const part of ['refuses SDK 2.4.0', 'money#gone', "coreModule('nowhere')", 'exports no Missing']) assert.ok(problems.includes(part), part);
  assert.doesNotMatch(problems, /toCents|exports no api/);
});

test('rule 6: a name read through a getter, a default parameter or an injected property is judged too', async () => {
  const { run, core, id } = await laid({
    'server/lazy.js': "const money = () => sdk.coreModule('money');\nconst f = () => money().goneLazily;\n"
      + "function g({ m = sdk.coreModule('money') } = {}) { return m.goneByDefault; }\n"
      + "const deps = { cash: sdk.coreModule('money') };\nconst h = () => deps.cash.goneInjected;\n",
  });
  const problems = run.contractProblems(core, id).join('\n');
  for (const name of ['goneLazily', 'goneByDefault', 'goneInjected']) assert.ok(problems.includes(`money#${name}`), name);
});

test('rule 6: shipped code that loads the core or an undeclared package directly is refused, as the package build refuses it', async () => {
  const { run, core, id } = await laid({
    'server/direct.js': "const settings = require('../../domains/settings/models/settingsModel');\nconst react = require('react');\nconst express = require('express');\n",
    'client/direct.jsx': "import Dialog from '../../components/ConfirmDialog';\nimport { Chart, Gone } from '../sdk/ui';\nimport '@mui/material/Box';\nconst Lazy = () => import('../../pages/Home');\n",
  });
  assert.deepEqual(run.contractProblems(core, id), [
    'server/src/plugins/alpha/direct.js: requires ../../domains/settings/models/settingsModel, outside its folder and the SDK',
    'server/src/plugins/alpha/direct.js: requires the npm package react, which the core does not ship',
    'client/src/plugins/alpha/direct.jsx: imports ../../components/ConfirmDialog, outside its folder and the SDK',
    'client/src/plugins/alpha/direct.jsx: the client SDK exports no Gone',
    'client/src/plugins/alpha/direct.jsx: imports ../../pages/Home, outside its folder and the SDK',
  ]);
});

test('rule 8: the test files reaching past the contract are counted, and a rise is refused', async () => {
  const { run, core, dirs } = await laid({
    'client/__tests__/mocked.test.jsx': "vi.mock('../../../services/api');\n",
    'server/tests/joined.unit.test.js': "const c = require(path.join(__dirname, '..', '..', '..', 'database'));\nconst d = require(path.join(__dirname, '..', 'index'));\n",
    'server/tests/resolved.unit.test.js': "delete require.cache[require.resolve('../../../database')];\n",
  });
  assert.deepEqual(run.reachingFiles(core, dirs).map((file) => path.basename(file)).sort(),
    ['joined.unit.test.js', 'mocked.test.jsx', 'outside.test.jsx', 'outside.unit.test.js', 'resolved.unit.test.js']);
  assert.equal(run.reachVerdict(3, 2).ok, false);
  assert.equal(run.reachVerdict(2, 2).ok, true);
  assert.match(run.reachVerdict(1, 2).line, /lower "coreReach" from 2 to 1/);
  assert.equal(run.reachVerdict(1, undefined).ok, true);
});

test('rule 7: the tests skipped for want of another plugin are named and counted; a file that does not load is a failure', async () => {
  const { tapCounts, vitestCounts } = await script('core-kit/run.mjs');
  const tap = 'ok 1 - skipped: requires beta # SKIP requires beta\nok 2 - rule 3 # SKIP requires gamma\nok 3 - later # SKIP\n# pass 4\n# fail 1\n# cancelled 1\n# skipped 3\n';
  assert.deepEqual(tapCounts(tap), { passed: 4, failed: 2, skipped: 3, wanting: ['skipped: requires beta', 'rule 3 (requires gamma)'] });
  const report = {
    numPassedTests: 1, numFailedTests: 0, numPendingTests: 1,
    testResults: [
      { name: 'a', status: 'passed', assertionResults: [{ status: 'passed' }, { status: 'skipped', fullName: 'with beta' }] },
      { name: 'b', status: 'failed', assertionResults: [] },
    ],
  };
  assert.deepEqual(vitestCounts(report, () => "test.skipIf(lacksPlugins(['beta']))"), { passed: 1, failed: 1, skipped: 1, wanting: ['with beta'] });
});

test('rules 2, 5: in a clone under any folder name, a file that ends before its last test is a red run; a green run leaves no folder', () => {
  const real = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const kit = kitTree({
    'server/src/tests/setup/isolateDefaultDb.js': '',
    ...Object.fromEntries(['test-exit-watchdog.cjs', 'test-completeness-reporter.mjs'].map((name) => [`scripts/test-runner/${name}`, real(`scripts/test-runner/${name}`)])),
  });
  const clone = path.join(tree({}), 'apps', 'alpha');
  const testFile = (middle) => `const test = require('node:test');\ntest('first', () => {});\n${middle}test('last', () => {});\n`;
  const run = (middle) => {
    fs.rmSync(clone, { recursive: true, force: true });
    fs.cpSync(tree({
      'manifest.json': { id: 'alpha', version: '1.0.0', guestflow: '>=5.0.0', sdk: '^2.0.0' }, 'server/index.js': '', 'client/index.js': '',
      'server/tests/a.unit.test.js': testFile(middle),
    }), clone, { recursive: true });
    const { NODE_TEST_CONTEXT, ...env } = process.env; // a runner inside a runner reports to its parent instead of running
    const code = `import { runKit } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/core-kit/run.mjs')))};
      process.exitCode = runKit(${JSON.stringify({ kit, clone, deps: { server: kit, client: kit } })});`;
    return spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' });
  };
  const green = run('');
  assert.equal(green.status, 0, green.stdout + green.stderr);
  assert.match(green.stdout, /tests: 2 passed, 0 failed/);
  assert.equal(fs.existsSync(path.join(clone, '.core')), false);
  const cut = run("test('cut', () => { process.exit(0); });\n");
  assert.equal(cut.status, 1, cut.stdout + cut.stderr);
  assert.equal(fs.existsSync(path.join(clone, '.core')), true);
});

test('rule 3: the release builds the kit before its checksums, so SHA256SUMS names it', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  const built = workflow.indexOf('build-core-kit.mjs --out dist-release');
  assert.ok(built > 0 && built < workflow.indexOf('sha256sum ./*'));
});
