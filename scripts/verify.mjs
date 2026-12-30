#!/usr/bin/env node
/**
 * `npm run verify` — the one command run before every push (specs/tech/ci-lite-local-proof.md rules 1-9).
 * The full suites run here; GitHub only re-checks the fast gates and the proof this command publishes
 * (commit status `local/verify`, read by `ci lite`).
 *
 *   npm run verify                       # against origin/master
 *   npm run verify -- --base origin/inte/plugins
 *   npm run verify -- --full-e2e         # the three E2E jobs whole (the release); without it, only the E2E the branch touches
 *   npm run verify -- --no-push          # run, publish only when the SHA is already on GitHub
 *   npm run verify -- --dry-run          # print the plan (and the steps the cache would skip), run and publish nothing
 *   npm run verify -- --no-cache         # run every unit step even when this tree already proved it
 *
 * In order, fast first; every step runs even after a red one so the summary is complete:
 *   1. everything `npm run prepush` runs (gates, lockfile, meta tests, burn-in), minus its touched-E2E step
 *   2. the full server (one run, 8 files at a time) with, beside it, a second lane (one step at a time, at most 4 test workers) of the small suites and builds: guest app, studio, control-plane suites and the four builds; then the isolated pass of the touched server tests (another day's zone), then the client suite (3 shards)
 *   3. E2E the branch touches (rule 2: whole only with --full-e2e, at the release); the burn-in of the E2E specs the branch adds
 * Rule 11 of test-suite-diet: a unit step whose input subtrees are unchanged since a green run on this Mac (< 7 days) is skipped (`--no-cache` forces it).
 * Then, green and HEAD different from the remote branch → push; the proof is published on the tested SHA, and a red
 * `ci lite` run is re-run once the proof is green (rule 6).
 *
 * The plan, the refusals, the status text and the exit code are pure and exported; `main` does the I/O.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildPlan, changedFiles, e2eSpecsOf, metaTestsFor, readServerTests } from './prepush.mjs';
import { lockProblems } from './fetch-plugins.mjs';
import { addedFiles, classifyAdded } from './test-runner/burn-in.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUEST = 'server/src/plugins/guest-app/apps/guest';
const STUDIO = 'server/src/plugins/guest-app/apps/studio';
export const CONTEXT = 'local/verify';
export const DESCRIPTION_MAX = 140;
/** Rule 1.2: test files the server suite runs at a time (server-test-isolation rule 24); `npm test` itself stays at 4. */
export const SERVER_CONCURRENCY = '8';
/** Rule 24 (amended 2026-12-26, tests-ci-5): the small suites and the builds run in a second lane beside the server suite, one step at a time, at most this many test workers. */
export const LANE_PROCESSES = 4;
const SMALL = { lane: 'small' };
/**
 * test-suite-diet rule 11: the subtrees of HEAD each unit step reads (a step whose inputs are all unchanged is not run again).
 * The server tests read `scripts/`, `.github/`, `.claude/`, `specs/`, `versions.d/`, `client/`, `integrations/`… — every top-level entry
 * of HEAD but `e2e/` (rule 12: a fix limited to `e2e/` re-runs the E2E only). `.nvmrc` is in every list: another Node is another run.
 */
export const serverInputsOf = (topLevel) => topLevel.filter((p) => p !== 'e2e');
const NODE = ['.nvmrc'];
/** A moved plugin's sources are ignored by git: the lock is what tells two versions apart. */
const LOCK = 'scripts/plugins.lock.json';
/** Client tests read the WordPress connector and plugin server modules (gift-voucher card back, SAS cheque bodies). */
const CLIENT_INPUTS = ['client', 'integrations', 'server/src/plugins', 'package-lock.json', LOCK, ...NODE];
const GUEST_INPUTS = [GUEST, LOCK, ...NODE];
/** `apps/studio/vite.config.js` aliases `@guestflow` → `client/src` and `@guest` → the guest app. */
const STUDIO_INPUTS = [STUDIO, GUEST, 'client/src', 'client/package-lock.json', LOCK, ...NODE];
const CONTROL_PLANE_INPUTS = ['control-plane', ...NODE];
const cappedVitest = `npm test -- --maxWorkers=${LANE_PROCESSES}`;

