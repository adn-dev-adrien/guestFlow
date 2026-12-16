#!/usr/bin/env node
/**
 * Rule 18 of specs/tech/ci-lite-local-proof.md — the month's GitHub Actions consumption, read by the last step of `ci lite`.
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo node scripts/check-actions-usage.mjs
 *
 * Counts, since the first day of the calendar month (UTC): the workflow runs (every event and conclusion) and the job-minutes
 * (per job, `completed_at − started_at` rounded up to the minute; jobs are read for the runs of workflows with more than one
 * job and for cancelled runs; a single-job run counts its own duration, a skipped run 0, a run in progress its elapsed time; a run not started — queued,
 * waiting, pending, requested — counts 0 minutes, and a cancelled run counts only the jobs that started, which are read). One line goes to the job
 * summary; at or above either ceiling a `::warning::` annotation carries both numbers. The step never fails: an API error is a
 * warning too, and the exit code is always 0 — a red would make more runs. The counting is pure and exported; the CLI only does I/O.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_RUNS = 500;
export const MAX_MINUTES = 3000;
const PER_PAGE = 100;
const MAX_PAGES = 30;

/** → the first instant of the calendar month of `now`, UTC, as a Date. */
export const monthStart = (now) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** → whole minutes between two instants, rounded up (GitHub bills each started minute); 0 when an end is missing before the start. */
export function minutesBetween(start, end) {
  const ms = new Date(end) - new Date(start);
  return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 60_000) : 0;
}

export const FETCH_TIMEOUT_MS = 20_000;
/** A run in one of these states has started no job: it is a run, not a minute. */
const NOT_STARTED = new Set(['queued', 'waiting', 'pending', 'requested']);

/** → true when a run's jobs must be read: its workflow has several jobs, or it was cancelled (only the jobs that started cost). */
export const readsJobs = (run, isMulti) => run.conclusion !== 'skipped' && (run.conclusion === 'cancelled' || isMulti(String(run.path).split('@')[0]));

/** → the billed minutes of one run: only the jobs that started when they were read, its own duration otherwise; a skipped or not-started run or job counts 0. */
export function runMinutes(run, jobs, now) {
  if (run.conclusion === 'skipped' || NOT_STARTED.has(run.status)) return 0;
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
export function countUsage(runs, { now, jobsByRun = {} }) {
  const since = monthStart(now);
  const counted = runs.filter((run) => new Date(run.created_at) >= since);
  return {
    runs: counted.length,
    minutes: counted.reduce((sum, run) => sum + runMinutes(run, jobsByRun[run.id], now), 0),
  };
}

const spaced = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** → `{ line, warning }`: the summary line, and the annotation text when either ceiling is reached (null otherwise). */
export function evaluateUsage({ runs, minutes }) {
  const line = `Actions ce mois : ${runs} runs, ${spaced(minutes)} min (plafonds ${MAX_RUNS} runs / ${spaced(MAX_MINUTES)} min)`;
  const over = runs >= MAX_RUNS || minutes >= MAX_MINUTES;
  return { line, warning: over ? `${line} — plafond atteint : ${runs} runs, ${spaced(minutes)} min` : null };
}

/** → the workflow files with more than one job, or a matrix: only their runs are read job by job. */
export function isMultiJobWorkflow(source) {
  const jobs = (source.split(/^jobs:\s*$/m)[1] || '').match(/^ {2}[A-Za-z0-9_-]+:\s*$/gm) || [];
  return jobs.length !== 1 || /^\s+matrix:/m.test(source);
}

/** → the parsed body of one GitHub API read; it gives up after `timeoutMs` (rule 18: the step must never hang or turn `ci lite` red). */
export async function githubGet({ repo, token, url, timeoutMs = FETCH_TIMEOUT_MS, fetchImpl = fetch }) {
  const res = await fetchImpl(`https://api.github.com/repos/${repo}/${url}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  return res.json();
}

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_STEP_SUMMARY: summary } = process.env;
  try {
    if (!token || !repo) throw new Error('GITHUB_TOKEN ou GITHUB_REPOSITORY absent');
    const get = (url) => githubGet({ repo, token, url });
    const now = new Date();
    const since = monthStart(now).toISOString().slice(0, 10);
    const runs = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await get(`actions/runs?created=%3E%3D${since}&per_page=${PER_PAGE}&page=${page}`);
      runs.push(...body.workflow_runs);
      if (body.workflow_runs.length < PER_PAGE || runs.length >= body.total_count) break;
    }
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
    const jobsByRun = {};
    for (const run of runs.filter((r) => readsJobs(r, isMulti))) {
      jobsByRun[run.id] = (await get(`actions/runs/${run.id}/jobs?per_page=${PER_PAGE}`)).jobs;
    }
    const { line, warning } = evaluateUsage(countUsage(runs, { now, jobsByRun }));
    console.log(line);
    if (summary) fs.appendFileSync(summary, `${line}\n`);
    if (warning) console.log(`::warning::${warning}`);
  } catch (err) {
    console.log(`::warning::Consommation Actions illisible : ${err.message || err}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then((code) => process.exit(code));
