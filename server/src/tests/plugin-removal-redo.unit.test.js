'use strict';
// specs/plugins/plugin-removal-resilience.md rule 40 — only the red jobs rerun after a fix that holds test files alone (loop dec3 release-9).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const tool = () => import(path.join(ROOT, 'scripts', 'plugin-removal.mjs'));
const queue = [{ name: 'bare' }, { name: 'sweep 1/2' }, { name: 'cell alpha' }, { name: 'cell beta' }];

test('rule 40: a test-only fix keeps the named jobs and nothing else', async () => {
  const { redoJobs } = await tool();
  const files = ['server/src/tests/x.unit.test.js', 'server/src/tests/fixtures/y.js', 'e2e/z.spec.js', 'client/src/__tests__/A.test.jsx', 'server/src/plugins/beta/tests/n.test.js'];
  assert.deepEqual(redoJobs(queue, 'cell alpha, sweep 1/2', files).map((j) => j.name), ['sweep 1/2', 'cell alpha']);
});

test('rule 40: any production file in the fix, an unknown job or an empty fix reruns the whole matrix instead', async () => {
  const { redoJobs, isTestPath } = await tool();
  assert.throws(() => redoJobs(queue, 'cell alpha', ['server/src/tests/x.unit.test.js', 'server/src/plugins/alpha/index.js']), /whole matrix/);
  assert.throws(() => redoJobs(queue, 'cell alpha', ['scripts/plugin-removal.mjs']), /whole matrix/);
  assert.throws(() => redoJobs(queue, 'cell nope', ['server/src/tests/x.unit.test.js']), /no known job/);
  assert.throws(() => redoJobs(queue, 'cell alpha', []), /changes nothing/);
  assert.equal(isTestPath('server/src/domains/finance/models/a.js'), false);
  assert.equal(isTestPath('server/src/plugins/alpha/tests/a.js'), true);
});

test('rule 40: `all --redo` without --fix-from starts nothing', () => {
  const r = spawnSync('node', [path.join(ROOT, 'scripts', 'plugin-removal.mjs'), 'all', '--redo', 'bare'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--redo wants --fix-from/);
});

test('rule 40: the fix diff keeps deleted files, so a deleted production file reruns the whole matrix', async () => {
  const { redoJobs } = await tool();
  assert.match(require('node:fs').readFileSync(path.join(ROOT, 'scripts', 'plugin-removal.mjs'), 'utf8'), /changedFiles\(flag\('--fix-from'\), \{ keepDeleted: true \}\)/);
  assert.throws(() => redoJobs(queue, 'cell alpha', ['server/src/tests/x.unit.test.js', 'server/src/plugins/alpha/old.js']), /whole matrix/);
});
