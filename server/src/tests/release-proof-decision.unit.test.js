// specs/tech/ci-lite-local-proof.md rule 23 — the release reads the full local proof (`local/verify`, « e2e full ») on the tagged commit, or on the
// head of its pull request when both hold the same tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'check-release-proof.mjs')).href);

const status = (state, description) => ({ statuses: [{ context: 'local/verify', state, description }] });
const FULL = '20 722 tests · e2e full · 31 min · Node 24.23';
const commit = (sha, tree, combined) => ({ sha, tree, combined });

test('rule 23: a green local/verify saying « e2e full » on the tagged commit is the proof', async () => {
  const { releaseProofDecision, fullProof } = await load();
  assert.deepEqual(fullProof(status('success', FULL)), { ok: true, why: FULL });
  const d = releaseProofDecision({ tagged: commit('aaa111', 't1', status('success', FULL)) });
  assert.equal(d.ok, true);
  assert.match(d.message, /commit tagué aaa111/);
});

test('rule 23: the head of the pull request is the proof when it holds the same tree, and only then', async () => {
  const { releaseProofDecision } = await load();
  const tagged = commit('aaa111', 't1', { statuses: [] });
  const same = releaseProofDecision({ tagged, heads: [commit('bbb222', 't1', status('success', FULL))] });
  assert.equal(same.ok, true);
  assert.match(same.message, /tête bbb222.*même arbre/);
  const other = releaseProofDecision({ tagged, heads: [commit('bbb222', 't2', status('success', FULL))] });
  assert.equal(other.ok, false, 'another tree: the proof describes other code');
  assert.match(other.message, /arbre différent/);
});

test('rule 23: a proof that is red, pending, absent or without « e2e full » is no proof, and the error says what to run', async () => {
  const { releaseProofDecision } = await load();
  const cases = [
    [{ statuses: [] }, /aucun statut local\/verify/],
    [status('failure', FULL), /local\/verify est failure/],
    [status('pending', FULL), /local\/verify est pending/],
    [status('success', '20 722 tests · e2e touched · 8 min · Node 24.23'), /sans « e2e full »/],
  ];
  cases.forEach(([combined, why]) => {
    const d = releaseProofDecision({ tagged: commit('aaa111', 't1', combined) });
    assert.equal(d.ok, false);
    assert.match(d.message, why);
    assert.match(d.message, /npm run verify -- --full-e2e/);
    assert.match(d.message, /commit tagué/);
  });
});