/** Rule 1.2: the full suites, as the `unit-tests.yml` jobs ran them. */
export function fullSuiteSteps({ topLevel = [] } = {}) {
  const SERVER_INPUTS = serverInputsOf(topLevel);
  const shards = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));
  return [
    // One run, not two shards (the shards are for GitHub's 15-minute cap, rule 19), at 8 files at a time (rule 24): never more than 8 cores at once.
    { name: 'server suite', cmd: 'node ../scripts/test-runner/run-test-shard.mjs 1/1', cwd: 'server', counts: true, inputs: SERVER_INPUTS, env: { GUESTFLOW_TEST_CONCURRENCY: SERVER_CONCURRENCY } },
    ...shards(3, (n) => ({ name: `client suite, shard ${n}/3`, cmd: `npm test -- --shard=${n}/3`, cwd: 'client', counts: true, inputs: CLIENT_INPUTS })),
    { name: 'client build + initial JavaScript budget', cmd: 'npm run build && cd .. && node scripts/check-bundle-budget.mjs', cwd: 'client', inputs: CLIENT_INPUTS, ...SMALL },
    { name: 'guest app suite', cmd: cappedVitest, cwd: GUEST, counts: true, inputs: GUEST_INPUTS, ...SMALL },
    { name: 'guest app build + 200 kB first-load budget', cmd: `npm run build && cd ${path.posix.relative(GUEST, '.')} && node scripts/check-bundle-budget.mjs --dist ${GUEST}/dist --budget 200000`, cwd: GUEST, inputs: GUEST_INPUTS, ...SMALL },
    { name: 'studio app suite', cmd: cappedVitest, cwd: STUDIO, counts: true, inputs: STUDIO_INPUTS, ...SMALL },
    { name: 'studio app build', cmd: 'npm run build', cwd: STUDIO, inputs: STUDIO_INPUTS, ...SMALL },
    { name: 'control-plane server suite', cmd: 'npm test', cwd: 'control-plane/server', counts: true, inputs: CONTROL_PLANE_INPUTS, ...SMALL },
    { name: 'control-plane client suite', cmd: cappedVitest, cwd: 'control-plane/client', counts: true, inputs: CONTROL_PLANE_INPUTS, ...SMALL },
    { name: 'control-plane client build', cmd: 'npm run build', cwd: 'control-plane/client', inputs: CONTROL_PLANE_INPUTS, ...SMALL },
  ];
}

/**
 * Rule 24 (amended 2026-12-26): the plan cut in two lanes. `main` is every step that is not `lane: 'small'`, in order; `lane` the small
 * suites and builds, run one at a time (their test workers capped at LANE_PROCESSES) from the moment `main[anchor]` — the server suite — starts,
 * and joined before the step after it.
 */
export function splitLanes(plan) {
  const main = plan.filter((s) => s.lane !== 'small');
  return { main, lane: plan.filter((s) => s.lane === 'small'), anchor: main.findIndex((s) => s.name === 'server suite') };
}

const E2E_ENV = { CI: 'true' };
/** test-suite-diet rule 2: the smoke suite (and its burn-in replay) runs 4 workers on the Mac; bare and production build stay at one. */
export const SMOKE_WORKERS = '4';
const SMOKE_ENV = { ...E2E_ENV, E2E_WORKERS: SMOKE_WORKERS };
/** The specs of the serialised projects of `e2e/projects.js`: touched, they run with one worker (`--no-deps` would otherwise run them beside the `chromium` specs). */
const SERIALISED_SPECS = createRequire(import.meta.url)('../e2e/projects.js').PROJECTS.filter((p) => p.name !== 'chromium').flatMap((p) => [].concat(p.testMatch));
export const isSerialised = (file) => SERIALISED_SPECS.some((re) => re.test(file));

