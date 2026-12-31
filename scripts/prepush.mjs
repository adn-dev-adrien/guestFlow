#!/usr/bin/env node
/**
 * `npm run prepush` — what Claude runs before EVERY push (CLAUDE.md §5.1; specs/tech/test-suite-overhaul.md rule 28).
 * No git hook: a command run on purpose, with a summary, so a forgotten step is red here and not 12 minutes later in CI.
 *
 *   npm run prepush                    # against origin/master
 *   npm run prepush -- --base origin/loop/integration
 *   npm run prepush -- --dry-run       # print the plan, run nothing
 *
 * In order, fast first, and every step runs even after a red one so the summary is complete:
 *   1. the gates CI runs first: check-spec-coverage --changed, check-plugin-versions, check-test-dates --strict, check-schema-probes, check-machine-paths, and the architecture docs check (`npm run docs:check`, specs/tech/architecture-docs-site.md rule 7)
 *   2. the release's lockfile/version consistency (self-update-and-releases rule 58)
 *   3. the meta tests: a fixed deterministic set on every push, plus the server tests that name a touched script / workflow / spec tool,
 *      plus the whole test folder of every plugin the branch touches (server/src/plugins/<id>/tests)
 *   4. the burn-in of the test files the branch ADDS (server, client, guest, studio; rule 18), skipped when none is added
 * No E2E here: the Playwright suites live in `guestflow-e2e` (specs/tech/e2e-repository.md rule 6).
 * The gates read commits: commit first. Exit 0 only when every step ran green.
 *
 * The selection is pure and exported; the CLI only does I/O. `npm run verify` (scripts/verify.mjs, specs/tech/ci-lite-local-proof.md)
 * reuses it and adds the full suites; prepush stays the fast subset and publishes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { changedLockIds, laidFiles } from './lib/pluginLockFiles.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCKFILE_TEST = 'server/src/tests/release-lockfile-root-versions.unit.test.js';

/** Files whose change makes a server meta test relevant: the tooling the repo's guards and workflows are made of. */
const META_AREA = /^(?:scripts\/(?:[^/]+\.(?:mjs|js|sh)|test-runner\/.+)|\.github\/(?:workflows\/.+\.ya?ml|dependabot\.yml)|\.nvmrc)$/;
/**
 * The deterministic meta tests every push runs, whatever the branch touches: the forgotten-step reds of the CI history
 * (a plugin bump without its SDK line, a core test reading a plugin folder, a workflow without its pin) come from branches
 * that touch no tooling, so the tooling-driven selection alone never sees them (test-suite-overhaul rule 28).
 */
export const FIXED_META_TESTS = [
  'server/src/tests/sdk-v2-plugin-ranges.unit.test.js',
  'server/src/tests/plugin-core-hardening-floor.unit.test.js',
  'server/src/tests/plugin-removal-matrix.unit.test.js',
  'server/src/tests/plugin-removal-top-level-optional.unit.test.js',
  'server/src/tests/operator-notifications-online-sales.unit.test.js',
  'server/src/tests/ci-workflow-hardening.unit.test.js',
  'server/src/tests/plugin-client-sdk-floor.unit.test.js',
  'server/src/tests/pricing-import-graph.unit.test.js',
  'server/src/tests/pricing-compose.unit.test.js',
];
/** The files a branch touches that name a meta area. */
export const metaAreaFiles = (changed) => changed.filter((f) => META_AREA.test(f));

/**
 * The server meta tests to run: the fixed set, plus the ones that exercise the touched tooling (they mention a touched
 * file by its base name, or are named after the touched script itself: `scripts/foo.mjs` → `…foo….test.js`).
 * @param {string[]} changed  repo-relative paths the branch touches
 * @param {Record<string,string>} testSources  server test path → its source
 */
export function metaTestsFor(changed, testSources) {
  const areas = metaAreaFiles(changed);
  const names = [...new Set(areas.map((f) => path.posix.basename(f)))];
  const hits = Object.entries(testSources)
    .filter(([file, source]) => names.some((n) => source.includes(n) || file.includes(n.replace(/\.(mjs|js|sh|ya?ml)$/, ''))))
    .map(([file]) => file);
  const fixed = FIXED_META_TESTS.filter((file) => file in testSources);
  return [...new Set([...hits, ...fixed])].sort();
}

const PLUGIN_FILE = /^server\/src\/plugins\/([^/]+)\//;

/**
 * The test files of every plugin the branch touches (its `tests/` folder, the whole of it): a plugin's own pins (manifest range, public contract)
 * break on the slice that bumped it, and no core test names them (loop 2 round 3 suites-ci-d5).
 * @param {string[]} changed  repo-relative paths the branch touches
 * @param {string[]} pluginTests  every `server/src/plugins/<id>/tests/*.test.js`
 */
