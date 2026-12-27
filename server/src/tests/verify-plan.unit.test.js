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
  return buildVerifyPlan({ base: 'origin/master', changed: [], ...extra });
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
  assert.ok(at(/burn-in/) < at(/^server suite$/));
  for (const re of [/^server suite$/, /client suite, shard 1\/3/, /client suite, shard 3\/3/, /client build/, /guest app suite/, /guest app build/, /studio app suite/, /studio app build/, /control-plane server/, /control-plane client suite/]) {
    assert.ok(at(re) !== -1, String(re));
    assert.ok(at(re) < at(/^E2E/), `${re} runs before E2E`);
  }
  assert.equal(at(/^E2E production build/), names.length - 1);
  assert.equal(steps.filter((s) => s.e2e).length, 3, 'smoke, bare, production build: prepush\'s touched-spec step is replaced, not duplicated');
});

// specs/tech/ci-lite-local-proof.md rule 1
test('ci-lite-local-proof rule 1: no touched-plugin step (the full server suite runs those files); the meta tests run as prepush runs them, since the cache may skip that suite (test-suite-diet rule 11)', async () => {
  const names = (await plan({ changed: ['scripts/verify.mjs', 'server/src/plugins/x/index.js'], metaTests: ['server/src/tests/verify-plan.unit.test.js'] })).map((s) => s.name);
  assert.deepEqual(names.filter((n) => /^tests of the touched plugins/.test(n)), []);
  assert.ok(names.some((n) => /^meta tests/.test(n)));
  assert.ok(!(await plan({ changed: ['scripts/verify.mjs'] })).some((s) => /^meta tests/.test(s.name)));
});

test('test-suite-diet rule 2: a touched spec of a serialised project runs the touched smoke with one worker; chromium specs alone get four', async () => {
  const smoke = async (changed) => (await plan({ changed })).find((s) => /^E2E smoke/.test(s.name));
  assert.deepEqual((await smoke(['e2e/specs/a/one.spec.js'])).env, { CI: 'true', E2E_WORKERS: '4' });
  const serial = await smoke(['e2e/specs/a/one.spec.js', 'e2e/specs/settings/vat-regime-switch.spec.js']);
  assert.deepEqual(serial.env, { CI: 'true' });
  assert.match(serial.name, /one worker/);
});

// specs/tech/ci-lite-local-proof.md rule 1
test('ci-lite-local-proof rule 1: the suites run as CI ran them (shards, budgets), the test totals are read from the suites only', async () => {
  const steps = await plan();
  const cmd = (re) => steps.find((s) => re.test(s.name)).cmd;
  assert.equal(cmd(/^server suite$/), 'node ../scripts/test-runner/run-test-shard.mjs 1/1');
  assert.deepEqual(steps.find((s) => /^server suite$/.test(s.name)).env, { GUESTFLOW_TEST_CONCURRENCY: '8' });
  assert.equal(cmd(/client suite, shard 3\/3/), 'npm test -- --shard=3/3');
  assert.match(cmd(/client build/), /check-bundle-budget\.mjs$/);
  assert.match(cmd(/guest app build/), /--budget 200000/);
  assert.deepEqual(steps.filter((s) => s.counts).length, 1 + 3 + 1 + 1 + 1 + 1);
});

// specs/tech/ci-lite-local-proof.md rule 2
test('ci-lite-local-proof rule 2: --full-e2e (the release) → smoke, bare and production build all run whole, with CI=true, as e2e.yml ran them', async () => {
  const steps = (await plan({ fullE2e: true, changed: ['e2e/specs/a/one.spec.js'] })).filter((s) => s.e2e);
  assert.deepEqual(steps.map((s) => s.cmd), [
    'npm run test:e2e',
    'npm run test:e2e:bare',
    '(cd client && npm run build) && node scripts/build-plugin-packages.mjs && npm run test:e2e:prod',
  ]);
  steps.forEach((s, i) => { assert.equal(s.scope, 'full'); assert.deepEqual(s.env, i === 0 ? { CI: 'true', E2E_WORKERS: '4' } : { CI: 'true' }); });
  const workflow = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
  for (const script of ['test:e2e', 'test:e2e:bare', 'test:e2e:prod']) assert.match(workflow, new RegExp(`"${script}":`));
});

