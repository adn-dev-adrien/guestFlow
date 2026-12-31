// specs/tech/ci-lite-local-proof.md rule 23, specs/tech/e2e-repository.md rule 11 — the release reads two local proofs, `local/verify` and `local/e2e`,
// each on the tagged commit, or on the head of its pull request when both hold the same tree.
// specs/plugins/plugin-removal-resilience.md rule 37 — the matrix is part of `local/e2e`; the skill reads « no matrix » before an ordinary tag.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'check-release-proof.mjs')).href);

const BOTH = ['local/verify', 'local/e2e'];
/** `commit('aaa', 't1', { 'local/verify': 'success' })` */
const commit = (sha, tree, states = {}) => ({ sha, tree, combined: { statuses: Object.entries(states).map(([context, state]) => ({ context, state, description: `${context} on ${sha}` })) } });
const GREEN = { 'local/verify': 'success', 'local/e2e': 'success' };

test('rule 23: both proofs green on the tagged commit', async () => {
  const { releaseProofDecision, PROOFS } = await load();
  assert.deepEqual(Object.keys(PROOFS), BOTH);
  const d = releaseProofDecision({ tagged: commit('aaa111', 't1', GREEN) });
  assert.equal(d.ok, true);
  assert.match(d.message, /local\/verify sur le commit tagué aaa111[\s\S]*local\/e2e sur le commit tagué aaa111/);
});

test('rule 23: the head of the pull request proves what the commit lacks when it holds the same tree, and only then', async () => {
  const { releaseProofDecision } = await load();
  const same = releaseProofDecision({ tagged: commit('aaa111', 't1'), heads: [commit('bbb222', 't1', GREEN)] });
  assert.equal(same.ok, true);
  assert.match(same.message, /tête bbb222.*même arbre/);
  const split = releaseProofDecision({ tagged: commit('aaa111', 't1', { 'local/e2e': 'success' }), heads: [commit('bbb222', 't1', { 'local/verify': 'success' })] });
  assert.equal(split.ok, true, 'one proof on each');
  const other = releaseProofDecision({ tagged: commit('aaa111', 't1'), heads: [commit('bbb222', 't2', GREEN)] });
  assert.equal(other.ok, false, 'another tree: the proof describes other code');
  assert.match(other.message, /arbre différent/);
});

test('e2e-repository rule 11: either proof missing, red or pending refuses the release, and the error says what to run', async () => {
  const { releaseProofDecision, PROOFS } = await load();
  for (const context of BOTH) {
    for (const [state, why] of [[null, `aucun statut ${context}`], ['failure', `${context} est failure`], ['pending', `${context} est pending`]]) {
      const states = { ...GREEN, [context]: state };
      if (!state) delete states[context];
      const d = releaseProofDecision({ tagged: commit('aaa111', 't1', states) });
      assert.equal(d.ok, false, why);
      assert.ok(d.message.includes(why) && d.message.includes(PROOFS[context]), d.message);
    }
  }
});

test('rule 23: a red or pending verdict on the tagged commit outranks a green one on its pull request', async () => {
  const { releaseProofDecision } = await load();
  const heads = [commit('bbb222', 't1', GREEN)];
  for (const context of BOTH) {
    for (const state of ['failure', 'error', 'pending']) assert.equal(releaseProofDecision({ tagged: commit('aaa111', 't1', { [context]: state }), heads }).ok, false, `${context} ${state}`);
  }
});

test('ci-lite-local-proof rule 22: the release skill reads the last weekly runs of unit-tests.yml and e2e.yml on master before it tags', () => {
  const skill = require('node:fs').readFileSync(path.join(ROOT, '.claude', 'skills', 'guestflow-release', 'SKILL.md'), 'utf8');
  const step2 = skill.slice(skill.indexOf('## Step 5'), skill.indexOf('## Step 6'));
  assert.match(step2, /npm run release:preflight/);
  const script = require('node:fs').readFileSync(path.join(ROOT, 'scripts', 'release-preflight.mjs'), 'utf8');
  assert.match(script, /weekly\('unit-tests\.yml'\)/);
  assert.match(script, /weekly\('e2e\.yml', \{ repo: E2E_REPOSITORY, branch: 'main' \}\)/);
  assert.match(script, /branch = 'master'/);
  assert.ok(step2.indexOf('unit-tests.yml') < step2.indexOf('npm run release`'), 'read ahead of the E2E proof');
  assert.match(skill.slice(skill.indexOf('## Step 7'), skill.indexOf('## Step 8')), /must say `matrix <n> jobs`/);
  assert.ok(skill.indexOf('## Step 7') > skill.indexOf('## Step 2'));
});