export function pluginTestsFor(changed, pluginTests) {
  const ids = new Set(changed.map((f) => (PLUGIN_FILE.exec(f) || [])[1]).filter(Boolean));
  return pluginTests.filter((file) => ids.has(PLUGIN_FILE.exec(file)[1])).sort();
}

/** The ordered plan: `{ name, cmd, cwd }` steps from the base and the touched files. */
export function buildPlan({ base, changed, metaTests, pluginTests = [] }) {
  const plan = [
    { name: 'spec coverage (rules added by the branch are cited)', cmd: `node scripts/check-spec-coverage.mjs --changed --base ${base}` },
    { name: 'plugin versions (a changed plugin, the SDK or the connector has its versions.d fragment; no version moved)', cmd: `node scripts/check-plugin-versions.mjs --base ${base}` },
    { name: 'test dates (no hard-coded date added)', cmd: `node scripts/check-test-dates.mjs --base ${base} --known ${[...new Set([base, 'origin/master', 'origin/inte/plugins'])].join(',')} --strict` },
    { name: 'schema probes (no probe and no hand-built core table added)', cmd: `node scripts/check-schema-probes.mjs --base ${base}` },
    { name: 'machine paths (no path of a developer\'s machine in a test)', cmd: 'node scripts/check-machine-paths.mjs' },
  ];
  plan.push({ name: 'architecture docs (every analysed file in one component, no dead spec path, sequences true)', cmd: 'node scripts/architecture/build.mjs --check' });
  if (fs.existsSync(path.join(ROOT, LOCKFILE_TEST))) {
    plan.push({ name: 'release lockfile/version consistency (rule 58)', cmd: `node --test --test-reporter=dot ${LOCKFILE_TEST}` });
  }
  if (metaTests.length) {
    plan.push({ name: `meta tests: the fixed set and those of the touched tooling (${metaTests.length})`, cmd: `node --test --test-reporter=dot --test-concurrency=1 --require ./src/tests/setup/isolateDefaultDb.js ${metaTests.map((f) => path.posix.relative('server', f)).join(' ')}`, cwd: 'server' });
  }
  if (pluginTests.length) {
    plan.push({ name: `tests of the touched plugins (${pluginTests.length} file(s))`, cmd: `node --test --test-reporter=dot --test-concurrency=1 --require ./src/tests/setup/isolateDefaultDb.js ${pluginTests.map((f) => path.posix.relative('server', f)).join(' ')}`, cwd: 'server' });
  }
  plan.push({ name: 'burn-in of the added test files (rule 18)', cmd: `node scripts/test-runner/burn-in.mjs --base ${base}` });
  return plan;
}

export function summarise(results) {
  const lines = results.map((r) => `  ${r.status === 'ok' ? '✓' : '✗'} ${r.name}`);
  const red = results.filter((r) => r.status === 'red');
  return { text: lines.join('\n'), code: red.length ? 1 : 0, red };
}

/**
 * Files the branch touches against its merge base with `base`, deleted ones excluded. A changed lock entry
 * counts as a change of that plugin's files (plugin-repositories rule 12b).
 */
export function changedFiles(base, { root = ROOT } = {}) {
  const r = spawnSync('git', ['diff', '--name-only', '--diff-filter=d', `${base}...HEAD`], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git diff ${base}...HEAD failed: ${(r.stderr || '').trim()}`);
  return [...new Set([...r.stdout.split('\n').filter(Boolean), ...laidFiles(root, changedLockIds(base, { root }))])];
}

export function readServerTests() {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.test.js')) out[rel] = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    }
  };
  walk('server/src/tests');
  return out;
}

export function readPluginTests() {
  const root = path.join(ROOT, 'server/src/plugins');
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
    const dir = path.join(root, e.name, 'tests');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).map((f) => `server/src/plugins/${e.name}/tests/${f}`) : [];
  });
}

function main() {
  const argv = process.argv.slice(2);
  const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? null : argv[i + 1]; };
  const base = at('--base') || 'origin/master';
  const changed = changedFiles(base);
  const plan = buildPlan({ base, changed, metaTests: metaTestsFor(changed, readServerTests()), pluginTests: pluginTestsFor(changed, readPluginTests()) });
  console.log(`prepush against ${base}: ${changed.length} file(s) touched, ${plan.length} step(s).\n`);
  const results = [];
  for (const step of plan) {
    console.log(`── ${step.name}\n   $ ${step.cmd}`);
    if (argv.includes('--dry-run')) { results.push({ name: step.name, status: 'ok' }); continue; }
    const r = spawnSync(step.cmd, { shell: true, cwd: path.join(ROOT, step.cwd || '.'), stdio: 'inherit' });
    results.push({ name: step.name, status: r.status === 0 ? 'ok' : 'red' });
  }
  const { text, code, red } = summarise(results);
  console.log(`\nprepush summary\n${text}`);
  console.log(code ? `\n✗ ${red.length} step(s) red — fix before pushing.` : '\n✓ ready to push.');
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
