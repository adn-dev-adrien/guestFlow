// specs/tech/ci-lite-local-proof.md rule 18 — the Actions usage of the month, counted on recorded API pages (no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'check-actions-usage.mjs');
const load = () => import(pathToFileURL(SCRIPT).href);

// Every instant is an offset from the first of the current month (UTC), so no date is written down.
const nowReal = new Date();
const FIRST = new Date(Date.UTC(nowReal.getUTCFullYear(), nowReal.getUTCMonth(), 1));
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const at = (offsetMs) => new Date(FIRST.getTime() + offsetMs).toISOString();
const NOW = new Date(FIRST.getTime() + 15 * DAY);
const run = (id, extra) => ({
  id, created_at: at(9 * DAY), run_started_at: at(9 * DAY), updated_at: at(9 * DAY + 2 * MIN + 10_000),
  status: 'completed', conclusion: 'success', path: '.github/workflows/ci-lite.yml', ...extra,
});

// A recorded page of `GET /actions/runs`, then of `GET /actions/runs/<id>/jobs` for the one multi-job workflow.
const RUNS_PAGE = [
  run(1),
  run(2, { conclusion: 'skipped', updated_at: at(9 * DAY + 3000) }),
  run(3, { path: '.github/workflows/unit-tests.yml', updated_at: at(9 * DAY + 30 * MIN) }),
  run(4, { created_at: at(-1000), run_started_at: at(-1000), updated_at: at(10 * MIN) }),
  run(5, { status: 'in_progress', conclusion: null, run_started_at: at(15 * DAY - 3 * MIN - 30_000), created_at: at(15 * DAY - 3 * MIN - 30_000) }),
];
const JOBS_OF_3 = [
  { started_at: at(9 * DAY), completed_at: at(9 * DAY + 20_000), conclusion: 'success' },
  { started_at: at(9 * DAY), completed_at: at(9 * DAY + 12 * MIN + 1000), conclusion: 'success' },
  { started_at: null, completed_at: null, conclusion: 'skipped' },
];

test('ci-lite-local-proof rule 18: a run counts from the first day of the month (UTC), a skipped run 0, a single-job run its own duration rounded up, a run in progress its elapsed time', async () => {
  const { countUsage, monthStart } = await load();
  assert.equal(monthStart(NOW).toISOString(), FIRST.toISOString());
  assert.equal(monthStart(new Date(FIRST.getTime() - 1)).getTime() < FIRST.getTime(), true, 'the last millisecond of the previous month is another month');
  const usage = countUsage(RUNS_PAGE.filter((r) => r.id !== 3), { now: NOW });
  // run 1: 2 min 10 s → 3; run 2: skipped → 0; run 4: created one second before the month → not counted; run 5: 3 min 30 s → 4.
  assert.deepEqual(usage, { runs: 3, minutes: 7 });
});

test('ci-lite-local-proof rule 18: a multi-job run is counted job by job, each job rounded up, a skipped job 0', async () => {
  const { countUsage } = await load();
  const usage = countUsage([RUNS_PAGE[2]], { now: NOW, jobsByRun: { 3: JOBS_OF_3 } });
  assert.deepEqual(usage, { runs: 1, minutes: 1 + 13 });
});

test('ci-lite-local-proof rule 18: only the workflows with several jobs (or a matrix) are read job by job', async () => {
  const { isMultiJobWorkflow } = await load();
  assert.equal(isMultiJobWorkflow('name: x\njobs:\n  ci-lite:\n    name: ci lite\n    steps: []\n'), false);
  assert.equal(isMultiJobWorkflow('jobs:\n  a:\n    steps: []\n  b:\n    steps: []\n'), true);
  assert.equal(isMultiJobWorkflow('jobs:\n  a:\n    strategy:\n      matrix:\n        n: [1, 2]\n'), true);
});

test('ci-lite-local-proof rule 18: each ceiling alone raises the warning, below both there is only the summary line', async () => {
  const { evaluateUsage, MAX_RUNS, MAX_MINUTES } = await load();
  assert.equal(MAX_RUNS, 500);
  assert.equal(MAX_MINUTES, 3000);
  const calm = evaluateUsage({ runs: 100, minutes: 500 });
  assert.equal(calm.line, 'Actions ce mois : 100 runs, 500 min (plafonds 500 runs / 3 000 min)');
  assert.equal(calm.warning, null);
  assert.equal(evaluateUsage({ runs: 499, minutes: 2999 }).warning, null);
  assert.match(evaluateUsage({ runs: 500, minutes: 10 }).warning, /500 runs, 10 min/);
  assert.match(evaluateUsage({ runs: 10, minutes: 3000 }).warning, /10 runs, 3 000 min/);
});

test('ci-lite-local-proof rule 18: an API error is a warning and the exit code stays 0', () => {
  const res = spawnSync(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^::warning::Consommation Actions illisible : /);
});

test('ci-lite-local-proof rule 18: a run not started counts as a run and 0 minutes; a cancelled run counts only the jobs that started', async () => {
  const { countUsage, readsJobs } = await load();
  ['queued', 'waiting', 'pending', 'requested'].forEach((status) => {
    const waiting = run(20, { status, conclusion: null, run_started_at: at(15 * DAY - 40 * MIN), created_at: at(15 * DAY - 40 * MIN) });
    assert.deepEqual(countUsage([waiting], { now: NOW }), { runs: 1, minutes: 0 }, status);
  });
  const cancelled = run(21, { conclusion: 'cancelled', updated_at: at(9 * DAY + 40 * MIN) });
  const jobs = [
    { started_at: at(9 * DAY), completed_at: at(9 * DAY + 90_000), conclusion: 'cancelled' },
    { started_at: null, completed_at: at(9 * DAY + 40 * MIN), conclusion: 'cancelled' },
  ];
  assert.deepEqual(countUsage([cancelled], { now: NOW, jobsByRun: { 21: jobs } }), { runs: 1, minutes: 2 });
  assert.deepEqual(countUsage([cancelled], { now: NOW, jobsByRun: { 21: [jobs[1]] } }), { runs: 1, minutes: 0 }, 'no job started: 0');
  assert.equal(readsJobs(cancelled, () => false), true, 'a cancelled run of a single-job workflow is read job by job');
  assert.equal(readsJobs(run(22), () => false), false);
  assert.equal(readsJobs(run(23, { conclusion: 'skipped' }), () => true), false);
});

test('ci-lite-local-proof rule 18: every API read carries a 20 s timeout, and a timeout is an error the step turns into its usual warning', async () => {
  const { githubGet, FETCH_TIMEOUT_MS } = await load();
  assert.equal(FETCH_TIMEOUT_MS, 20_000);
  let seen;
  const never = (url, init) => new Promise((resolve, reject) => {
    seen = init;
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
  await assert.rejects(githubGet({ repo: 'o/r', token: 't', url: 'actions/runs', timeoutMs: 20, fetchImpl: never }), (err) => err.name === 'TimeoutError');
  assert.ok(seen.signal instanceof AbortSignal);
  const ok = await githubGet({ repo: 'o/r', token: 't', url: 'x', fetchImpl: async (u, init) => ({ ok: true, json: async () => ({ signal: init.signal instanceof AbortSignal }) }) });
  assert.deepEqual(ok, { signal: true });
  assert.doesNotMatch(require('fs').readFileSync(SCRIPT, 'utf8').replace(/githubGet[\s\S]*?\n}\n/, ''), /\bfetch\(/, 'the one fetch is the timed one');
});
