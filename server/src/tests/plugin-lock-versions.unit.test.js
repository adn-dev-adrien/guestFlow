// specs/plugins/plugin-repositories.md rule 12b — a locked plugin is versioned in its own repository.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { lockFixture, load, git, write, commit, ID, DIR } = require('./pluginLockFixture');

const manifest = (over = {}) => JSON.stringify({ id: ID, version: '1.0.0', guestflow: '>=1.0.0', sdk: '^1.0.0', changelog: {}, ...over });
const CORE = {
  files: {
    'package.json': '{"version":"1.0.0"}\n',
    'server/src/plugins/sdk/version.js': "const SDK_VERSION = '1.0.0';\n",
    'server/src/plugins/sdk/coreModules.json': '{}\n',
    'client/src/plugins/hostModules.json': '{}\n',
  },
  copy: ['server/src/plugins/hostSupport/pluginGraph.js', 'server/src/shared/postOrder.js'],
};

test('the pull request moving a plugin out of git at the same version is accepted; another version is not', async (t) => {
  const fx = lockFixture(t, CORE);
  // At the base the plugin is tracked.
  write(fx.root, `${DIR}/manifest.json`, manifest());
  write(fx.root, `${DIR}/index.js`, 'module.exports = {};\n');
  commit(fx.root);
  git(fx.root, 'branch', '-f', 'base');
  git(fx.root, 'rm', '-rq', DIR);
  await fx.lay();
  const gate = () => fx.run('check-plugin-versions.mjs', '--base', 'base');
  assert.equal(gate().status, 0, gate().stderr);
  assert.match(gate().stdout, /0 plugin\(s\) changed/, 'no fragment asked');

  write(fx.root, `versions.d/${ID}--fixed--x.md`, '- x\n');
  assert.match(gate().stderr, /lives in its own repository/);
});

test('the release after a move accepts the version the plugin gained since the previous one', async (t) => {
  const fx = lockFixture(t, CORE);
  write(fx.root, `${DIR}/manifest.json`, manifest({ version: '0.9.0' }));
  commit(fx.root);
  git(fx.root, 'tag', 'v0.9.0');
  git(fx.root, 'rm', '-rq', DIR);
  await fx.lay();
  const release = fx.run('check-plugin-versions.mjs');
  assert.equal(release.status, 0, release.stderr);
});

test('the lock against the laid and the tracked manifests', async () => {
  const { lockedViolations, requirementViolations, coreRangeViolations } = await load('check-plugin-versions.mjs');
  const lock = { [ID]: { version: '1.0.0' } };
  const laid = { [ID]: JSON.parse(manifest()) };
  assert.deepEqual(lockedViolations({ lock: {}, manifests: laid }), [], 'empty lock');
  assert.deepEqual(lockedViolations({ lock, manifests: laid, baseManifests: laid }), []);
  assert.deepEqual(lockedViolations({ lock, manifests: laid, baseManifests: { [ID]: { version: '0.9.0' } } }), [], 'its fragments were applied by the move');
  assert.match(lockedViolations({ lock, manifests: {} }).join(), /not laid/);
  assert.match(lockedViolations({ lock, manifests: { [ID]: { version: '1.1.0' } } }).join(), /laid at 1\.1\.0/);
  assert.match(lockedViolations({ lock, manifests: laid, baseManifests: { [ID]: { version: '1.1.0' } } }).join(), /a move never lowers the version/);
  assert.deepEqual(lockedViolations({ lock, baseLock: lock, manifests: laid, baseManifests: { [ID]: { version: '0.9.0' } } }), []);
  const at = (version, commit) => ({ [ID]: { version, commit } });
  const bump = (from, to) => lockedViolations({ baseLock: from, lock: to, manifests: { [ID]: { version: to[ID].version } } }).join();
  assert.equal(bump(at('1.9.0', 'a'), at('1.10.0', 'b')), '');
  assert.match(bump(at('1.0.0', 'a'), at('1.0.0', 'b')), /needs a higher version/);
  assert.match(bump(at('1.1.0', 'a'), at('1.0.0', 'b')), /needs a higher version/);
  // specs/plugins/plugin-repositories.md rule 12 — a breaking SDK is refused while a locked plugin does not admit it.
  assert.match(coreRangeViolations(laid, { coreVersion: '1.0.0', sdkVersion: '2.0.0' }).join(), /refuses SDK/);
  assert.match(requirementViolations({ [ID]: { version: '1.0.0', requires: [{ id: 'gone', range: '^1.0.0' }] } }).join(), /not shipped/);
});

test('the release bumps no locked plugin and refuses a fragment naming one', async (t) => {
  const fx = lockFixture(t, {
    ...CORE,
    files: {
      ...CORE.files,
      'server/src/plugins/sdk/coreModuleHistory.json': '{"added":[]}\n',
      'integrations/wordpress/guestflow-booking/guestflow-booking.php': '<?php\n/*\n * Version: 1.0.0\n */\n',
    },
  });
  git(fx.root, 'tag', 'v1.0.0');
  await fx.lay();
  const plan = () => fx.run('apply-version-fragments.mjs', '--plan');
  assert.equal(plan().status, 0, plan().stderr);
  assert.ok(!plan().stdout.includes(ID));
  write(fx.root, `versions.d/${ID}--fixed--x.md`, '- x\n');
  assert.equal(plan().status, 1);
  assert.match(plan().stderr, /zz-fake lives in its own repository/);
});
