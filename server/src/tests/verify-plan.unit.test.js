// specs/tech/ci-lite-local-proof.md rules 1-9 — `npm run verify`: the plan it runs, its E2E scope, its refusals, the proof it publishes, its exit code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'verify.mjs')).href);
const plan = async (extra = {}) => {
  const { buildVerifyPlan } = await load();
  return buildVerifyPlan({ base: 'origin/master', changed: [], metaTests: ['server/src/tests/a.unit.test.js'], hasPr: false, ...extra });
};

// specs/tech/ci-lite-local-proof.md rule 1
test('ci-lite-local-proof rule 1: the root package.json exposes `npm run verify`, and prepush stays', () => {
  const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;
  assert.equal(scripts.verify, 'node scripts/verify.mjs');
  assert.equal(scripts.prepush, 'node scripts/prepush.mjs');
});

// specs/tech/ci-lite-local-proof.md rule 1
test('ci-lite-local-proof rule 1: the plan runs prepush\'s steps first, then every full suite, then E2E last', async () => {
  const steps = await plan();
  const names = steps.map((s) => s.name);
  const at = (re) => names.findIndex((n) => re.test(n));
  assert.ok(at(/spec coverage/) < at(/plugin versions/) && at(/plugin versions/) < at(/test dates/));
  assert.ok(at(/burn-in/) < at(/server suite, shard 1\/2/));
  for (const re of [/server suite, shard 1\/2/, /server suite, shard 2\/2/, /client suite, shard 1\/3/, /client suite, shard 3\/3/, /client build/, /guest app suite/, /guest app build/, /studio app suite/, /studio app build/, /control-plane server/, /control-plane client suite/]) {
    assert.ok(at(re) !== -1, String(re));
    assert.ok(at(re) < at(/^E2E/), `${re} runs before E2E`);
  }
  assert.equal(at(/^E2E/), names.length - 1);
  assert.equal(steps.filter((s) => s.e2e).length, 1, 'one E2E step: prepush\'s touched-spec step is replaced, not duplicated');
});

// specs/tech/ci-lite-local-proof.md rule 1
test('ci-lite-local-proof rule 1: the suites run as CI ran them (shards, budgets), the test totals are read from the suites only', async () => {
  const steps = await plan();
  const cmd = (re) => steps.find((s) => re.test(s.name)).cmd;
  assert.equal(cmd(/server suite, shard 2\/2/), 'node ../scripts/test-runner/run-test-shard.mjs 2/2');
  assert.equal(cmd(/client suite, shard 3\/3/), 'npm test -- --shard=3/3');
  assert.match(cmd(/client build/), /check-bundle-budget\.mjs$/);
  assert.match(cmd(/guest app build/), /--budget 200000/);
  assert.deepEqual(steps.filter((s) => s.counts).length, 2 + 3 + 1 + 1 + 1 + 1);
});

// specs/tech/ci-lite-local-proof.md rule 2
test('ci-lite-local-proof rule 2: no pull request yet → the whole E2E suite, whatever the branch touches', async () => {
  const steps = await plan({ hasPr: false, changed: ['e2e/specs/a/one.spec.js'] });
  const e2e = steps.find((s) => s.e2e);
  assert.equal(e2e.scope, 'full');
  assert.equal(e2e.cmd, 'node e2e/wipe-db.js && npx playwright test');
});

// specs/tech/ci-lite-local-proof.md rule 2
test('ci-lite-local-proof rule 2: a pull request is open → only the specs the branch touches, and none is a green no-op', async () => {
  const touched = (await plan({ hasPr: true, changed: ['e2e/specs/a/one.spec.js', 'server/src/x.js'] })).find((s) => s.e2e);
  assert.equal(touched.scope, 'touched');
  assert.equal(touched.cmd, 'node e2e/wipe-db.js && npx playwright test e2e/specs/a/one.spec.js');
  const none = (await plan({ hasPr: true, changed: ['server/src/x.js'] })).find((s) => s.e2e);
  assert.equal(none.scope, 'touched');
  assert.equal(none.noop, true);
});

// specs/tech/ci-lite-local-proof.md rule 2
test('ci-lite-local-proof rule 2: --full-e2e forces the whole suite even with a pull request open', async () => {
  assert.equal((await plan({ hasPr: true, fullE2e: true, changed: [] })).find((s) => s.e2e).scope, 'full');
});

// specs/tech/ci-lite-local-proof.md rules 2-4
test('ci-lite-local-proof rules 2-4: --no-e2e, a dirty tree and another Node are each refused, in French, before any step', async () => {
  const { refusals } = await load();
  const ok = { argv: [], dirtyFiles: [], nodeVersion: 'v24.23.0', nvmrc: '24.23.0\n' };
  assert.deepEqual(refusals(ok), []);
  assert.match(refusals({ ...ok, argv: ['--no-e2e'] })[0], /--no-e2e est refusé/);
  assert.match(refusals({ ...ok, dirtyFiles: ['server/src/a.js'] })[0], /server\/src\/a\.js/);
  assert.match(refusals({ ...ok, nodeVersion: 'v22.22.2' })[0], /ne correspond pas à \.nvmrc \(24\.23\.0\)/);
  assert.equal(refusals({ argv: ['--no-e2e'], dirtyFiles: ['a'], nodeVersion: 'v22.1.0', nvmrc: '24.23.0' }).length, 3);
});

