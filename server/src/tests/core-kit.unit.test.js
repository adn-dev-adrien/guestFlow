// specs/plugins/plugin-core-kit.md — the kit a plugin tests itself in. A tiny fake tree: no install, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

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

test('rule 4: an older kit gives way to the latest release, the same or a newer one stays', async () => {
  const { newerKitUrl } = await script('core-kit/run.mjs');
  const latest = 'https://github.com/adn-dev-adrien/guestFlow/releases/tag/v5.10.0';
  assert.match(newerKitUrl('5.9.0', latest), /\/releases\/download\/v5\.10\.0\/guestflow-core-kit\.tgz$/);
  assert.equal(newerKitUrl('5.10.0', latest), null);
  assert.equal(newerKitUrl('6.0.0', latest), null);
  assert.equal(newerKitUrl('5.9.0', null), null);
});

const kitTree = () => tree({
  '.nvmrc': '24\n',
  'package.json': { version: '5.0.0' },
  'server/src/plugins/index.js': "module.exports = [\n  require('./alpha'),\n  require('./beta'),\n];\n",
  'server/src/plugins/sdk/version.js': "const SDK_VERSION = '2.4.0';\n",
  'server/src/plugins/sdk/coreModules.json': { money: ['toCents'] },
  'client/src/plugins/index.js': "import alpha from './alpha';\nimport beta from './beta';\nconst PLUGIN_MODULES = [alpha, beta];\n",
  'client/src/plugins/sdk/index.js': "export { api } from './coreApi';\nexport const Toast = 1;\n",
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

test('rule 8: the test files reaching past the contract are counted, and a rise is refused', async () => {
  const { run, core, dirs } = await laid();
  assert.deepEqual(run.reachingFiles(core, dirs).map((file) => path.basename(file)).sort(), ['outside.test.jsx', 'outside.unit.test.js']);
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

test('rule 3: the release builds the kit before its checksums, so SHA256SUMS names it', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  const built = workflow.indexOf('build-core-kit.mjs --out dist-release');
  assert.ok(built > 0 && built < workflow.indexOf('sha256sum ./*'));
});