// specs/tech/ci-lite-local-proof.md rule 2
test('ci-lite-local-proof rule 2: without --full-e2e, pull request or not → smoke runs the touched specs only (none is a green no-op); bare and production build run only when their area is touched', async () => {
  const e2e = async (changed) => Object.fromEntries((await plan({ changed })).filter((s) => s.e2e).map((s) => [s.name.split(/[ ,]+/).slice(0, 3).join(' '), s]));
  const touched = await e2e(['e2e/specs/a/one.spec.js', 'server/src/x.js']);
  assert.equal(touched['E2E smoke specs'].scope, 'touched');
  assert.equal(touched['E2E smoke specs'].cmd, 'node e2e/wipe-db.js && npx playwright test --no-deps e2e/specs/a/one.spec.js');
  assert.equal(touched['E2E bare install'].noop, true);
  assert.equal(touched['E2E production build'].noop, true);
  const none = await e2e(['server/src/x.js']);
  assert.equal(none['E2E smoke no'].noop, true);
  assert.equal(none['E2E smoke no'].scope, 'touched');
  const bare = await e2e(['e2e/bare/a.spec.js']);
  assert.equal(bare['E2E bare install'].cmd, 'npm run test:e2e:bare');
  assert.equal(bare['E2E production build'].noop, true);
  const prod = await e2e(['scripts/build-plugin-packages.mjs']);
  assert.match(prod['E2E production build'].cmd, /npm run test:e2e:prod$/);
  assert.equal(prod['E2E bare install'].noop, true);
});

// specs/tech/ci-lite-local-proof.md rule 2
test('ci-lite-local-proof rule 2: an added E2E spec runs in its burn-in only, a modified one stays in the smoke step', async () => {
  const changed = ['e2e/specs/a/new.spec.js', 'e2e/specs/a/old.spec.js'];
  const steps = await plan({ changed, added: ['e2e/specs/a/new.spec.js'] });
  assert.equal(steps.find((s) => /^E2E smoke/.test(s.name)).cmd, 'node e2e/wipe-db.js && npx playwright test --no-deps e2e/specs/a/old.spec.js');
  assert.ok(steps.some((s) => /^burn-in of the added E2E specs/.test(s.name)));
  const onlyAdded = await plan({ changed: [changed[0]], added: [changed[0]] });
  assert.equal(onlyAdded.find((s) => /^E2E smoke/.test(s.name)).noop, true);
});

// specs/tech/ci-lite-local-proof.md rule 2
test('ci-lite-local-proof rule 2: --full-e2e forces the three jobs whole even when the branch touches no E2E', async () => {
  const e2e = (await plan({ fullE2e: true, changed: [] })).filter((s) => s.e2e);
  assert.equal(e2e.length, 3);
  assert.ok(e2e.every((s) => s.scope === 'full' && !s.noop));
});

// specs/tech/ci-lite-local-proof.md rule 1
test('ci-lite-local-proof rule 1: the E2E burn-in runs right after smoke when the branch adds an E2E spec, and only then', async () => {
  const withAdded = await plan({ changed: ['e2e/specs/a/new.spec.js'], added: ['e2e/specs/a/new.spec.js', 'server/src/tests/x.unit.test.js'] });
  const names = withAdded.map((s) => s.name);
  const burn = withAdded.find((s) => /burn-in of the added E2E/.test(s.name));
  assert.equal(burn.cmd, 'node scripts/test-runner/burn-in.mjs --base origin/master --suite e2e');
  assert.equal(burn.env.CI, 'true');
  assert.equal(burn.env.E2E_WORKERS, '4');
  assert.equal(names.indexOf(burn.name), names.findIndex((n) => /^E2E smoke/.test(n)) + 1);
  const without = await plan({ changed: ['e2e/specs/a/old.spec.js'], added: ['server/src/tests/x.unit.test.js'] });
  assert.ok(!without.some((s) => /burn-in of the added E2E/.test(s.name)));
});