// specs/tech/ci-lite-local-proof.md rule 4
test('ci-lite-local-proof rule 4: Node matches on major and minor, not on the patch', async () => {
  const { nodeMatches } = await load();
  assert.equal(nodeMatches('v24.23.5', '24.23.0'), true);
  assert.equal(nodeMatches('v24.22.0', '24.23.0'), false);
  assert.equal(nodeMatches('v25.23.0', '24.23.0'), false);
  assert.equal(nodeMatches(process.version, fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8')), nodeMatches(process.version, fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8')));
});

// specs/tech/ci-lite-local-proof.md rules 5, 6, 8
test('ci-lite-local-proof rules 5, 6, 8: push only when green and not on GitHub; a red run on a SHA already there is still published', async () => {
  const { publication } = await load();
  const base = { ghAuthenticated: true, onGitHub: false, branch: 'feature/x', noPush: false, allGreen: true };
  assert.deepEqual(publication(base), { push: true, publish: true, reason: null });
  assert.deepEqual(publication({ ...base, onGitHub: true }), { push: false, publish: true, reason: null });
  assert.deepEqual(publication({ ...base, onGitHub: true, allGreen: false }), { push: false, publish: true, reason: null });
  assert.equal(publication({ ...base, allGreen: false }).push, false, 'nothing is pushed on red');
  assert.equal(publication({ ...base, allGreen: false }).publish, false);
  assert.equal(publication({ ...base, noPush: true }).publish, false, '--no-push on a SHA GitHub does not know publishes nothing');
  assert.equal(publication({ ...base, branch: '' }).publish, false, 'a detached HEAD is never pushed');
  assert.equal(publication({ ...base, noPush: true, onGitHub: true }).publish, true);
});

// specs/tech/ci-lite-local-proof.md rule 5
test('ci-lite-local-proof rule 5: verify never force-pushes', () => {
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'verify.mjs'), 'utf8');
  assert.match(source, /\['push', '-u', 'origin', branch\]/);
  assert.doesNotMatch(source, /--force|\+refs|-f origin/);
});

// specs/tech/ci-lite-local-proof.md rule 6
test('ci-lite-local-proof rule 6: the status context is local/verify, success when every step is green, failure otherwise', async () => {
  const { CONTEXT, statusState } = await load();
  assert.equal(CONTEXT, 'local/verify');
  assert.equal(statusState([{ status: 'ok' }, { status: 'ok' }]), 'success');
  assert.equal(statusState([{ status: 'ok' }, { status: 'red' }]), 'failure');
});

// specs/tech/ci-lite-local-proof.md rule 6
test('ci-lite-local-proof rule 6: the description gives totals, E2E scope, duration and Node, and never exceeds 140 characters', async () => {
  const { statusDescription, parseTestCount, DESCRIPTION_MAX } = await load();
  assert.equal(statusDescription({ tests: 22950, scope: 'full', ms: 24 * 60000, nodeVersion: 'v24.11.0' }), '22 950 tests · e2e full · 24 min · Node 24.11');
  const red = statusDescription({ tests: 10, scope: 'touched', ms: 1000, nodeVersion: 'v24.23.0', red: ['client suite', 'E2E specs the branch touches (3)'] });
  assert.match(red, /^RED: client suite, E2E specs/);
  const long = statusDescription({ tests: 1, scope: 'full', ms: 1, nodeVersion: 'v24.1.0', red: ['x'.repeat(300)] });
  assert.equal(long.length, DESCRIPTION_MAX);
  assert.equal(parseTestCount('ℹ tests 4321\nℹ pass 4321'), 4321);
  assert.equal(parseTestCount('\u001b[2m      Tests \u001b[22m 1 failed | 11 passed (12)'), 12);
  assert.equal(parseTestCount('nothing here'), null);
});

// specs/tech/ci-lite-local-proof.md rule 7
test('ci-lite-local-proof rule 7: a proof belongs to one SHA — verify posts on the SHA it tested, and a HEAD that moved publishes nothing', () => {
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'verify.mjs'), 'utf8');
  assert.match(source, /statuses\/\$\{sha\}/);
  assert.match(source, /HEAD a bougé pendant/);
});

// specs/tech/ci-lite-local-proof.md rule 9
test('ci-lite-local-proof rule 9: the summary lists every step with its duration, then the publication; exit 0 only when green and published', async () => {
  const { summarise, formatDuration } = await load();
  const green = [{ name: 'a', status: 'ok', ms: 2000 }, { name: 'b', status: 'ok', ms: 125000 }];
  const done = summarise(green, { sha: 'abc123', published: true });
  assert.match(done.text, /✓ a \(2 s\)/);
  assert.match(done.text, /✓ b \(2 min 5 s\)/);
  assert.match(done.text, /proof published on abc123$/);
  assert.equal(done.code, 0);
  const unpublished = summarise(green, { sha: 'abc123', published: false, reason: 'preuve non publiée : gh non authentifié' });
  assert.match(unpublished.text, /gh non authentifié$/);
  assert.equal(unpublished.code, 1, 'no gh, no proof, exit 1 (rule 3 edge case)');
  assert.equal(summarise([...green, { name: 'c', status: 'red', ms: 1 }], { sha: 'abc123', published: true }).code, 1);
  assert.equal(formatDuration(59000), '59 s');
});
