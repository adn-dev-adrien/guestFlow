#!/usr/bin/env node
/**
 * `npm run verify` — the one command run before every push (specs/tech/ci-lite-local-proof.md rules 1-9).
 * The full suites run here; GitHub only re-checks the fast gates and the proof this command publishes
 * (commit status `local/verify`, read by `ci lite`).
 *
 *   npm run verify                       # against origin/master
 *   npm run verify -- --base origin/inte/plugins
 *   npm run verify -- --full-e2e         # the whole E2E suite even when a pull request is open
 *   npm run verify -- --no-push          # run, publish only when the SHA is already on GitHub
 *   npm run verify -- --dry-run          # print the plan, run and publish nothing
 *
 * In order, fast first; every step runs even after a red one so the summary is complete:
 *   1. everything `npm run prepush` runs (gates, lockfile, meta tests, burn-in), minus its touched-E2E step
 *   2. the full server (2 shards), client (3 shards + bundle budget), guest app, studio and control-plane suites
 *   3. E2E: the whole suite while the branch has no pull request, the touched specs afterwards (rule 2)
 * Then, green and HEAD not yet on GitHub → push; the proof is published on the tested SHA.
 *
 * The plan, the refusals, the status text and the exit code are pure and exported; `main` does the I/O.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildPlan, changedFiles, e2eSpecsOf, metaTestsFor, pluginTestsFor, readPluginTests, readServerTests } from './prepush.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUEST = 'server/src/plugins/guest-app/apps/guest';
const STUDIO = 'server/src/plugins/guest-app/apps/studio';
export const CONTEXT = 'local/verify';
export const DESCRIPTION_MAX = 140;

/** Rule 1.2: the full suites, as the `unit-tests.yml` jobs ran them. */
export function fullSuiteSteps() {
  const shards = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));
  return [
    ...shards(2, (n) => ({ name: `server suite, shard ${n}/2`, cmd: `node ../scripts/test-runner/run-test-shard.mjs ${n}/2`, cwd: 'server', counts: true })),
    ...shards(3, (n) => ({ name: `client suite, shard ${n}/3`, cmd: `npm test -- --shard=${n}/3`, cwd: 'client', counts: true })),
    { name: 'client build + initial JavaScript budget', cmd: 'npm run build && cd .. && node scripts/check-bundle-budget.mjs', cwd: 'client' },
    { name: 'guest app suite', cmd: 'npm test', cwd: GUEST, counts: true },
    { name: 'guest app build + 200 kB first-load budget', cmd: `npm run build && cd ${path.posix.relative(GUEST, '.')} && node scripts/check-bundle-budget.mjs --dist ${GUEST}/dist --budget 200000`, cwd: GUEST },
    { name: 'studio app suite', cmd: 'npm test', cwd: STUDIO, counts: true },
    { name: 'studio app build', cmd: 'npm run build', cwd: STUDIO },
    { name: 'control-plane server suite', cmd: 'npm test', cwd: 'control-plane/server', counts: true },
    { name: 'control-plane client suite', cmd: 'npm test', cwd: 'control-plane/client', counts: true },
    { name: 'control-plane client build', cmd: 'npm run build', cwd: 'control-plane/client' },
  ];
}

/**
 * Rule 2: the E2E step. No pull request yet (or `--full-e2e`) → the whole suite; otherwise only the specs the branch touches.
 * `scope` is what the status description reports.
 */
export function e2eStep({ hasPr, fullE2e, changed }) {
  if (fullE2e || !hasPr) {
    return { name: 'E2E, the whole suite', cmd: 'node e2e/wipe-db.js && npx playwright test', e2e: true, scope: 'full' };
  }
  const specs = e2eSpecsOf(changed);
  if (!specs.length) return { name: 'E2E, no spec touched by the branch', noop: true, e2e: true, scope: 'touched' };
  return { name: `E2E specs the branch touches (${specs.length})`, cmd: `node e2e/wipe-db.js && npx playwright test ${specs.join(' ')}`, e2e: true, scope: 'touched' };
}

