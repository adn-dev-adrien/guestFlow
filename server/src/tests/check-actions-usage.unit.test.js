// specs/tech/ci-lite-local-proof.md rule 18 — the Actions usage of the month, counted on recorded API pages (no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'check-actions-usage.mjs');
const load = () => import(pathToFileURL(SCRIPT).href);

// Every instant is an offset from the first of a month (UTC) two years ahead, so no date is written down and no month
// with ceilings of its own (MONTH_CEILINGS, always a past month) is ever the one under test.
const nowReal = new Date();
const FIRST = new Date(Date.UTC(nowReal.getUTCFullYear() + 2, nowReal.getUTCMonth(), 1));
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
  // The signal is injected: no real timer decides whether the test passes (Node 22 does not keep the loop alive for AbortSignal.timeout).
  const controller = new AbortController();
  const never = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
  const pending = githubGet({ repo: 'o/r', token: 't', url: 'actions/runs', signal: controller.signal, fetchImpl: never });
  controller.abort(new DOMException('timed out', 'TimeoutError'));
  await assert.rejects(pending, (err) => err.name === 'TimeoutError');
  let seen;
  const ok = await githubGet({ repo: 'o/r', token: 't', url: 'x', fetchImpl: async (u, init) => { seen = init; return { ok: true, json: async () => ({ signal: init.signal instanceof AbortSignal }) }; } });
  assert.deepEqual(ok, { signal: true });
  assert.ok(seen.signal instanceof AbortSignal, 'the default is the timed signal');
  assert.doesNotMatch(require('fs').readFileSync(SCRIPT, 'utf8').replace(/githubGet[\s\S]*?\n}\n/, ''), /\bfetch\(/, 'the one fetch is the timed one');
});

test('ci-lite-local-proof rule 18: a run waiting for approval, or ended action_required / startup_failure / stale, is a run and 0 minutes', async () => {
  const { countUsage, readsJobs } = await load();
  const waiting = run(30, { status: 'action_required', conclusion: null, created_at: at(9 * DAY), run_started_at: at(9 * DAY) });
  assert.deepEqual(countUsage([waiting], { now: NOW }), { runs: 1, minutes: 0 });
  ['action_required', 'startup_failure', 'stale'].forEach((conclusion) => {
    const ended = run(31, { conclusion, updated_at: at(9 * DAY + 40 * MIN) });
    assert.deepEqual(countUsage([ended], { now: NOW }), { runs: 1, minutes: 0 }, conclusion);
    assert.equal(readsJobs(ended, () => true), false, `${conclusion}: no job to read`);
  });
});

test('ci-lite-local-proof rule 18: a re-run run of a single-job workflow is read job by job and every attempt is summed', async () => {
  const { countUsage, readsJobs } = await load();
  const rerun = run(40, { run_attempt: 2 });
  assert.equal(readsJobs(rerun, () => false), true);
  assert.equal(readsJobs(run(41, { run_attempt: 1 }), () => false), false);
  const jobs = [
    { started_at: at(9 * DAY), completed_at: at(9 * DAY + 90_000), conclusion: 'success' },
    { started_at: at(9 * DAY + 10 * MIN), completed_at: at(9 * DAY + 12 * MIN), conclusion: 'success' },
  ];
  assert.deepEqual(countUsage([rerun], { now: NOW, jobsByRun: { 40: jobs } }), { runs: 1, minutes: 4 });
});

const page = (runs, total) => ({ total_count: total ?? runs.length, workflow_runs: runs });
const many = (n, extra, from = 1000) => Array.from({ length: n }, (_, i) => run(from + i, extra));
// The page number of a recorded `actions/runs` URL: each page holds runs of its own (the reader dedupes by id).
const pageOf = (url) => Number(/[?&]page=(\d+)/.exec(url)[1]);

test('ci-lite-local-proof rule 18: the run line and its warning come before any job read, and at the run ceiling no job is read', async () => {
  const { measureUsage, MAX_RUNS } = await load();
  const urls = [];
  const emitted = [];
  const get = async (url) => {
    urls.push(url);
    if (url.startsWith('actions/runs?')) return page(many(100, undefined, pageOf(url) * 1000), MAX_RUNS);
    throw new Error('a job read');
  };
  const out = await measureUsage({ get, now: NOW, isMulti: () => true, emit: (line, warning) => emitted.push({ line, warning }) });
  assert.equal(urls.some((u) => u.includes('/jobs')), false);
  assert.equal(out.warning !== null, true);
  assert.match(emitted[0].line, /500 runs, minutes non comptées/);
  assert.match(emitted[0].warning, /plafond atteint/);
  assert.equal(emitted.length, 1);
});

test('ci-lite-local-proof rule 18: below the ceiling the line is emitted first, jobs are read 5 at a time with filter=all, and at most MAX_JOB_READS', async () => {
  const { measureUsage, MAX_JOB_READS, JOB_READ_PARALLELISM } = await load();
  assert.equal(JOB_READ_PARALLELISM, 5);
  const runs = many(MAX_JOB_READS + 20, { conclusion: 'cancelled' });
  let inFlight = 0;
  let peak = 0;
  let reads = 0;
  const emitted = [];
  const get = async (url) => {
    if (url.startsWith('actions/runs?')) return url.endsWith('page=1') ? page(runs.slice(0, 100), runs.length) : page(runs.slice(100), runs.length);
    assert.match(url, /\/jobs\?filter=all&/);
    assert.equal(emitted.length, 1, 'the run line was emitted before the first job read');
    inFlight += 1; reads += 1; peak = Math.max(peak, inFlight);
    await new Promise((r) => setImmediate(r));
    inFlight -= 1;
    return { jobs: [{ started_at: at(9 * DAY), completed_at: at(9 * DAY + MIN), conclusion: 'cancelled' }] };
  };
  const out = await measureUsage({ get, now: NOW, isMulti: () => false, emit: (line, warning) => emitted.push({ line, warning }) });
  assert.equal(reads, MAX_JOB_READS);
  assert.equal(peak <= JOB_READ_PARALLELISM && peak > 1, true, `peak ${peak}`);
  assert.match(out.line, /≥ \d+ min/, 'unread jobs make the minutes a lower bound');
});

