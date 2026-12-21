// specs/tech/server-test-isolation.md rule 15 (amended 2026-12-21) — a file over half the per-file cap is announced, and `verify` is red when the branch touches it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SUITES, withTestFile, runLikeSuite } = require('./nodeSuiteScriptFixture');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const verify = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'verify.mjs')).href);
const SLEEPS = (ms) => `const test = require('node:test');\ntest('slow', async () => { await new Promise((r) => setTimeout(r, ${ms})); });`;
const CHILD = { timeoutMs: 15000 };

for (const pkg of SUITES) {
  test(`rule 15: under ${pkg}'s flags, a file over half the cap but under it passes and is announced with its time`, () => {
    withTestFile(SLEEPS(700), (file) => {
      const run = runLikeSuite(pkg, file, { ...CHILD, env: { GUESTFLOW_TEST_FILE_CAP_MS: '1000' } });
      assert.equal(run.status, 0, run.output);
      assert.match(run.stderr, /^⚠ \S*probe\.test\.js: its tests ran 0\.\d s, over half of the 1 s per-file cap/m);
    });
  });

  test(`rule 15: under ${pkg}'s flags, a file under half the cap is not announced`, () => {
    withTestFile(SLEEPS(50), (file) => {
      const run = runLikeSuite(pkg, file, { ...CHILD, env: { GUESTFLOW_TEST_FILE_CAP_MS: '5000' } });
      assert.equal(run.status, 0, run.output);
      assert.doesNotMatch(run.stderr, /over half/);
    });
  });
}

test('rule 15: verify reads the announced files from a suite output and lists them in its summary', async () => {
  const { parseSlowFiles, summarise } = await verify();
  const output = [
    'ℹ tests 20722',
    '⚠ src/tests/big-one.unit.test.js: its tests ran 31.4 s, over half of the 60 s per-file cap (server-test-isolation rule 15).',
    '⚠ src/tests/another-slow.unit.test.js: its tests ran 44 s, over half of the 60 s per-file cap (server-test-isolation rule 15).',
  ].join('\n');
  const slow = parseSlowFiles(output);
  assert.deepEqual(slow, [{ file: 'server/src/tests/big-one.unit.test.js', seconds: 31.4 }, { file: 'server/src/tests/another-slow.unit.test.js', seconds: 44 }]);
  assert.equal(parseSlowFiles(output, 'control-plane/server')[0].file, 'control-plane/server/src/tests/big-one.unit.test.js');
  assert.deepEqual(parseSlowFiles('ℹ tests 3\nall quick'), []);
  const { text, code } = summarise([{ name: 'server suite', status: 'ok', ms: 1000 }], { sha: 'abc', published: true, slow });
  assert.match(text, /over half the per-file cap .*src\/tests\/big-one\.unit\.test\.js 31\.4 s, server\/src\/tests\/another-slow\.unit\.test\.js 44 s/);
  assert.equal(code, 0, 'listing them is not red by itself');
});

test('rule 15: only a slow file the branch adds or modifies makes verify red', async () => {
  const { slowFilesTouched } = await verify();
  const slow = [{ file: 'server/src/tests/big-one.unit.test.js', seconds: 31 }, { file: 'server/src/tests/old-slow.unit.test.js', seconds: 33 }];
  assert.deepEqual(slowFilesTouched(slow, ['server/src/tests/big-one.unit.test.js', 'client/src/App.jsx']), [slow[0]]);
  assert.deepEqual(slowFilesTouched(slow, ['server/src/tests/other.unit.test.js']), []);
});