/** Rule 2: files that make the `bare` job relevant when the scope is « touched ». */
const BARE_AREA = /^(?:e2e\/(?:bare|fixtures)\/|e2e\/(?:global-setup|wipe-db|projects|clientUrl)\.js$|playwright\.bare\.config\.js$)/;
/** Rule 2: files that make the `production-build` job relevant when the scope is « touched ». */
const PROD_AREA = /^(?:e2e\/prod\/|playwright\.prod\.config\.js$|scripts\/build-plugin-packages\.mjs$|server\/src\/plugins\/[^/]+\/(?:manifest\.json|package\.json)$)/;

/**
 * Rule 2: the three E2E jobs `e2e.yml` ran, all with `CI=true`; the smoke steps add `E2E_WORKERS=4` (test-suite-diet rule 2), bare and production build keep one worker.
 * `--full-e2e` (the release) → the whole smoke suite, the bare install and the production build.
 * Otherwise, pull request or not, smoke runs the specs the branch touches; bare and production-build run only when the branch touches what they exercise.
 * `scope` is what the status description reports.
 */
export function e2eSteps({ fullE2e, changed, added = [], serialised = isSerialised }) {
  const full = Boolean(fullE2e);
  const replayed = new Set(classifyAdded(added).e2e);
  const specs = e2eSpecsOf(changed).filter((f) => !replayed.has(f));
  let smoke;
  if (full) smoke = { name: 'E2E smoke, the whole suite', cmd: 'npm run test:e2e', e2e: true, e2eCounts: true, scope: 'full', env: SMOKE_ENV };
  else if (!specs.length) smoke = { name: 'E2E smoke, no spec touched by the branch (an added spec runs in its burn-in)', noop: true, e2e: true, scope: 'touched' };
  else if (specs.some(serialised)) smoke = { name: `E2E smoke, specs the branch touches (${specs.length}), one worker: a serialised spec is among them`, cmd: `node e2e/wipe-db.js && npx playwright test --no-deps ${specs.join(' ')}`, e2e: true, e2eCounts: true, scope: 'touched', env: E2E_ENV };
  else smoke = { name: `E2E smoke, specs the branch touches (${specs.length})`, cmd: `node e2e/wipe-db.js && npx playwright test --no-deps ${specs.join(' ')}`, e2e: true, e2eCounts: true, scope: 'touched', env: SMOKE_ENV };
  const scope = full ? 'full' : 'touched';
  const bare = { name: 'E2E bare install (no plugin)', cmd: 'npm run test:e2e:bare', e2e: true, scope, env: E2E_ENV };
  const prod = { name: 'E2E production build (plugin packages)', cmd: '(cd client && npm run build) && node scripts/build-plugin-packages.mjs && npm run test:e2e:prod', e2e: true, scope, env: E2E_ENV };
  return [
    smoke,
    full || changed.some((f) => BARE_AREA.test(f)) ? bare : { ...bare, name: 'E2E bare install, nothing it exercises is touched', cmd: undefined, noop: true },
    full || changed.some((f) => PROD_AREA.test(f)) ? prod : { ...prod, name: 'E2E production build, nothing it exercises is touched', cmd: undefined, noop: true },
  ];
}

/** A change that can touch a server test or a fixture it loads (rule 38's closure reads `tests/` folders and `scripts/` modules). */
const MAY_TOUCH_SERVER_TESTS = /^(?:server\/.*\/tests\/|server\/scripts\/|scripts\/)/;

/**
 * ci-lite-local-proof rules 19-20: the isolated pass of the touched server tests, in a zone whose date is not Paris's; a green no-op, named
 * as such, when nothing the branch changed can be a server test.
 */
export function isolatedStep({ base, changed, topLevel = [] }) {
  if (!changed.some((f) => MAY_TOUCH_SERVER_TESTS.test(f))) return { name: 'isolated pass, no server test touched by the branch', noop: true };
  return { name: 'isolated pass: the server tests the branch touches, each with only its plugins, on another day', cmd: `node scripts/plugin-removal.mjs isolated --base ${base}`, inputs: serverInputsOf(topLevel) };
}

