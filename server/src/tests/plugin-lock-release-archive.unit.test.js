// specs/plugins/plugin-repositories.md rule 12b — release.sh ships the laid server folders, and refuses a catalogue plugin without one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { lockFixture, ROOT, ID, DIR } = require('./pluginLockFixture');

// The client build and the plugin packages are already there: release.sh then builds nothing.
function release(t) {
  const fx = lockFixture(t, {
    copy: ['release.sh'],
    plugin: { 'server/tests/a.test.js': 'x\n' },
    files: {
      'package.json': '{}\n',
      'server/src/index.js': '\n',
      'server/src/domains/settings/utils/pluginCatalogue.js': `module.exports = { CATALOG_ORDER: ['${ID}'] };\n`,
      'client/dist/index.html': '<html></html>\n',
      'plugins-dist/SHA256SUMS': '\n',
    },
  });
  const run = () => spawnSync('bash', ['release.sh', 'rel'], { cwd: fx.root, encoding: 'utf8', env: { ...process.env, REBUILD_CLIENT: '' } });
  const listing = () => spawnSync('tar', ['-tzf', path.join(fx.root, 'rel.tar.gz')], { encoding: 'utf8' }).stdout.split('\n');
  return { ...fx, run, listing };
}

test('the archive takes the laid server folder, its tests like the tracked ones', async (t) => {
  assert.match(fs.readFileSync(path.join(ROOT, 'release.sh'), 'utf8'), /check-release-catalogue\.mjs "\$RELEASE_DIR"/);
  const fx = release(t);
  await fx.lay();
  const r = fx.run();
  assert.equal(r.status, 0, r.stderr);
  const files = fx.listing();
  for (const file of ['manifest.json', 'index.js', 'tests/a.test.js']) assert.ok(files.includes(`rel/${DIR}/${file}`), file);
  assert.ok(files.includes('rel/server/src/index.js'), 'the tracked files are still there');
  assert.ok(!files.some((f) => f.endsWith('.plugin-lock.json')));
});

test('a plugin of the catalogue with no manifest in the tree fails the build', (t) => {
  const fx = release(t);
  const r = fx.run();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no manifest in the release tree: zz-fake/);
  assert.ok(!fs.existsSync(path.join(fx.root, 'rel.tar.gz')));
});
