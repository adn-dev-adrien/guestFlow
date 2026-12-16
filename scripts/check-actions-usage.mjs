#!/usr/bin/env node
/**
 * Rule 18 of specs/tech/ci-lite-local-proof.md — the month's GitHub Actions consumption, read by the last step of `ci lite`.
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo node scripts/check-actions-usage.mjs
 *
 * Counts, since the first day of the calendar month (UTC): the workflow runs (every event and conclusion) and the job-minutes
 * (per job, `completed_at − started_at` rounded up to the minute; jobs are read for the runs of workflows with more than one
 * job and for cancelled runs; a single-job run counts its own duration, a skipped run 0, a run in progress its elapsed time; a run not started — queued,
 * waiting, pending, requested, action_required — counts 0 minutes, and a cancelled run counts only the jobs that started, which are read). One line goes to the job
 * summary; at or above either ceiling a `::warning::` annotation carries both numbers. The step never fails: an API error is a
 * warning too, and the exit code is always 0 — a red would make more runs. The counting is pure and exported; the CLI only does I/O.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_RUNS = 500;
export const MAX_MINUTES = 3000;
/**
 * Rule 18: a month whose ceilings differ (Adrien, 2026-12-16). December 2026 already held 835 runs and 27 824 job-minutes
 * spent before the 2026-12-13 switch to the local proof: its runs are counted over the month against 1 000, and its minutes
 * only from `minutesFrom` against the usual 3 000 (from that day the multi-job runs are few enough to be read job by job,
 * so the count is as exact as any month's; the month's 770 earlier ones could not be, and a ceiling set on their wall-time
 * fallback would mean nothing).
 */
export const MONTH_CEILINGS = { '2026-12': { runs: 1000, minutes: 3000, minutesFrom: '2026-12-13' } };
/** → the ceilings of the calendar month (UTC) of `now`. */
export const ceilingsFor = (now) => MONTH_CEILINGS[now.toISOString().slice(0, 7)] || { runs: MAX_RUNS, minutes: MAX_MINUTES };
const minutesSince = (ceilings, now) => (ceilings.minutesFrom ? new Date(`${ceilings.minutesFrom}T00:00:00Z`) : monthStart(now));
const PER_PAGE = 100;
/** The `created` filter of the runs API returns at most 1 000 results: ten pages of 100. */
export const MAX_PAGES = 10;
export const MAX_JOB_READS = 150;
export const JOB_READ_PARALLELISM = 5;

/** → the first instant of the calendar month of `now`, UTC, as a Date. */
export const monthStart = (now) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** → whole minutes between two instants, rounded up (GitHub bills each started minute); 0 when an end is missing before the start. */
export function minutesBetween(start, end) {
  const ms = new Date(end) - new Date(start);
  return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 60_000) : 0;
}

export const FETCH_TIMEOUT_MS = 20_000;
/** A run in one of these states has started no job: it is a run, not a minute. */
const NOT_STARTED = new Set(['queued', 'waiting', 'pending', 'requested', 'action_required']);
/** A run that ended with one of these conclusions never started a job either. */
const NEVER_RAN = new Set(['skipped', 'action_required', 'startup_failure', 'stale']);

/** → true when a run's jobs must be read: its workflow has several jobs, it was cancelled (only the jobs that started cost) or it was re-run (every attempt is billed). */
export const readsJobs = (run, isMulti) => !NEVER_RAN.has(run.conclusion) && (run.conclusion === 'cancelled' || run.run_attempt > 1 || isMulti(String(run.path).split('@')[0]));

/** → the billed minutes of one run: only the jobs that started when they were read, its own duration otherwise; a skipped or not-started run or job counts 0. */
export function runMinutes(run, jobs, now) {
  if (NEVER_RAN.has(run.conclusion) || NOT_STARTED.has(run.status)) return 0;
  if (jobs) {
    return jobs.reduce((sum, job) => {
      if (job.conclusion === 'skipped' || !job.started_at) return sum;
      return sum + minutesBetween(job.started_at, job.completed_at || now);
    }, 0);
  }
  const start = run.run_started_at || run.created_at;
  return minutesBetween(start, run.status === 'completed' ? run.updated_at : now);
}

/**
 * @param {object[]} runs the workflow runs of the repository
 * @param {{ now: Date, jobsByRun?: Record<string, object[]> }} ctx `jobsByRun`: the jobs of the runs whose workflow has several jobs
 * @returns {{ runs: number, minutes: number }} counted from the first day of `now`'s month (UTC)
 */
export function countUsage(runs, { now, jobsByRun = {}, minutesFrom = monthStart(now) }) {
  const since = monthStart(now);
  const counted = runs.filter((run) => new Date(run.created_at) >= since);
  const timed = counted.filter((run) => new Date(run.created_at) >= minutesFrom);
  return {
    runs: counted.length,
    minutes: timed.reduce((sum, run) => sum + runMinutes(run, jobsByRun[run.id], now), 0),
  };
}

const spaced = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/**
 * → `{ line, warning }`: the summary line, and the annotation text when either ceiling is reached (null otherwise).
 * `minutes: null` = not counted (the run ceiling was already reached); `runsCapped` = the API's 1 000-result cap was hit;
 * `minutesPartial` = some jobs were not read, the minutes are a lower bound.
 */
