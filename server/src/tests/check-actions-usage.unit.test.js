// specs/tech/ci-lite-local-proof.md rule 17 — the Actions usage of the month, counted on recorded API pages (no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'check-actions-usage.mjs');
const load = () => import(pathToFileURL(SCRIPT).href);

const NOW = new Date('2026-12-16T12:00:00Z');
const run = (id, extra) => ({
  id, created_at: '2026-12-10T08:00:00Z', run_started_at: '2026-12-10T08:00:00Z', updated_at: '2026-12-10T08:02:10Z',
  status: 'completed', conclusion: 'success', path: '.github/workflows/ci-lite.yml', ...extra,
});

// A recorded page of `GET /actions/runs`, then of `GET /actions/runs/<id>/jobs` for the one multi-job workflow.
const RUNS_PAGE = [
  run(1),
  run(2, { conclusion: 'skipped', updated_at: '2026-12-10T08:00:03Z' }),
  run(3, { path: '.github/workflows/unit-tests.yml', updated_at: '2026-12-10T08:30:00Z' }),
  run(4, { created_at: '2026-11-30T23:59:59Z', run_started_at: '2026-11-30T23:59:59Z', updated_at: '2026-12-01T00:10:00Z' }),
  run(5, { status: 'in_progress', conclusion: null, run_started_at: '2026-12-16T11:56:30Z', created_at: '2026-12-16T11:56:30Z' }),
];
const JOBS_OF_3 = [
  { started_at: '2026-12-10T08:00:00Z', completed_at: '2026-12-10T08:00:20Z', conclusion: 'success' },
  { started_at: '2026-12-10T08:00:00Z', completed_at: '2026-12-10T08:12:01Z', conclusion: 'success' },
  { started_at: null, completed_at: null, conclusion: 'skipped' },
];

test('ci-lite-local-proof rule 17: a run counts from the first day of the month (UTC), a skipped run 0, a single-job run its own duration rounded up, a run in progress its elapsed time', async () => {
  const { countUsage, monthStart } = await load();
  assert.equal(monthStart(NOW).toISOString(), '2026-12-01T00:00:00.000Z');
  const usage = countUsage(RUNS_PAGE.filter((r) => r.id !== 3), { now: NOW });
  // run 1: 2 min 10 s → 3; run 2: skipped → 0; run 4: created on 30 November (UTC) → not counted; run 5: 3 min 30 s → 4.
  assert.deepEqual(usage, { runs: 3, minutes: 7 });
});

test('ci-lite-local-proof rule 17: a multi-job run is counted job by job, each job rounded up, a skipped job 0', async () => {
  const { countUsage } = await load();
  const usage = countUsage([RUNS_PAGE[2]], { now: NOW, jobsByRun: { 3: JOBS_OF_3 } });
  assert.deepEqual(usage, { runs: 1, minutes: 1 + 13 });
});

test('ci-lite-local-proof rule 17: only the workflows with several jobs (or a matrix) are read job by job', async () => {
  const { isMultiJobWorkflow } = await load();
  assert.equal(isMultiJobWorkflow('name: x\njobs:\n  ci-lite:\n    name: ci lite\n    steps: []\n'), false);
  assert.equal(isMultiJobWorkflow('jobs:\n  a:\n    steps: []\n  b:\n    steps: []\n'), true);
  assert.equal(isMultiJobWorkflow('jobs:\n  a:\n    strategy:\n      matrix:\n        n: [1, 2]\n'), true);
});

test('ci-lite-local-proof rule 17: each ceiling alone raises the warning, below both there is only the summary line', async () => {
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

test('ci-lite-local-proof rule 17: an API error is a warning and the exit code stays 0', () => {
  const res = spawnSync(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^::warning::Consommation Actions illisible : /);
});
