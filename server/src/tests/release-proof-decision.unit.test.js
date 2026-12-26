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

test('rule 23: a red or pending verdict on the tagged commit outranks a green one on its pull request; a green one without « e2e full » does not', async () => {
  const { releaseProofDecision } = await load();
  const heads = [commit('bbb222', 't1', status('success', FULL))];
  ['failure', 'error', 'pending'].forEach((state) => assert.equal(releaseProofDecision({ tagged: commit('aaa111', 't1', status(state, FULL)), heads }).ok, false, state));
  assert.equal(releaseProofDecision({ tagged: commit('aaa111', 't1', status('success', '20 722 tests · e2e touched')), heads }).ok, true);
});

test('ci-lite-local-proof rule 22: the release skill reads the last weekly runs of unit-tests.yml and e2e.yml on master before it tags', () => {
  const skill = require('node:fs').readFileSync(path.join(ROOT, '.claude', 'skills', 'guestflow-release', 'SKILL.md'), 'utf8');
  const step2 = skill.slice(skill.indexOf('## Step 5'), skill.indexOf('## Step 6'));
  assert.match(step2, /npm run release:preflight/);
  const script = require('node:fs').readFileSync(path.join(ROOT, 'scripts', 'release-preflight.mjs'), 'utf8');
  assert.match(script, /weekly\('unit-tests\.yml'\)/);
  assert.match(script, /weekly\('e2e\.yml'\)/);
  assert.match(script, /'--branch', 'master'/);
  assert.ok(step2.indexOf('unit-tests.yml') < step2.indexOf('npm run removal:all'), 'read before the bump, ahead of the matrix');
  assert.ok(skill.indexOf('## Step 7') > skill.indexOf('## Step 2'));
});