// specs/tech/ci-lite-local-proof.md rule 1
test('ci-lite-local-proof rule 1: the base is fetched by branch name and every gh call targets the repo of origin', async () => {
  const { baseBranch, repoSlug } = await load();
  assert.equal(baseBranch('origin/master'), 'master');
  assert.equal(baseBranch('origin/inte/plugins'), 'inte/plugins');
  assert.equal(repoSlug('git@github.com:computingify/guestFlow.git\n'), 'computingify/guestFlow');
  assert.equal(repoSlug('https://github.com/computingify/guestFlow'), 'computingify/guestFlow');
  assert.equal(repoSlug('https://github.com/computingify/guestFlow.git'), 'computingify/guestFlow');
  assert.equal(repoSlug('https://example.com/a/b.git'), null);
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

// specs/tech/ci-lite-local-proof.md rule 3
test('ci-lite-local-proof rule 3: a modified, staged or untracked-and-not-ignored file makes the tree dirty; an ignored one does not', async () => {
  const { dirtyFilesOf, refusals } = await load();
  assert.deepEqual(dirtyFilesOf(' M a.js\nA  b.js\n?? c.js\n'), ['a.js', 'b.js', 'c.js']);
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'verify-dirty-'));
  try {
    const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    fs.writeFileSync(path.join(dir, '.gitignore'), 'ignored.log\n');
    fs.writeFileSync(path.join(dir, 'tracked.txt'), 'x');
    git('add', '.gitignore', 'tracked.txt');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    assert.deepEqual(dirtyFilesOf(git('status', '--porcelain')), []);
    fs.writeFileSync(path.join(dir, 'ignored.log'), 'x');
    assert.deepEqual(dirtyFilesOf(git('status', '--porcelain')), [], 'an ignored file is not dirt');
    fs.writeFileSync(path.join(dir, 'new.txt'), 'x');
    const dirty = dirtyFilesOf(git('status', '--porcelain'));
    assert.deepEqual(dirty, ['new.txt']);
    assert.match(refusals({ argv: [], dirtyFiles: dirty, nodeVersion: 'v24.23.0', nvmrc: '24.23.0' })[0], /non suivis[\s\S]*new\.txt/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// specs/tech/ci-lite-local-proof.md rule 4
test('ci-lite-local-proof rule 4: Node matches on major and minor, not on the patch', async () => {
  const { nodeMatches } = await load();
  assert.equal(nodeMatches('v24.23.5', '24.23.0'), true);
  assert.equal(nodeMatches('v24.22.0', '24.23.0'), false);
  assert.equal(nodeMatches('v25.23.0', '24.23.0'), false);
  const nvmrc = fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8');
  const [major, minor] = nvmrc.trim().replace(/^v/, '').split('.');
  assert.equal(nodeMatches(`v${major}.${minor}.99`, nvmrc), true, 'the repo\'s own .nvmrc, another patch');
  assert.equal(nodeMatches(`v${major}.${Number(minor) + 1}.0`, nvmrc), false);
});

// specs/tech/ci-lite-local-proof.md rules 5, 6, 8
test('ci-lite-local-proof rules 5, 6, 8: on a branch, HEAD is pushed when it differs from the remote branch (green only); a red run is published only when the remote already holds HEAD', async () => {
  const { publication, parseLsRemote } = await load();
  const base = { ghAuthenticated: true, sha: 'aaa', remoteSha: 'bbb', onGitHub: false, branch: 'feature/x', noPush: false, allGreen: true };
  assert.deepEqual(publication(base), { push: true, publish: true, reason: null });
  assert.deepEqual(publication({ ...base, remoteSha: null }), { push: true, publish: true, reason: null }, 'a branch not on the remote yet');
  assert.equal(publication({ ...base, onGitHub: true }).push, true, 'a SHA known to GitHub through another branch does not stop the push');
  assert.deepEqual(publication({ ...base, remoteSha: 'aaa' }), { push: false, publish: true, reason: null });
  assert.deepEqual(publication({ ...base, remoteSha: 'aaa', allGreen: false }), { push: false, publish: true, reason: null });
  assert.equal(publication({ ...base, allGreen: false }).push, false, 'nothing is pushed on red');
  assert.equal(publication({ ...base, allGreen: false }).publish, false);
  assert.equal(publication({ ...base, noPush: true }).publish, false, '--no-push with a remote branch that lacks HEAD publishes nothing');
  assert.equal(publication({ ...base, noPush: true, remoteSha: 'aaa' }).publish, true);
  assert.equal(publication({ ...base, ghAuthenticated: false }).publish, false);
  assert.deepEqual(publication({ ...base, branch: '', onGitHub: true }), { push: false, publish: true, reason: null }, 'rule 8: a detached HEAD on a known SHA');
  assert.equal(publication({ ...base, branch: '' }).publish, false, 'a detached HEAD unknown to GitHub is never pushed');
  assert.equal(parseLsRemote('0123abc\trefs/heads/feature/x\n'), '0123abc');
  assert.equal(parseLsRemote(''), null);
});

// specs/tech/ci-lite-local-proof.md rule 5
test('ci-lite-local-proof rule 5: the only push is `push -u origin <branch>`, never forced', async () => {
  const { pushArgs } = await load();
  assert.deepEqual(pushArgs('feature/x'), ['push', '-u', 'origin', 'feature/x']);
  assert.ok(!pushArgs('feature/x').some((a) => /^--?f|force|^\+/.test(a)));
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

// specs/tech/ci-lite-local-proof.md rule 6
test('ci-lite-local-proof rule 6: a green proof after a red one, or on the head of an open pull request, re-runs the failed ci lite run', async () => {
  const { shouldRerunCiLite, failedRunId } = await load();
  assert.equal(shouldRerunCiLite({ newState: 'success', previousState: 'failure', hasOpenPr: false }), true);
  assert.equal(shouldRerunCiLite({ newState: 'success', previousState: '', hasOpenPr: true }), true);
  assert.equal(shouldRerunCiLite({ newState: 'success', previousState: '', hasOpenPr: false }), false, 'nothing waits for this SHA');
  assert.equal(shouldRerunCiLite({ newState: 'failure', previousState: 'failure', hasOpenPr: true }), false, 'a red proof never re-runs anything');
  assert.equal(failedRunId([{ databaseId: 9, conclusion: 'success' }, { databaseId: 8, conclusion: 'failure' }, { databaseId: 7, conclusion: 'failure' }]), 8);
  assert.equal(failedRunId([{ databaseId: 9, conclusion: null }]), null);
  assert.equal(failedRunId([]), null);
});

// specs/tech/ci-lite-local-proof.md rule 7
test('ci-lite-local-proof rule 7: a proof belongs to the SHA it tested — a HEAD that moved during the run publishes nothing, even when everything is green', async () => {
  const { publication } = await load();
  const ok = { ghAuthenticated: true, sha: 'aaa', remoteSha: 'aaa', onGitHub: true, branch: 'feature/x', noPush: false, allGreen: true };
  assert.equal(publication(ok).publish, true);
  const moved = publication({ ...ok, moved: true });
  assert.equal(moved.publish, false);
  assert.equal(moved.push, false);
  assert.match(moved.reason, /HEAD a bougé pendant/);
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

// specs/tech/test-suite-diet.md rule 2
test('test-suite-diet rule 2: every smoke step carries E2E_WORKERS=4 (touched, whole, burn-in replay); bare and production build stay at one worker', async () => {
  const touched = await plan({ changed: ['e2e/specs/a/one.spec.js', 'e2e/bare/b.spec.js', 'scripts/build-plugin-packages.mjs'] });
  const smoke = touched.find((s) => /^E2E smoke/.test(s.name));
  assert.equal(smoke.env.E2E_WORKERS, '4');
  assert.equal(smoke.env.CI, 'true');
  const whole = (await plan({ fullE2e: true })).find((s) => /^E2E smoke/.test(s.name));
  assert.equal(whole.env.E2E_WORKERS, '4');
  const burn = (await plan({ changed: ['e2e/specs/a/new.spec.js'], added: ['e2e/specs/a/new.spec.js'] })).find((s) => /^burn-in of the added E2E/.test(s.name));
  assert.equal(burn.env.E2E_WORKERS, '4');
  for (const s of touched.filter((x) => x.e2e && !/^E2E smoke/.test(x.name))) assert.equal(s.env.E2E_WORKERS, undefined, s.name);
});

// specs/tech/test-suite-diet.md rule 2
test('test-suite-diet rule 2: the config reads E2E_WORKERS, CI alone stays one worker, and every serialised project keeps workers: 1', () => {
  const config = fs.readFileSync(path.join(ROOT, 'playwright.config.js'), 'utf8');
  assert.match(config, /workers: process\.env\.E2E_WORKERS \? Number\(process\.env\.E2E_WORKERS\) : \(isCI \? 1 : undefined\)/);
  const { PROJECTS } = require(path.join(ROOT, 'e2e', 'projects.js'));
  for (const p of PROJECTS.filter((x) => x.name !== 'chromium')) assert.equal(p.workers, 1, p.name);
});

// specs/tech/test-suite-diet.md rule 3
test('test-suite-diet rule 3: the description carries the smoke wall time and test count, and stays within 140 characters', async () => {
  const { statusDescription, parsePlaywrightCount, DESCRIPTION_MAX } = await load();
  assert.equal(statusDescription({ tests: 22950, scope: 'full', ms: 24 * 60000, nodeVersion: 'v24.11.0', e2eMs: 252000, e2eTests: 148 }), '22 950 tests · e2e full 4 min 12 s · 148 tests · 24 min · Node 24.11');
  const long = statusDescription({ tests: 1, scope: 'full', ms: 1, nodeVersion: 'v24.1.0', e2eMs: 5000, e2eTests: 3, red: ['x'.repeat(300)] });
  assert.equal(long.length, DESCRIPTION_MAX);
  assert.equal(parsePlaywrightCount('  2 failed\n  148 passed (4.2m)'), 148);
  assert.equal(parsePlaywrightCount('nothing'), null);
});