/** Rule 1: the ordered plan (prepush's steps, the full suites, the isolated pass, then E2E and the burn-in of the added E2E specs). */
export function buildVerifyPlan({ base, changed, fullE2e = false, added = [], topLevel = [], metaTests = [] }) {
  // The meta tests run as prepush runs them (seconds): the server suite that also holds them may be skipped by the cache (rule 11). No plugin test step: the suite runs those files.
  const fast = buildPlan({ base, changed: changed.filter((f) => !e2eSpecsOf([f]).length), metaTests, e2e: false });
  const [smoke, ...rest] = e2eSteps({ fullE2e, changed, added });
  const burnIn = classifyAdded(added).e2e.length
    ? [{ name: 'burn-in of the added E2E specs (rule 18)', cmd: `node scripts/test-runner/burn-in.mjs --base ${base} --suite e2e`, env: SMOKE_ENV }]
    : [];
  const [serverSuite, ...otherSuites] = fullSuiteSteps({ topLevel });
  return [...fast, serverSuite, isolatedStep({ base, changed, topLevel }), ...otherSuites, smoke, ...burnIn, ...rest];
}

/** `24.23.1` matches `24.23.0` (major and minor, rule 4). */
export function nodeMatches(version, nvmrc) {
  const [a, b] = String(version).replace(/^v/, '').split('.');
  const [c, d] = String(nvmrc).trim().replace(/^v/, '').split('.');
  return a === c && b === d;
}

/** Rules 2-4: why `verify` refuses to start. An empty list means it may. */
export function refusals({ argv, dirtyFiles, nodeVersion, nvmrc, pluginProblems = [] }) {
  const out = [];
  if (argv.includes('--no-e2e')) out.push('--no-e2e est refusé : une preuve inclut toujours le E2E.');
  if (dirtyFiles.length) out.push(`des fichiers sont modifiés, indexés ou non suivis (${dirtyFiles.slice(0, 5).join(', ')}${dirtyFiles.length > 5 ? ', …' : ''}) : la preuve décrit HEAD et rien d'autre, commit (ou ignore) d'abord.`);
  if (!nodeMatches(nodeVersion, nvmrc)) out.push(`Node ${String(nodeVersion).replace(/^v/, '')} ne correspond pas à .nvmrc (${String(nvmrc).trim()}) : \`nvm use\`.`);
  // plugin-repositories rule 10: the folders are ignored by git, so a linked or stale one does not show as dirty.
  out.push(...pluginProblems);
  return out;
}

const stripAnsi = (text) => text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');

/** The test total a suite printed: node's `ℹ tests N` or Vitest's `Tests  … (N)`; null when neither shows. */
export function parseTestCount(output) {
  const text = stripAnsi(output);
  const node = text.match(/^ℹ tests (\d+)/m);
  if (node) return Number(node[1]);
  const vitest = text.match(/^\s*Tests\s+.*\((\d+)\)/m);
  return vitest ? Number(vitest[1]) : null;
}

/** Playwright's closing line (`  148 passed (3.2m)`, with `2 failed`/`1 skipped` beside it): the tests that passed; null when it shows none. */
export function parsePlaywrightCount(output) {
  const m = stripAnsi(output).match(/^\s*(\d+) passed/m);
  return m ? Number(m[1]) : null;
}

/** server-test-isolation rule 15: the files the reporter announced as over half the per-file cap, `{ file, seconds }`, file from the repository root (`cwd` = the suite's folder). */
export function parseSlowFiles(output, cwd = 'server') {
  return [...stripAnsi(output).matchAll(/^⚠ (\S+): its tests ran ([\d.]+) s, over half of the/gm)].map((m) => ({ file: `${cwd}/${m[1]}`, seconds: Number(m[2]) }));
}

/** Rule 15: the slow files the branch adds or modifies (`changed`, paths from the repository root). */
export const slowFilesTouched = (slow, changed) => slow.filter((s) => changed.includes(s.file));

