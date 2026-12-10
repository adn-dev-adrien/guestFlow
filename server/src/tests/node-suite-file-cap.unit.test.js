// specs/tech/server-test-isolation.md rule 27 — the per-file cap holds on every Node: the completeness reporter fails a file whose tests add up to more than the cap.
// Node 24 no longer cuts a file at `--test-timeout`, so CI let an 84 s file pass (loop 2 round 3, suites-ci-d1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { SUITES, withTestFile, runLikeSuite } = require('./nodeSuiteScriptFixture');

const SLEEPS = (ms) => [
  "const test = require('node:test');",
  `test('slow', async () => { await new Promise((r) => setTimeout(r, ${ms})); });`,
  "test('quick', () => {});",
].join('\n');
const CHILD = { timeoutMs: 15000 };

for (const pkg of SUITES) {
  test(`rule 27: under ${pkg}'s flags, a file whose tests run past the cap fails the run and names the file`, () => {
    withTestFile(SLEEPS(700), (file) => {
      const run = runLikeSuite(pkg, file, { ...CHILD, env: { GUESTFLOW_TEST_FILE_CAP_MS: '300' } });
      assert.notEqual(run.status, 0, run.output);
      assert.match(run.stderr, /probe\.test\.js: its tests ran 0\.\d s, over the 0\.3 s per-file cap/);
    });
  });

  test(`rule 27: under ${pkg}'s flags, a file under the cap passes`, () => {
    withTestFile(SLEEPS(50), (file) => {
      const run = runLikeSuite(pkg, file, { ...CHILD, env: { GUESTFLOW_TEST_FILE_CAP_MS: '5000' } });
      assert.equal(run.status, 0, run.output);
      assert.doesNotMatch(run.stderr, /per-file cap/);
    });
  });
}

test('rule 27: with no override, a file well under the suite\'s own --test-timeout passes', () => {
  withTestFile(SLEEPS(700), (file) => {
    const run = runLikeSuite('server/package.json', file, CHILD);
    assert.equal(run.status, 0, run.output);
  });
});