/** Rule 1: the ordered plan (prepush's steps, the full suites, then E2E). */
export function buildVerifyPlan({ base, changed, metaTests, pluginTests = [], hasPr, fullE2e = false }) {
  const fast = buildPlan({ base, changed: changed.filter((f) => !e2eSpecsOf([f]).length), metaTests, pluginTests, e2e: false });
  return [...fast, ...fullSuiteSteps(), e2eStep({ hasPr, fullE2e, changed })];
}

/** `24.23.1` matches `24.23.0` (major and minor, rule 4). */
export function nodeMatches(version, nvmrc) {
  const [a, b] = String(version).replace(/^v/, '').split('.');
  const [c, d] = String(nvmrc).trim().replace(/^v/, '').split('.');
  return a === c && b === d;
}

/** Rules 2-4: why `verify` refuses to start. An empty list means it may. */
export function refusals({ argv, dirtyFiles, nodeVersion, nvmrc }) {
  const out = [];
  if (argv.includes('--no-e2e')) out.push('--no-e2e est refusé : une preuve inclut toujours le E2E.');
  if (dirtyFiles.length) out.push(`des fichiers suivis sont modifiés ou indexés (${dirtyFiles.slice(0, 5).join(', ')}${dirtyFiles.length > 5 ? ', …' : ''}) : la preuve décrit HEAD et rien d'autre, commit d'abord.`);
  if (!nodeMatches(nodeVersion, nvmrc)) out.push(`Node ${String(nodeVersion).replace(/^v/, '')} ne correspond pas à .nvmrc (${String(nvmrc).trim()}) : \`nvm use\`.`);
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

const group = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** Rule 6: the status description, ≤ 140 characters. */
export function statusDescription({ tests, scope, ms, nodeVersion, red = [] }) {
  const [major, minor] = String(nodeVersion).replace(/^v/, '').split('.');
  const parts = [`${group(tests)} tests`, `e2e ${scope}`, `${Math.max(1, Math.round(ms / 60000))} min`, `Node ${major}.${minor}`];
  const text = (red.length ? [`RED: ${red.join(', ')}`, ...parts] : parts).join(' · ');
  return text.length > DESCRIPTION_MAX ? `${text.slice(0, DESCRIPTION_MAX - 1)}…` : text;
}

/**
 * Rules 5, 6, 8: what happens after the steps. Nothing is pushed on red; a red run on a SHA already on GitHub is still
 * published so the pull request shows it.
 */
export function publication({ ghAuthenticated, onGitHub, branch, noPush, allGreen }) {
  if (!ghAuthenticated) return { push: false, publish: false, reason: 'preuve non publiée : gh non authentifié' };
  if (onGitHub) return { push: false, publish: true, reason: null };
  if (!branch) return { push: false, publish: false, reason: 'preuve non publiée : HEAD détaché et absent de GitHub' };
  if (noPush) return { push: false, publish: false, reason: 'preuve non publiée : --no-push et le SHA n\'est pas sur GitHub' };
  if (!allGreen) return { push: false, publish: false, reason: 'preuve non publiée : étape rouge, rien n\'est poussé' };
  return { push: true, publish: true, reason: null };
}

export const statusState = (results) => (results.some((r) => r.status === 'red') ? 'failure' : 'success');

/** Rule 9: the summary lines and the exit code (0 only when every step is green and the proof is published). */
export function summarise(results, { sha, published, reason }) {
  const mark = { ok: '✓', red: '✗' };
  const lines = results.map((r) => `  ${mark[r.status]} ${r.name} (${formatDuration(r.ms)})`);
  lines.push(published ? `\nproof published on ${sha}` : `\n${reason || 'preuve non publiée'}`);
  return { text: lines.join('\n'), code: results.every((r) => r.status === 'ok') && published ? 0 : 1 };
}

export const formatDuration = (ms = 0) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });

/** Runs one step, mirroring its output and keeping the tail to read the test total from. */
function runStep(step) {
  return new Promise((resolve) => {
    const started = Date.now();
    let tail = '';
    const keep = (chunk) => { tail = (tail + chunk).slice(-200_000); };
    const child = spawn(step.cmd, { shell: true, cwd: path.join(ROOT, step.cwd || '.'), stdio: ['inherit', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => { process.stdout.write(c); keep(c); });
    child.stderr.on('data', (c) => { process.stderr.write(c); keep(c); });
    child.on('close', (code) => resolve({ name: step.name, status: code === 0 ? 'ok' : 'red', ms: Date.now() - started, tests: step.counts ? parseTestCount(tail) : null }));
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? null : argv[i + 1]; };
  const base = at('--base') || 'origin/master';
  const dryRun = argv.includes('--dry-run');
  const nvmrc = fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8');

  if (!dryRun) {
    const dirtyFiles = run('git', ['status', '--porcelain', '--untracked-files=no']).stdout.split('\n').filter(Boolean).map((l) => l.slice(3));
    const refused = refusals({ argv, dirtyFiles, nodeVersion: process.version, nvmrc });
    if (refused.length) { console.error(`verify refusé :\n${refused.map((r) => `  - ${r}`).join('\n')}`); return 1; }
  }

  const sha = run('git', ['rev-parse', 'HEAD']).stdout.trim();
  const branch = run('git', ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
  const ghAuthenticated = run('gh', ['auth', 'status']).status === 0;
  const hasPr = ghAuthenticated && run('gh', ['pr', 'view', '--json', 'number']).status === 0;
  const changed = changedFiles(base);
  const plan = buildVerifyPlan({ base, changed, metaTests: metaTestsFor(changed, readServerTests()), pluginTests: pluginTestsFor(changed, readPluginTests()), hasPr, fullE2e: argv.includes('--full-e2e') });
  const e2e = plan.find((s) => s.e2e);
  console.log(`verify ${sha.slice(0, 9)} against ${base}: ${changed.length} file(s) touched, ${plan.length} step(s), e2e ${e2e.scope}, Node ${process.version}.\n`);

  if (dryRun) {
    plan.forEach((s) => console.log(`── ${s.name}\n   ${s.noop ? '(nothing to run)' : `$ ${s.cmd}${s.cwd ? `   [${s.cwd}]` : ''}`}`));
    console.log('\ndry run: nothing was run, nothing was published.');
    return 0;
  }

  const started = Date.now();
  const results = [];
  for (const step of plan) {
    if (step.noop) { results.push({ name: step.name, status: 'ok', ms: 0, tests: null }); continue; }
    console.log(`\n── ${step.name}\n   $ ${step.cmd}`);
    results.push(await runStep(step));
  }

  const moved = run('git', ['rev-parse', 'HEAD']).stdout.trim() !== sha;
  const allGreen = results.every((r) => r.status === 'ok');
  const onGitHub = ghAuthenticated && run('gh', ['api', `repos/{owner}/{repo}/commits/${sha}`, '--silent']).status === 0;
  let plannedPublication = moved
    ? { push: false, publish: false, reason: 'preuve non publiée : HEAD a bougé pendant l\'exécution' }
    : publication({ ghAuthenticated, onGitHub, branch, noPush: argv.includes('--no-push'), allGreen });

  if (plannedPublication.push) {
    const pushed = run('git', ['push', '-u', 'origin', branch], { stdio: 'inherit' });
    if (pushed.status !== 0) plannedPublication = { push: false, publish: false, reason: 'preuve non publiée : le push a été refusé' };
  }

  let published = false;
  if (plannedPublication.publish) {
    const red = results.filter((r) => r.status === 'red').map((r) => r.name.split(',')[0]);
    const description = statusDescription({ tests: results.reduce((n, r) => n + (r.tests || 0), 0), scope: e2e.scope, ms: Date.now() - started, nodeVersion: process.version, red });
    const posted = run('gh', ['api', `repos/{owner}/{repo}/statuses/${sha}`, '-f', `state=${statusState(results)}`, '-f', `context=${CONTEXT}`, '-f', `description=${description}`, '--silent']);
    published = posted.status === 0;
    if (!published) plannedPublication.reason = `preuve non publiée : ${(posted.stderr || 'échec de gh api').trim()}`;
  }

  const { text, code } = summarise(results, { sha, published, reason: plannedPublication.reason });
  console.log(`\nverify summary\n${text}`);
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then((code) => process.exit(code));