const group = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** Rule 6 and test-suite-diet rule 3: the status description, ≤ 140 characters; `e2eMs` / `e2eTests` are the smoke step's wall time and test count. */
export function statusDescription({ tests, scope, ms, nodeVersion, red = [], e2eMs = null, e2eTests = null }) {
  const [major, minor] = String(nodeVersion).replace(/^v/, '').split('.');
  const e2e = [`e2e ${scope}${e2eMs ? ` ${formatDuration(e2eMs)}` : ''}`, ...(e2eTests ? [`${group(e2eTests)} tests`] : [])];
  // Least useful last: the cut below takes the tail first.
  const parts = [`${group(tests)} tests`, ...e2e, `${Math.max(1, Math.round(ms / 60000))} min`, `Node ${major}.${minor}`];
  const text = (red.length ? [`RED: ${red.join(', ')}`, ...parts] : parts).join(' · ');
  return text.length > DESCRIPTION_MAX ? `${text.slice(0, DESCRIPTION_MAX - 1)}…` : text;
}

/** `git ls-remote origin refs/heads/<branch>` → the SHA of the remote branch, or null when it does not exist. */
export const parseLsRemote = (output) => (String(output).split('\n').find(Boolean) || '').split(/\s+/)[0] || null;

/** `git@github.com:owner/repo.git` | `https://github.com/owner/repo` → `owner/repo`; null when it is not a GitHub remote. */
export function repoSlug(url) {
  const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(String(url).trim());
  return m ? m[1] : null;
}

/** `origin/master` → `master`, `origin/inte/plugins` → `inte/plugins`. */
export const baseBranch = (base) => String(base).replace(/^origin\//, '');

/** Rule 3: the paths `git status --porcelain` lists (modified, staged, untracked and not ignored). */
export const dirtyFilesOf = (porcelain) => String(porcelain).split('\n').filter(Boolean).map((l) => l.slice(3));

/**
 * Rules 5, 6, 8: what happens after the steps. On a branch, `HEAD` is pushed (never forced) whenever it differs from the remote
 * branch, and only on green; a red run is published only when the remote branch already holds `HEAD`, so the pull request shows it.
 * A detached HEAD (rule 8) publishes when GitHub already knows the SHA.
 */
export function publication({ ghAuthenticated, sha, remoteSha, onGitHub, branch, noPush, allGreen, moved = false }) {
  if (moved) return { push: false, publish: false, reason: 'preuve non publiée : HEAD a bougé pendant l\'exécution' };
  if (!ghAuthenticated) return { push: false, publish: false, reason: 'preuve non publiée : gh non authentifié' };
  if (!branch) {
    return onGitHub ? { push: false, publish: true, reason: null } : { push: false, publish: false, reason: 'preuve non publiée : HEAD détaché et absent de GitHub' };
  }
  if (remoteSha === sha) return { push: false, publish: true, reason: null };
  if (noPush) return { push: false, publish: false, reason: 'preuve non publiée : --no-push et origin/' + branch + ' ne porte pas HEAD' };
  if (!allGreen) return { push: false, publish: false, reason: 'preuve non publiée : étape rouge, rien n\'est poussé' };
  return { push: true, publish: true, reason: null };
}

/** Rule 5: the one push `verify` ever does — upstream set, never forced. */
export const pushArgs = (branch) => ['push', '-u', 'origin', branch];

/**
 * Rule 6: after a green proof, the `ci lite` run that failed for want of it is re-run, so the pull request turns green without a new push.
 * Needed when the previous proof on this SHA was red, or whenever the SHA is the head of an open pull request.
 */
export function shouldRerunCiLite({ newState, previousState, hasOpenPr }) {
  return newState === 'success' && (hasOpenPr || previousState === 'failure' || previousState === 'error');
}

/** The id of the latest failed run in `gh run list --json databaseId,conclusion` (newest first), or null. */
export function failedRunId(runs) {
  const failed = (runs || []).find((r) => r.conclusion === 'failure');
  return failed ? failed.databaseId : null;
}

export const statusState = (results) => (results.some((r) => r.status === 'red') ? 'failure' : 'success');

/** Rule 9: the summary lines and the exit code (0 only when every step is green and the proof is published). */
export function summarise(results, { sha, published, reason, slow = [] }) {
  const mark = { ok: '✓', red: '✗' };
  const lines = results.map((r) => `  ${mark[r.status]} ${r.name} (${formatDuration(r.ms)})`);
  if (slow.length) lines.push(`\n  over half the per-file cap (server-test-isolation rule 15): ${slow.map((s) => `${s.file} ${s.seconds} s`).join(', ')}`);
  lines.push(published ? `\nproof published on ${sha}` : `\n${reason || 'preuve non publiée'}`);
  return { text: lines.join('\n'), code: results.every((r) => r.status === 'ok') && published ? 0 : 1 };
}

export const formatDuration = (ms = 0) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);

