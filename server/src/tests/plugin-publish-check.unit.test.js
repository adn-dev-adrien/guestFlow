// specs/plugins/plugin-repositories.md rule 6 — `publish-plugin.mjs check`: the package is judged against the released
// GuestFlow, and the plugin's suites run in a worktree of that release and in the current tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'publish-plugin.mjs')).href);
const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

const manifest = { id: 'demo', version: '1.0.1', guestflow: '>=3.0.0', sdk: '^2.0.0', requires: [], hostImports: {} };

function scratch() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-check-test-')));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  git('init', '-q', '-b', 'master');
  write('.gitignore', 'node_modules\n');
  write('server/src/plugins/sdk/version.js', "const SDK_VERSION = '2.5.0';\n");
  write('client/src/plugins/hostModules.json', '{}');
  write('server/src/tests/setup/isolateDefaultDb.js', '');
  write('server/package-lock.json', '{}');
  write('server/core.js', 'module.exports = 1;\n');
  write('server/src/plugins/demo/manifest.json', JSON.stringify(manifest));
  git('add', '-A');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'released');
  git('tag', 'v3.0.0');
  write('server/core.js', 'module.exports = 2;\n');
  // The plugin's test needs the core of this tree only when asked to.
  const pluginTest = (expected) => write('server/src/plugins/demo/tests/demo.test.js',
    `require('node:test')('core', () => require('node:assert').equal(require('../../../../core'), ${expected}));\n`);
  write('server/node_modules/marker', 'kept');
  const deps = {
    root,
    releaseTag: () => 'v3.0.0',
    log: () => {},
    hostExports: {},
    run: (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: options.cwd, encoding: 'utf8', stdio: 'pipe', env }),
    build: async (id, out) => {
      fs.mkdirSync(path.join(out, id), { recursive: true });
      fs.writeFileSync(path.join(out, id, 'manifest.json'), JSON.stringify(deps.manifest));
      return { id, version: deps.manifest.version, file: `${id}.tgz` };
    },
    manifest,
  };
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-check-out-'));
  const cleanedUp = () => {
    assert.equal(git('worktree', 'list').trim().split('\n').length, 1);
    assert.equal(fs.readFileSync(path.join(root, 'server/node_modules/marker'), 'utf8'), 'kept');
  };
  return { root, deps, out, pluginTest, cleanedUp };
}

test('a plugin the released GuestFlow cannot serve is refused: guestflow floor, SDK range, host module', async () => {
  const { releaseProblems } = await load();
  const release = { coreVersion: '3.0.0', sdkVersion: '2.5.0', hostExports: { '@mui/material': ['Box'] } };
  assert.deepEqual(releaseProblems({ ...manifest, hostImports: { '@mui/material': ['Box'] } }, release), []);
  assert.match(releaseProblems({ ...manifest, guestflow: '>=3.1.0' }, release).join(), /needs GuestFlow >=3\.1\.0/);
  assert.match(releaseProblems({ ...manifest, sdk: '^2.6.0' }, release).join(), /refuses SDK 2\.5\.0/);
  assert.match(releaseProblems({ ...manifest, hostImports: { '@mui/material': ['Fab'] } }, release).join(), /@mui\/material#Fab/);
});

test('check: the suites run over the released tree, which has its own core; the worktree is removed', async () => {
  const { check } = await load();
  const s = scratch();
  s.pluginTest(1);
  // Passes over the release (core 1), fails in the current tree (core 2).
  await assert.rejects(check('demo', s.out, s.deps), /its tests fail in this tree/);
  s.cleanedUp();
});

test('check: a failure in the released tree stops there, and nothing is left behind', async () => {
  const { check } = await load();
  const s = scratch();
  s.pluginTest(2);
  await assert.rejects(check('demo', s.out, s.deps), /its tests fail in GuestFlow v3\.0\.0/);
  s.cleanedUp();
});

test('check: an unmet range stops before any test; no release to check against is refused', async () => {
  const { check } = await load();
  const s = scratch();
  s.deps.manifest = { ...manifest, sdk: '^2.9.0' };
  await assert.rejects(check('demo', s.out, s.deps), /refuses SDK 2\.5\.0/);
  await assert.rejects(check('demo', s.out, { ...s.deps, releaseTag: () => '' }), /no published GuestFlow release/);
  await assert.rejects(check('nope', s.out, s.deps), /unknown plugin/);
});