export function evaluateUsage({ runs, minutes, runsCapped = false, minutesPartial = false, ceilings = { runs: MAX_RUNS, minutes: MAX_MINUTES }, minutesFrom = null }) {
  const runsText = `${runsCapped ? '≥ ' : ''}${spaced(runs)} runs`;
  const minutesText = minutes === null ? 'minutes non comptées' : `${minutesPartial ? '≥ ' : ''}${spaced(minutes)} min${minutesFrom ? ` depuis le ${minutesFrom.slice(8, 10)}/${minutesFrom.slice(5, 7)}` : ''}`;
  const line = `Actions ce mois : ${runsText}, ${minutesText} (plafonds ${spaced(ceilings.runs)} runs / ${spaced(ceilings.minutes)} min)`;
  const over = runs >= ceilings.runs || runsCapped || (minutes !== null && minutes >= ceilings.minutes);
  return { line, warning: over ? `${line} — plafond atteint : ${runsText}, ${minutesText}` : null };
}

/** → `items` mapped by `fn`, at most `limit` calls in flight. */
export async function mapBounded(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * The whole measurement, with its reads injected. The run count (and its warning) is emitted before any job is read; once
 * the run ceiling is reached, or the runs list was cut by the API cap, no job is read at all.
 * @param {{ get: (url: string) => Promise<object>, now: Date, isMulti: (file: string) => boolean, emit: (line: string, warning: string|null) => void }} io
 */
export async function measureUsage({ get, now, isMulti, emit }) {
  const since = monthStart(now).toISOString().slice(0, 10);
  const runs = [];
  const seen = new Set();
  let total = 0;
  let lastFull = false;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = await get(`actions/runs?created=%3E%3D${since}&per_page=${PER_PAGE}&page=${page}`);
    total = body.total_count ?? 0;
    // A run created while the pages are read shifts the next page: dedupe by id.
    for (const run of body.workflow_runs) if (!seen.has(run.id)) { seen.add(run.id); runs.push(run); }
    lastFull = page === MAX_PAGES && body.workflow_runs.length === PER_PAGE;
    if (body.workflow_runs.length < PER_PAGE || runs.length >= total) break;
  }
  // Capped only when the API's last readable page was full: a run created while the pages were read raises `total_count`
  // past the runs listed, and is not a reason to warn.
  const runsCapped = lastFull && total > runs.length;
  const ceilings = ceilingsFor(now);
  const first = evaluateUsage({ runs: runs.length, minutes: null, runsCapped, ceilings });
  emit(first.line, first.warning);
  if (runs.length >= ceilings.runs || runsCapped) return first;
  const minutesFrom = minutesSince(ceilings, now);
  const wanted = runs.filter((r) => new Date(r.created_at) >= minutesFrom && readsJobs(r, isMulti));
  const toRead = wanted.slice(0, MAX_JOB_READS);
  const jobsByRun = {};
  await mapBounded(toRead, JOB_READ_PARALLELISM, async (run) => {
    jobsByRun[run.id] = (await get(`actions/runs/${run.id}/jobs?filter=all&per_page=${PER_PAGE}`)).jobs;
  });
  const counted = countUsage(runs, { now, jobsByRun, minutesFrom });
  const final = evaluateUsage({ ...counted, minutesPartial: wanted.length > toRead.length, ceilings, minutesFrom: ceilings.minutesFrom });
  emit(final.line, final.warning);
  return final;
}

/** → the workflow files with more than one job, or a matrix: only their runs are read job by job. */
export function isMultiJobWorkflow(source) {
  const jobs = (source.split(/^jobs:\s*$/m)[1] || '').match(/^ {2}[A-Za-z0-9_-]+:\s*$/gm) || [];
  return jobs.length !== 1 || /^\s+matrix:/m.test(source);
}

/** → the parsed body of one GitHub API read; it gives up after `timeoutMs` (or when the injected `signal` aborts) (rule 18: the step must never hang or turn `ci lite` red). */
export async function githubGet({ repo, token, url, timeoutMs = FETCH_TIMEOUT_MS, signal = AbortSignal.timeout(timeoutMs), fetchImpl = fetch }) {
  const res = await fetchImpl(`https://api.github.com/repos/${repo}/${url}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    signal,
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  return res.json();
}

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_STEP_SUMMARY: summary } = process.env;
  try {
    if (!token || !repo) throw new Error('GITHUB_TOKEN ou GITHUB_REPOSITORY absent');
    const get = (url) => githubGet({ repo, token, url });
    const root = process.env.GITHUB_WORKSPACE || process.cwd();
    const multi = new Map();
    const isMulti = (file) => {
      if (!multi.has(file)) {
        // A workflow no longer in the tree is read job by job: its runs may hold several.
        const source = fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8') : null;
        multi.set(file, source === null || isMultiJobWorkflow(source));
      }
      return multi.get(file);
    };
    // The runs line is logged before any job read (so a step cut by its timeout still shows it); the job summary takes
    // only the last, complete line.
    let last = null;
    const emit = (line, warning) => {
      console.log(line);
      last = line;
      if (warning) console.log(`::warning::${warning}`);
    };
    await measureUsage({ get, now: new Date(), isMulti, emit });
    if (summary && last) fs.appendFileSync(summary, `${last}\n`);
  } catch (err) {
    console.log(`::warning::Consommation Actions illisible : ${err.message || err}`);
  }
  return 0;
}

const invokedPath = () => { try { return fs.realpathSync(process.argv[1]); } catch { return null; } };
if (process.argv[1] && invokedPath() === fs.realpathSync(fileURLToPath(import.meta.url))) main().then((code) => process.exit(code));
