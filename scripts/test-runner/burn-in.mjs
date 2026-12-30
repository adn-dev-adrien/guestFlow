#!/usr/bin/env node
/**
 * Burn-in of the test files a pull request ADDS — specs/tech/test-suite-overhaul.md rule 18.
 *
 *   node scripts/test-runner/burn-in.mjs --base origin/master                 # server, client, guest, studio
 *   node scripts/test-runner/burn-in.mjs --base origin/master --suite e2e     # the new Playwright specs
 *   node scripts/test-runner/burn-in.mjs --base origin/master --list          # what would be replayed, as JSON
 *   node scripts/test-runner/burn-in.mjs --base origin/master --list --github-output   # `server=true|false`… for a workflow
 *
 * The files `git diff --diff-filter=A <base>...HEAD` lists (never a modified one: its flake risk is lower and the job
 * stays short) are replayed twice after the normal run. Client, guest and studio passes are shuffled with their own seed,
 * printed so a red can be reproduced; the two server passes differ only by being fresh processes (`node --test` has no
 * shuffle), so no seed is printed for them. Any red replay fails the run (exit 1). No added file in a suite = that suite is skipped, exit 0.
 *
 *   server           its own process per file (`node --test`), the package's own flags, preloads and reporters
 *   client / guest / studio   Vitest, shuffled with the pass's seed, on one worker (a throttled pool)
 *   e2e              `playwright test <files> --repeat-each=2` (the replays are the repetitions); only e2e/specs, the main
 *                  config: a spec added under e2e/bare (the `bare` job) is not replayed
 *
 * The selection and the command lines are pure and exported; the CLI only does I/O.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { arrivedFiles } from '../lib/pluginLockFiles.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const GUEST = 'server/src/plugins/guest-app/apps/guest';
const STUDIO = 'server/src/plugins/guest-app/apps/studio';
export const REPLAYS = 2;

/** suite → { dir (where the command runs), matches(file) }. Order = the order the suites replay in. */
export const SUITES = {
  server: {
    dir: 'server',
    matches: (f) => /^server\/src\/(?:tests\/.+|plugins\/[^/]+\/(?:.+\/)?tests\/[^/]+)\.test\.js$/.test(f) && !f.includes('/apps/'),
  },
  client: { dir: 'client', matches: (f) => /^client\/src\/.+\.test\.jsx?$/.test(f) },
  guest: { dir: GUEST, matches: (f) => f.startsWith(`${GUEST}/`) && /\.test\.jsx?$/.test(f) },
  studio: { dir: STUDIO, matches: (f) => f.startsWith(`${STUDIO}/`) && /\.test\.jsx?$/.test(f) },
  e2e: { dir: '.', matches: (f) => /^e2e\/specs\/.+\.spec\.js$/.test(f) },
};

/** The added paths sorted by suite; a suite with no file is present with an empty list. */
export function classifyAdded(files) {
  const out = Object.fromEntries(Object.keys(SUITES).map((s) => [s, []]));
  for (const file of files) {
    const suite = Object.keys(SUITES).find((s) => SUITES[s].matches(file));
    if (suite) out[suite].push(file);
  }
  return out;
}

