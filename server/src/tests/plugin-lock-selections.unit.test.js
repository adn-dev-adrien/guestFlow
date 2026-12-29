// specs/plugins/plugin-repositories.md rule 12b — a changed lock entry counts as a change of that plugin's files.
const test = require('node:test');
const assert = require('node:assert/strict');
const { lockFixture, load, write, commit, DIR } = require('./pluginLockFixture');

const TEST = `${DIR}/tests/a.test.js`;

test('the files the branch touches, the isolated pass and the E2E areas see the locked plugin', async (t) => {
  const { changedFiles } = await load('prepush.mjs');
  const { isolatedStep, e2eSteps } = await load('verify.mjs');
  const fx = lockFixture(t, { plugin: { 'server/tests/a.test.js': 'x\n' } });
  write(fx.root, 'server/src/core.js', 'x\n');
  commit(fx.root);
  assert.deepEqual(changedFiles('base', { root: fx.root }), ['server/src/core.js'], 'empty lock: the diff alone');

  await fx.lay();
  const changed = changedFiles('base', { root: fx.root });
  assert.deepEqual(changed.filter((f) => f.startsWith(DIR)).sort(), [`${DIR}/index.js`, `${DIR}/manifest.json`, TEST]);
  assert.ok(!isolatedStep({ base: 'base', changed: [TEST] }).noop);
  assert.ok(!e2eSteps({ fullE2e: false, changed, serialised: () => false })[2].noop, 'its manifest is in the production-build area');
});

test('burn-in reads the test files a lock entry brings as added ones', async (t) => {
  const { addedFiles, classifyAdded } = await load('test-runner/burn-in.mjs');
  const fx = lockFixture(t, { plugin: { 'server/tests/a.test.js': 'x\n' } });
  assert.deepEqual(addedFiles('base', { cwd: fx.root }), []);
  await fx.lay();
  assert.deepEqual(classifyAdded(addedFiles('base', { cwd: fx.root })).server, [TEST]);
});