/** test-suite-diet rule 11: how long a green step stays proved. */
export const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
export const CACHE_FILE = path.join(os.homedir(), '.cache', 'guestflow-verify', 'steps.json');

/** A unit step the cache may skip: it declares inputs and runs something; E2E steps, gates and no-ops never do. */
export const cacheable = (step) => Array.isArray(step.inputs) && step.inputs.length > 0 && Boolean(step.cmd) && !step.e2e && !step.noop;

/** `{ path: tree sha }` for the step's inputs; `revParse(spec)` answers the sha of `HEAD:<path>` or null, a missing path is the string `absent`. */
export const hashInputs = (step, revParse) => Object.fromEntries((step.inputs || []).map((p) => [p, revParse(`HEAD:${p}`) || 'absent']));

/** The fingerprint two runs of a step must share: its name and its input hashes, sorted. */
export const cacheKeyFor = (step, hashes) => JSON.stringify([step.name, Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b))]);

/** The green entry that proves `step` on these hashes (same fingerprint, younger than 7 days), or null. */
export function cachedProof(cache, step, hashes, now = Date.now()) {
  const entry = cache && cache[step.name];
  if (!entry || !cacheable(step) || cacheKeyFor(step, entry.inputs || {}) !== cacheKeyFor(step, hashes)) return null;
  const age = now - Date.parse(entry.at);
  return age >= 0 && age < CACHE_TTL_MS ? entry : null;
}

/** The cache after a green run (a new object). */
export const recordProof = (cache, step, hashes, { sha, at, tests }) => ({ ...cache, [step.name]: { inputs: hashes, sha, at, tests: tests ?? null } });

/** The cache after a red run: the step's entry is gone. */
export function forgetProof(cache, step) {
  const { [step.name]: _gone, ...rest } = cache || {};
  return rest;
}

/** `↷ <step> — proved on <short sha> at <HH:MM, date> (<n> tests)`. */
export function proofLine(step, entry) {
  const d = new Date(entry.at);
  const pad = (n) => String(n).padStart(2, '0');
  const when = `${pad(d.getHours())}:${pad(d.getMinutes())}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  return `↷ ${step.name} — proved on ${entry.sha.slice(0, 9)} at ${when}${entry.tests != null ? ` (${entry.tests} tests)` : ''}`;
}

export function readCache(file = CACHE_FILE) {
  try { const parsed = JSON.parse(fs.readFileSync(file, 'utf8')); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; }
}

export function writeCache(cache, file = CACHE_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(cache, null, 2)}\n`);
}

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });

/** Runs one step, mirroring its output and keeping the tail to read the test total from. */
function runStep(step, { buffered = false } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    let tail = '';
    let held = '';
    const keep = (chunk) => { tail = (tail + chunk).slice(-200_000); };
    // The second lane's output is held and printed in one block when the step ends, so it does not interleave with the server suite's.
    const show = (stream, c) => { if (buffered) held = (held + c).slice(-200_000); else stream.write(c); };
    const child = spawn(step.cmd, { shell: true, cwd: path.join(ROOT, step.cwd || '.'), stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, ...step.env } });
    child.stdout.on('data', (c) => { show(process.stdout, c); keep(c); });
    child.stderr.on('data', (c) => { show(process.stderr, c); keep(c); });
    child.on('close', (code) => { if (buffered) process.stdout.write(`\n── (second lane) ${step.name}\n   $ ${step.cmd}\n${held}`); resolve({ name: step.name, status: code === 0 ? 'ok' : 'red', ms: Date.now() - started, tests: step.counts ? parseTestCount(tail) : null, e2eTests: step.e2eCounts ? parsePlaywrightCount(tail) : null, slow: step.counts ? parseSlowFiles(tail, step.cwd) : [] }); });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? null : argv[i + 1]; };
  const base = at('--base') || 'origin/master';
  const dryRun = argv.includes('--dry-run');
  const nvmrc = fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8');

  if (!dryRun) {
    const refused = refusals({ argv, dirtyFiles: dirtyFilesOf(run('git', ['status', '--porcelain']).stdout), nodeVersion: process.version, nvmrc, pluginProblems: lockProblems(ROOT) });
    if (refused.length) { console.error(`verify refusé :\n${refused.map((r) => `  - ${r}`).join('\n')}`); return 1; }
  }

  const fetched = run('git', ['fetch', '--no-tags', 'origin', baseBranch(base)]);
  if (fetched.status !== 0) {
    console.error(`git fetch origin ${baseBranch(base)} a échoué : ${(fetched.stderr || '').trim()}`);
    if (!dryRun) return 1;
  }

  const sha = run('git', ['rev-parse', 'HEAD']).stdout.trim();
  const branch = run('git', ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
  const repo = repoSlug(run('git', ['remote', 'get-url', 'origin']).stdout);
  const ghAuthenticated = run('gh', ['auth', 'status']).status === 0 && Boolean(repo);
  const prState = () => (ghAuthenticated && branch ? run('gh', ['pr', 'view', branch, '--repo', repo, '--json', 'state', '-q', '.state']).stdout.trim() : '');
  const changed = changedFiles(base);
  const topLevel = run('git', ['ls-tree', '--name-only', 'HEAD']).stdout.trim().split('\n').filter(Boolean);
  const plan = buildVerifyPlan({ base, changed, added: addedFiles(base), fullE2e: argv.includes('--full-e2e'), topLevel, metaTests: metaTestsFor(changed, readServerTests()) });
  const noCache = argv.includes('--no-cache');
  let cache = readCache();
  const revParse = (spec) => { const r = run('git', ['rev-parse', '--verify', '-q', spec]); return r.status === 0 ? r.stdout.trim() : null; };
  const proof = (step) => (cacheable(step) && !noCache ? cachedProof(cache, step, hashInputs(step, revParse)) : null);
  const e2e = plan.find((s) => s.e2e);
  console.log(`verify ${sha.slice(0, 9)} against ${base}: ${changed.length} file(s) touched, ${plan.length} step(s), e2e ${e2e.scope}, Node ${process.version}.\n`);

  if (dryRun) {
    plan.forEach((s) => console.log(`── ${s.name}\n   ${s.noop ? '(nothing to run)' : proof(s) ? `${proofLine(s, proof(s))} — would be skipped` : `$ ${Object.entries(s.env || {}).map(([k, v]) => `${k}=${v} `).join('')}${s.cmd}${s.cwd ? `   [${s.cwd}]` : ''}${s.lane ? '   (second lane)' : ''}`}`));
    console.log('\ndry run: nothing was run, nothing was published.');
    return 0;
  }

  const started = Date.now();
  const { main: mainPlan, lane, anchor } = splitLanes(plan);
  const done = new Map();
  // test-suite-diet rule 11: a unit step this tree already proved is skipped, its count carried; a green run writes its entry, a red one removes it.
  const execute = async (step, opts) => {
    const hit = proof(step);
    if (hit) {
      console.log(`\n${proofLine(step, hit)}`);
      return { name: step.name, status: 'ok', ms: 0, tests: hit.tests, slow: [], cached: true };
    }
    const result = await runStep(step, opts);
    if (cacheable(step)) {
      cache = result.status === 'ok' ? recordProof(cache, step, hashInputs(step, revParse), { sha, at: new Date().toISOString(), tests: result.tests }) : forgetProof(cache, step);
      writeCache(cache);
    }
    return result;
  };
  let laneRun = Promise.resolve();
  const startLane = () => {
    console.log(`\n── second lane, beside the server suite: ${lane.length} small suite(s) and build(s), one at a time, at most ${LANE_PROCESSES} test workers`);
    laneRun = lane.reduce((chain, step) => chain.then(async () => { done.set(step.name, await execute(step, { buffered: true })); }), Promise.resolve());
  };
  for (const [i, step] of mainPlan.entries()) {
    if (step.noop) { done.set(step.name, { name: step.name, status: 'ok', ms: 0, tests: null, slow: [] }); continue; }
    if (!proof(step)) console.log(`\n── ${step.name}\n   $ ${step.cmd}`);
    if (i === anchor) startLane();
    done.set(step.name, await execute(step));
    if (i === anchor) await laneRun;
  }
  await laneRun;
  const results = plan.map((s) => done.get(s.name));
  const slow = results.flatMap((r) => r.slow || []);
  const slowTouched = slowFilesTouched(slow, changed);
  if (slowTouched.length) results.push({ name: `a test file the branch touches runs over half the per-file cap: ${slowTouched.map((s) => s.file).join(', ')} (split it)`, status: 'red', ms: 0, tests: null });

  const moved = run('git', ['rev-parse', 'HEAD']).stdout.trim() !== sha;
  const allGreen = results.every((r) => r.status === 'ok');
  const remoteSha = branch && ghAuthenticated ? parseLsRemote(run('git', ['ls-remote', 'origin', `refs/heads/${branch}`]).stdout) : null;
  const onGitHub = ghAuthenticated && run('gh', ['api', `repos/${repo}/commits/${sha}`, '--silent']).status === 0;
  let plannedPublication = publication({ ghAuthenticated, sha, remoteSha, onGitHub, branch, noPush: argv.includes('--no-push'), allGreen, moved });

  if (plannedPublication.push) {
    const pushed = run('git', pushArgs(branch), { stdio: 'inherit' });
    if (pushed.status !== 0) plannedPublication = { push: false, publish: false, reason: 'preuve non publiée : le push a été refusé' };
  }

  let published = false;
  if (plannedPublication.publish) {
    const red = results.filter((r) => r.status === 'red').map((r) => r.name.split(',')[0]);
    const smoke = done.get(e2e.name);
    const description = statusDescription({ tests: results.reduce((n, r) => n + (r.tests || 0), 0), scope: e2e.scope, ms: Date.now() - started, nodeVersion: process.version, red, e2eMs: smoke && !e2e.noop ? smoke.ms : null, e2eTests: smoke ? smoke.e2eTests : null });
    const previous = run('gh', ['api', `repos/${repo}/commits/${sha}/status`, '-q', `.statuses[] | select(.context == "${CONTEXT}") | .state`]).stdout.trim();
    const newState = statusState(results);
    const posted = run('gh', ['api', `repos/${repo}/statuses/${sha}`, '-f', `state=${newState}`, '-f', `context=${CONTEXT}`, '-f', `description=${description}`, '--silent']);
    published = posted.status === 0;
    if (!published) plannedPublication.reason = `preuve non publiée : ${(posted.stderr || 'échec de gh api').trim()}`;
    else if (shouldRerunCiLite({ newState, previousState: previous, hasOpenPr: prState() === 'OPEN' })) {
      const listed = run('gh', ['run', 'list', '--repo', repo, '--workflow', 'ci-lite.yml', '--commit', sha, '--json', 'databaseId,conclusion']);
      const id = listed.status === 0 ? failedRunId(JSON.parse(listed.stdout || '[]')) : null;
      if (id === null) console.log('ci lite : aucun run en échec sur ce SHA, rien à relancer.');
      else console.log(run('gh', ['run', 'rerun', String(id), '--repo', repo, '--failed']).status === 0 ? `ci lite : run ${id} relancé (étapes en échec).` : `ci lite : le run ${id} n'a pas pu être relancé.`);
    }
  }

  const { text, code } = summarise(results, { sha, published, reason: plannedPublication.reason, slow });
  console.log(`\nverify summary\n${text}`);
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then((code) => process.exit(code));