test('ci-lite-local-proof rule 18: pagination stops at page 10 (the API cap of 1 000 results) and says « ≥ 1 000 runs » with a warning', async () => {
  const { measureUsage, MAX_PAGES } = await load();
  assert.equal(MAX_PAGES, 10);
  const pages = [];
  const emitted = [];
  const get = async (url) => { pages.push(url); return page(many(100, undefined, pageOf(url) * 1000), 1500); };
  const out = await measureUsage({ get, now: NOW, isMulti: () => true, emit: (line, warning) => emitted.push({ line, warning }) });
  assert.equal(pages.length, 10);
  assert.match(out.line, /≥ 1 000 runs/);
  assert.notEqual(out.warning, null);
});

test('ci-lite-local-proof rule 18: the job summary takes one line, the last and complete one', async () => {
  const fsMod = require('node:fs');
  const os = require('node:os');
  const pathMod = require('node:path');
  const { spawnSync } = require('node:child_process');
  const dir = fsMod.mkdtempSync(pathMod.join(os.tmpdir(), 'gf-usage-summary-'));
  try {
    const summary = pathMod.join(dir, 'summary.md');
    const script = pathMod.join(__dirname, '..', '..', '..', 'scripts', 'check-actions-usage.mjs');
    const res = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary } });
    assert.equal(res.status, 0);
    assert.match(res.stdout, /::warning::Consommation Actions illisible/);
    assert.equal(fsMod.existsSync(summary) ? fsMod.readFileSync(summary, 'utf8') : '', '', 'nothing measured, nothing summarised');
  } finally {
    fsMod.rmSync(dir, { recursive: true, force: true });
  }
});

test('ci-lite-local-proof rule 18: a run seen on two pages (created while they were read) counts once', async () => {
  const { measureUsage } = await load();
  const emitted = [];
  const get = async (url) => {
    if (url.startsWith('actions/runs?')) return pageOf(url) === 1 ? page(many(100, undefined, 1), 150) : page(many(50, undefined, 100), 150);
    return { jobs: [] };
  };
  await measureUsage({ get, now: NOW, isMulti: () => false, emit: (line) => emitted.push(line) });
  assert.match(emitted[0], /\b149 runs\b/);
});

test('ci-lite-local-proof rule 18: a month with ceilings of its own warns at those, the others at 500 runs / 3 000 min', async () => {
  const { ceilingsFor, evaluateUsage, MONTH_CEILINGS, MAX_RUNS, MAX_MINUTES } = await load();
  const [month, own] = Object.entries(MONTH_CEILINGS)[0];
  const inside = new Date(`${month}-15T12:00:00Z`);
  assert.deepEqual(ceilingsFor(inside), own);
  assert.deepEqual(ceilingsFor(NOW), { runs: MAX_RUNS, minutes: MAX_MINUTES });
  assert.equal(evaluateUsage({ runs: own.runs - 1, minutes: own.minutes - 1, ceilings: own }).warning, null);
  assert.ok(evaluateUsage({ runs: own.runs, minutes: 0, ceilings: own }).warning);
  assert.match(evaluateUsage({ runs: 1, minutes: 1, ceilings: own }).line, new RegExp(`plafonds ${String(own.runs).replace(/\B(?=(\d{3})+(?!\d))/g, '[\\s\\u00a0\\u202f]')} runs`));
});

test('ci-lite-local-proof rule 18: a month with a minutesFrom counts runs over the month but minutes only from that day', async () => {
  const { countUsage } = await load();
  const early = run(901, { created_at: at(2 * DAY), run_started_at: at(2 * DAY), updated_at: at(2 * DAY + 30 * MIN) });
  const late = run(902, { created_at: at(12 * DAY), run_started_at: at(12 * DAY), updated_at: at(12 * DAY + 5 * MIN) });
  const all = countUsage([early, late], { now: NOW });
  const from = countUsage([early, late], { now: NOW, minutesFrom: new Date(FIRST.getTime() + 10 * DAY) });
  assert.equal(all.runs, 2);
  assert.equal(from.runs, 2, 'every run of the month still counts');
  assert.equal(from.minutes, all.minutes - 30, 'the minutes before minutesFrom are left out');
});

test('ci-lite-local-proof rule 18: a run created while the pages are read does not make the count « capped »', async () => {
  const { measureUsage } = await load();
  const emitted = [];
  let created = false;
  const get = async (url) => {
    if (!url.startsWith('actions/runs?')) return { jobs: [] };
    // 250 runs when page 1 is read; one more appears before page 2, shifting the list by one.
    const total = created ? 251 : 250;
    const p = pageOf(url);
    created = true;
    const ids = Array.from({ length: total }, (_, i) => total - i).slice((p - 1) * 100, p * 100);
    return page(ids.map((id) => run(id)), total);
  };
  await measureUsage({ get, now: NOW, isMulti: () => false, emit: (line, warning) => emitted.push({ line, warning }) });
  assert.doesNotMatch(emitted[0].line, /≥/);
  assert.equal(emitted[0].warning, null);
});
