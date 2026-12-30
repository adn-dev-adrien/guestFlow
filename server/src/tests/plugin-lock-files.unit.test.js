// specs/plugins/plugin-repositories.md rule 12b — the helper every tool reads the laid plugin files through.
const test = require('node:test');
const assert = require('node:assert/strict');
const { lockFixture, load, commit, ID, DIR } = require('./pluginLockFixture');

test('an empty lock names no file and no change, without running git', async (t) => {
  const { laidFiles, changedLockIds, arrivedFiles } = await load('lib/pluginLockFiles.mjs');
  const { root } = lockFixture(t);
  assert.deepEqual(laidFiles(root), []);
  assert.deepEqual(changedLockIds('no-such-ref', { root }), []);
  assert.deepEqual(arrivedFiles('no-such-ref', { root }), []);
});

test('the laid files are listed, and a lock entry changed since the base is named', async (t) => {
  const { laidFiles, changedLockIds, arrivedFiles } = await load('lib/pluginLockFiles.mjs');
  const fx = lockFixture(t, { plugin: { 'client/index.js': 'export default 1;\n' } });
  await fx.lay();
  const laid = [`${DIR}/index.js`, `${DIR}/manifest.json`, 'client/src/plugins/zz-fake/index.js'];
  assert.deepEqual(laidFiles(fx.root).sort(), [...laid].sort());
  assert.deepEqual(changedLockIds('base', { root: fx.root }), [ID]);
  assert.deepEqual(arrivedFiles('base', { root: fx.root }).sort(), [...laid].sort());
  commit(fx.root);
  assert.deepEqual(changedLockIds('HEAD', { root: fx.root }), [], 'the same entry at the base is no change');
  assert.deepEqual(fx.run('lib/pluginLockFiles.mjs', 'client/').stdout, 'client/src/plugins/zz-fake/index.js\n');
});
