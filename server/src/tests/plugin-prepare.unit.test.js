// specs/plugins/plugin-repositories.md rule 7b — `publish-plugin.mjs prepare`, the one pull request that moves a version
// outside a release, and the release counting from the version published that way.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (file) => import(pathToFileURL(path.join(ROOT, 'scripts', file)).href);

const manifest = (id) => ({ id, name: id, version: '1.0.0', requires: [], guestflow: '>=3.0.0', sdk: '^2.0.0', changelog: { '1.0.0': ['Première.'] } });

function scratch() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-prepare-')));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const commit = () => { git('add', '-A'); git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'x'); };
  git('init', '-q', '-b', 'master');
  write('package.json', '{"version":"3.0.0"}');
  write('server/src/plugins/sdk/version.js', "const SDK_VERSION = '2.5.0';\n");
  write('client/src/plugins/hostModules.json', '{}');
  write('server/src/plugins/demo/manifest.json', JSON.stringify(manifest('demo')));
  write('server/src/plugins/other/manifest.json', JSON.stringify(manifest('other')));
  write('versions.d/demo--fixed--a.md', '- Corrigé.\n');
  write('versions.d/demo--added--b.md', '- Ajouté.\n');
  write('versions.d/other--fixed--c.md', '- Autre.\n');
  commit();
  git('checkout', '-qb', 'branch');
  const gate = () => spawnSync('node', [path.join(ROOT, 'scripts', 'check-plugin-versions.mjs'), '--base', 'master'],
    { env: { ...process.env, GF_REPO_ROOT: root }, encoding: 'utf8' });
  const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file)));
  return { root, write, commit, gate, read, deps: { root, log: () => {} } };
}

test('prepare: that plugin’s fragments move its manifest and go; nothing else moves', async () => {
  const { prepare } = await load('publish-plugin.mjs');
  const s = scratch();
  assert.equal(prepare('demo', s.deps), '1.1.0');
  const out = s.read('server/src/plugins/demo/manifest.json');
  assert.equal(out.sdk, '^2.5.0');
  assert.deepEqual(out.changelog['1.1.0'], ['Ajouté.', 'Corrigé.', 'Demande le SDK 2.5.0 de GuestFlow.']);
  assert.deepEqual(fs.readdirSync(path.join(s.root, 'versions.d')), ['other--fixed--c.md']);
  assert.equal(s.read('server/src/plugins/other/manifest.json').version, '1.0.0');
  assert.throws(() => prepare('demo', s.deps), /no versions\.d\/ fragment/);
});

test('the gate accepts the pull request prepare makes, committed or not', async () => {
  const { prepare } = await load('publish-plugin.mjs');
  const s = scratch();
  prepare('demo', s.deps);
  assert.equal(s.gate().status, 0, s.gate().stderr);
  s.commit();
  assert.equal(s.gate().status, 0, s.gate().stderr);
});

test('the gate still refuses a version moved with anything else, or by hand', async () => {
  const { prepare } = await load('publish-plugin.mjs');
  const withCode = scratch();
  prepare('demo', withCode.deps);
  withCode.write('server/src/plugins/demo/index.js', '1');
  withCode.commit();
  assert.match(withCode.gate().stderr, /demo: version, changelog of its manifest moved/);

  const byHand = scratch();
  byHand.write('server/src/plugins/demo/manifest.json', JSON.stringify({ ...manifest('demo'), version: '1.1.0' }));
  byHand.commit();
  assert.equal(byHand.gate().status, 1);
});

test('the gate’s exception needs the level the deleted fragments ask for', async () => {
  const { preparedPlugins } = await load('check-plugin-versions.mjs');
  const changes = [{ status: 'M', path: 'server/src/plugins/demo/manifest.json' }, { status: 'D', path: 'versions.d/demo--fixed--a.md' }];
  const { applyToManifest } = await load('apply-version-fragments.mjs');
  const deleted = [{ file: 'demo--fixed--a.md', ok: true, component: 'demo', category: 'fixed', lines: ['Corrigé.'] }];
  const base = manifest('demo');
  const at = (version, extra) => [...preparedPlugins({
    changes, deleted, sdkVersion: '2.5.0', baseManifests: { demo: base },
    headManifests: { demo: { ...applyToManifest(base, { version, sdkVersion: '2.5.0', lines: ['Corrigé.'] }), ...extra } },
  })];
  assert.deepEqual(at('1.0.1'), ['demo']);
  assert.deepEqual(at('1.1.0'), []);
  assert.deepEqual(at('1.0.1', { guestflow: '>=1.0.0' }), []);
  assert.deepEqual(at('1.0.1', { changelog: { '1.0.1': ['Autre chose.'] } }), []);
});

test('the release counts from a version published on its own since the last release', async () => {
  const { lastPublished, decideVersion } = await load('apply-version-fragments.mjs');
  const tags = ['plugin-demo-v1.0.1', 'plugin-demo-v1.0.2', 'plugin-demo-extra-v9.0.0', 'plugin-other-v2.0.0', 'v3.0.0'];
  assert.equal(lastPublished('1.0.0', 'demo', tags), '1.0.2');
  assert.equal(lastPublished('1.2.0', 'demo', tags), '1.2.0');
  assert.equal(lastPublished(null, 'none', tags), null);
  const next = decideVersion({ kind: 'plugin', previous: lastPublished('1.0.0', 'demo', tags), current: '1.0.2', levels: ['patch'] });
  assert.equal(next.next, '1.0.3');
});