/** The files the PR adds (never modified, renamed or deleted ones), repo-relative, from the merge base with `base`. */
export function addedFiles(base, { cwd = ROOT, run = spawnSync } = {}) {
  const r = run('git', ['diff', '--name-only', '--diff-filter=A', `${base}...HEAD`], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git diff ${base}...HEAD failed: ${(r.stderr || '').trim()}`);
  return [...r.stdout.split('\n').filter(Boolean), ...arrivedFiles(base, { root: cwd })];
}

/** The package's own `npm test` for the server, its file globs replaced by the added files: same flags, preloads, reporters. */
export function serverCommand(testScript, files) {
  if (!/^node --test /.test(testScript)) throw new Error('The server `test` script is not `node --test …`.');
  return `${testScript.replace(/ "[^"]*\*[^"]*"/g, '')} ${files.map((f) => JSON.stringify(f)).join(' ')}`;
}

/**
 * The command of one pass: `{ cmd, cwd, env }`, files given repo-relative.
 * `pass` is 1-based; the seed differs on each pass.
 */
export function passCommand(suite, files, { seed, testScript = '' } = {}) {
  const dir = SUITES[suite].dir;
  const local = files.map((f) => (dir === '.' ? f : path.posix.relative(dir, f)));
  const quoted = local.map((f) => JSON.stringify(f)).join(' ');
  if (suite === 'server') return { cmd: serverCommand(testScript, local), cwd: dir, env: {} };
  if (suite === 'e2e') {
    return { cmd: `node e2e/wipe-db.js && npx playwright test --no-deps ${quoted} --repeat-each=${REPLAYS}`, cwd: dir, env: {}, single: true };
  }
  return { cmd: `npx vitest run --maxWorkers=1 --sequence.shuffle.tests --sequence.seed=${seed} ${quoted}`, cwd: dir, env: {} };
}

/** The seeds of the passes: derived from one base so a red can be replayed with `--seed`. */
export const seedsFor = (base) => Array.from({ length: REPLAYS }, (_, i) => base + i);

function main() {
  const argv = process.argv.slice(2);
  const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? null : argv[i + 1]; };
  const base = at('--base') || 'origin/master';
  const asked = argv.flatMap((a, i) => (a === '--suite' ? [argv[i + 1]] : []));
  const suites = asked.length ? asked : Object.keys(SUITES).filter((s) => s !== 'e2e');
  const unknown = suites.filter((s) => !SUITES[s]);
  if (unknown.length) { console.error(`Unknown suite: ${unknown.join(', ')}`); return 2; }

  const added = classifyAdded(addedFiles(base));
  if (argv.includes('--list')) {
    console.log(JSON.stringify(added));
    if (argv.includes('--github-output') && process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `${Object.entries(added).map(([s, f]) => `${s}=${f.length > 0}`).join('\n')}\n`);
    }
    return 0;
  }

  const seedBase = Number(at('--seed')) || Number(process.env.GITHUB_RUN_ID) || Math.floor(Date.now() / 1000);
  let failed = 0;
  let ran = 0;
  for (const suite of suites) {
    const files = added[suite];
    if (files.length === 0) { console.log(`burn-in ${suite}: no test file added, skipped.`); continue; }
    const testScript = suite === 'server' ? JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'package.json'), 'utf8')).scripts.test : '';
    const passes = SUITES[suite].dir === '.' ? [seedBase] : seedsFor(seedBase);
    for (const [i, seed] of passes.entries()) {
      const { cmd, cwd, env, single } = passCommand(suite, files, { seed, testScript });
      const seeded = suite !== 'server' && !single;
      console.log(`\nburn-in ${suite}: ${single ? `${REPLAYS} replays` : `replay ${i + 1}/${REPLAYS}${seeded ? `, seed ${seed}` : ''}`}, ${files.length} added file(s)`);
      if (argv.includes('--dry-run')) { console.log(`  (${cwd}) ${cmd}`); continue; }
      ran += 1;
      const r = spawnSync(cmd, { shell: true, cwd: path.join(ROOT, cwd), env: { ...process.env, ...env }, stdio: 'inherit' });
      if (r.status !== 0) {
        failed += 1;
        console.error(`\n✗ burn-in ${suite} red${single ? '' : ` on replay ${i + 1}/${REPLAYS}`} ${seeded ? `(seed ${seed}). ` : ''}Reproduce: node scripts/test-runner/burn-in.mjs --base ${base} --suite ${suite}${seeded ? ` --seed ${seed}` : ''}`);
        break;
      }
    }
  }
  if (failed) return 1;
  if (ran) console.log('\n✓ burn-in: every replay of the added tests passed.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
