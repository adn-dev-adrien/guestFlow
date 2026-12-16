#!/usr/bin/env node
/**
 * Per-test-file coverage of production code — specs/tech/test-redundancy-audit.md rule 2.
 *
 * For every test file F of a package: the lines and the branches of the package's production code that F's own process(es)
 * ran, in Istanbul terms (statement lines, branch arms), so two files are comparable arm for arm.
 *
 * - node:test suites (server, control-plane server): the normal runner runs the whole suite once, each file in its own
 *   process. `v8-collector.cjs` is preloaded through NODE_OPTIONS into every process, including the ones a test spawns:
 *   a process tags itself with the test file that owns it (argv[1], or the owner inherited through the environment) and
 *   dumps its precise V8 coverage of production scripts. Attribution is by process, not by guesswork. The V8 ranges
 *   are converted to Istanbul with `ast-v8-to-istanbul` (the converter Vitest uses), so branch arms come from the AST.
 * - Vitest suites (client, guest app, Studio, control-plane client): one `vitest run <file>` process per file, with the
 *   V8 provider, a few at a time. The Vitest provider reports original (source-mapped) lines and the same Istanbul arms.
 *
 * Results are cached under `.test-audit-work/<package>/reduced/` (gitignored): a rerun of one suite never redoes the others,
 * and an interrupted run resumes where it stopped.
 *
 *   node scripts/test-audit/coverage.mjs --package server [--sample 20] [--jobs 4] [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ROOT, WORK, loadConverter, ensureVitestProvider } from './tools.mjs';

const require = createRequire(import.meta.url);
const { isProduction } = require('./production-filter.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GUEST = 'server/src/plugins/guest-app/apps/guest';
const STUDIO = 'server/src/plugins/guest-app/apps/studio';

/** The measured packages, grouped by the suite the report names. */
export const PACKAGES = {
  server: { suite: 'server', dir: 'server', kind: 'node' },
  client: { suite: 'client', dir: 'client', kind: 'vitest' },
  guest: { suite: 'guest', dir: GUEST, kind: 'vitest' },
  studio: { suite: 'studio', dir: STUDIO, kind: 'vitest' },
  'control-plane-server': { suite: 'control-plane', dir: 'control-plane/server', kind: 'node' },
  'control-plane-client': { suite: 'control-plane', dir: 'control-plane/client', kind: 'vitest' },
};

export const packagesOfSuite = (suite) => Object.entries(PACKAGES).filter(([, p]) => p.suite === suite).map(([name]) => name);

const posix = (p) => p.split(path.sep).join('/');
export const testId = (rel) => rel.replace(/[^A-Za-z0-9._-]+/g, '__');
export const reducedDir = (pkg, tag = 'reduced') => path.join(WORK, pkg, tag);

// ── Which test files ─────────────────────────────────────────────────────────

function nodeScriptParts(pkgDir) {
  const script = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).scripts.test;
  const globs = [...script.matchAll(/"([^"]+\.test\.[cm]?js)"/g)].map((m) => m[1]);
  const flags = script
    .replace(/^node --test\s+/, '')
    .replace(/"[^"]+"/g, '')
    .replace(/--test-reporter[-a-z]*=\S+/g, '')
    .trim().split(/\s+/).filter(Boolean);
  return { globs, flags };
}

/** Every test file of the package, as the package's own `npm test` finds them, relative to the repository root. */
export function discoverTestFiles(pkg) {
  const { dir, kind } = PACKAGES[pkg];
  const pkgDir = path.join(ROOT, dir);
  let rel;
  if (kind === 'node') {
    const { globs } = nodeScriptParts(pkgDir);
    rel = globs.flatMap((g) => fs.globSync(g, { cwd: pkgDir })).map((f) => posix(path.join(dir, f)));
  } else {
    const r = spawnSync(process.execPath, [path.join(pkgDir, 'node_modules', 'vitest', 'vitest.mjs'), 'list', '--filesOnly', '--json'], { cwd: pkgDir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`vitest list failed in ${dir}: ${r.stderr.slice(-300)}`);
    const start = r.stdout.indexOf('[');
    rel = JSON.parse(r.stdout.slice(start)).map((x) => posix(path.relative(ROOT, x.file)));
  }
  return [...new Set(rel)].sort();
}

/** A deterministic spread of `n` files across the sorted list (every k-th), for samples and calibration. */
export function pickSample(files, n) {
  if (!n || n >= files.length) return files;
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(files[Math.floor(((i + 0.5) * files.length) / n)]);
  return [...new Set(out)];
}

// ── Reducing Istanbul data to comparable sets ────────────────────────────────

/** Statement lines and branch arms that ran, from one Istanbul FileCoverageData. */
export function reduceFileCoverage(fc) {
  const lines = new Set();
  for (const [id, hits] of Object.entries(fc.s || {})) {
    if (hits > 0) lines.add(fc.statementMap[id].start.line);
  }
  // An arm is named by where it sits in the source, never by the converter's running index: that index depends on which
  // V8 blocks a given run happened to report, so the same arm gets another number from one process to the next.
  const arms = new Set();
  for (const [id, counts] of Object.entries(fc.b || {})) {
    const map = fc.branchMap[id];
    counts.forEach((hits, j) => {
      if (hits <= 0) return;
      const at = (map.locations[j] || map.loc).start;
      arms.add(`${map.type}@${at.line}:${at.column}#${j}`);
    });
  }
  return { l: [...lines].sort((a, b) => a - b), b: [...arms].sort() };
}

const mergeInto = (target, rel, red) => {
  const cur = target[rel] || { l: new Set(), b: new Set() };
  red.l.forEach((x) => cur.l.add(x));
  red.b.forEach((x) => cur.b.add(x));
  target[rel] = cur;
};
const freeze = (cov) => Object.fromEntries(Object.entries(cov).map(([k, v]) => [k, { l: [...v.l].sort((a, b) => a - b), b: [...v.b].sort() }]));

// ── node:test packages ───────────────────────────────────────────────────────

function runNodeSuite(pkg, files, rawDir, repFile) {
  const { dir } = PACKAGES[pkg];
  const pkgDir = path.join(ROOT, dir);
  const { flags } = nodeScriptParts(pkgDir);
  fs.rmSync(rawDir, { recursive: true, force: true });
  fs.mkdirSync(rawDir, { recursive: true });
  fs.rmSync(repFile, { force: true });
  const args = ['--test', ...flags, `--test-reporter=${path.join(HERE, 'node-reporter.mjs')}`, `--test-reporter-destination=${repFile}`, ...files.map((f) => posix(path.relative(dir, f)))];
  const env = {
    ...process.env,
    GUESTFLOW_TEST_AUDIT_DIR: rawDir,
    GUESTFLOW_TEST_AUDIT_ROOT: pkgDir,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${path.join(HERE, 'v8-collector.cjs')}`.trim(),
  };
  const r = spawnSync(process.execPath, args, { cwd: pkgDir, env, stdio: ['ignore', 'ignore', 'ignore'] });
  return r.status;
}

/**
 * Rule 2: a file's cost is the wall time of the process the runner started for it (module load, hooks and its tests; the
 * children it spawns run meanwhile, so their dumps are not added). Without that dump, the reporter's duration of its tests.
 */
export function fileCost(dumps, stats) {
  const runner = dumps.filter((d) => d.runner && !d.partial);
  if (runner.length) return Math.round(runner.reduce((a, d) => a + d.ms, 0));
  return Math.round(stats?.ms ?? 0);
}

/**
 * Rule 2: the dumps of a node:test run, by owner test file (repository-relative). A process that wrote its `.started`
 * marker and no dump lost its coverage (killed by a signal, a fatal crash, whichever API launched it): its owner gets a
 * `{ partial: true }` entry, which makes that test file unmeasured.
 */
export function groupDumps(rawDir) {
  const byOwner = new Map();
  const add = (owner, dump) => {
    const key = posix(path.relative(ROOT, owner));
    if (!byOwner.has(key)) byOwner.set(key, []);
    byOwner.get(key).push(dump);
  };
  const names = new Set(fs.readdirSync(rawDir));
  for (const f of names) {
    if (f.endsWith('.json')) {
      const dump = JSON.parse(fs.readFileSync(path.join(rawDir, f), 'utf8'));
      add(dump.owner, dump);
    }
    // A process that started and left no dump lost its coverage (rule 2): its owner is partial.
    else if (f.endsWith('.started') && !names.has(`${f.slice(0, -'.started'.length)}.json`)) {
      add(JSON.parse(fs.readFileSync(path.join(rawDir, f), 'utf8')).owner, { partial: true, ms: 0, scripts: [] });
    }
  }
  return byOwner;
}

async function reduceNodeDumps(pkg, files, rawDir, repFile, outDir) {
  const { dir } = PACKAGES[pkg];
  const pkgDir = path.join(ROOT, dir);
  const { convert, parseAst } = await loadConverter();
  // The converter annotates the AST it is given: a parsed tree reused for a second dump gave other branch arms than a fresh
  // one, so the code is cached and the tree is parsed again for every conversion.
  const sources = new Map();
  const load = (url) => {
    if (!sources.has(url)) {
      const abs = fileURLToPath(url);
      const code = fs.readFileSync(abs, 'utf8');
      let parsable = true;
      try { parseAst(code); } catch { parsable = false; }
      sources.set(url, { code, parsable, rel: posix(path.relative(ROOT, abs)) });
    }
    return sources.get(url);
  };
  const byOwner = groupDumps(rawDir);
  const stats = new Map();
  if (fs.existsSync(repFile)) {
    for (const line of fs.readFileSync(repFile, 'utf8').split('\n').filter(Boolean)) {
      const s = JSON.parse(line);
      stats.set(posix(path.relative(ROOT, s.file)), s);
    }
  }
  fs.mkdirSync(outDir, { recursive: true });
  const unparsed = new Set();
  for (const file of files) {
    const dumps = byOwner.get(file) || [];
    const cov = {};
    for (const d of dumps) {
      if (d.partial) continue;
      for (const script of d.scripts) {
        const src = load(script.url);
        if (!src.parsable) { unparsed.add(src.rel); continue; }
        const map = await convert({ code: src.code, ast: parseAst(src.code), coverage: { url: script.url, functions: script.functions }, wrapperLength: 0 });
        const fc = Object.values(map)[0];
        if (fc) mergeInto(cov, src.rel, reduceFileCoverage(fc.data || fc));
      }
    }
    const st = stats.get(file);
    const rec = {
      file, package: pkg, processes: dumps.length, measured: dumps.length > 0 && !dumps.some((d) => d.partial), partial: dumps.some((d) => d.partial),
      tests: st?.tests ?? 0, passed: st?.passed ?? 0, failed: st?.failed ?? 0, skipped: st?.skipped ?? 0,
      ms: fileCost(dumps, st), cov: freeze(cov),
    };
    fs.writeFileSync(path.join(outDir, `${testId(file)}.json`), JSON.stringify(rec));
  }
  return { unparsed: [...unparsed] };
}

// ── Vitest packages ──────────────────────────────────────────────────────────

const VITEST_EXCLUDES = ['**/node_modules/**', '**/__tests__/**', '**/*.test.*', '**/*.spec.*', '**/setup*', '**/test-utils/**', '**/fixtures/**', '**/__mocks__/**'];

function runVitestFile(pkg, file, tmpDir) {
  const { dir } = PACKAGES[pkg];
  const pkgDir = path.join(ROOT, dir);
  const covDir = path.join(tmpDir, 'cov');
  const outFile = path.join(tmpDir, 'result.json');
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const args = [
    path.join(pkgDir, 'node_modules', 'vitest', 'vitest.mjs'), 'run', posix(path.relative(dir, file)),
    '--coverage.enabled', '--coverage.provider=v8', '--coverage.reporter=json', `--coverage.reportsDirectory=${covDir}`,
    ...VITEST_EXCLUDES.map((e) => `--coverage.exclude=${e}`),
    '--reporter=json', `--outputFile=${outFile}`,
  ];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: pkgDir, stdio: 'ignore', env: { ...process.env, ...ensureVitestProvider(pkgDir) } });
    child.on('close', (code) => resolve({ code, covDir, outFile }));
  });
}

/**
 * Rule 5: the outcome of one Vitest file from its JSON report. A file the report marks failed while none of its tests failed
 * (a throwing `afterAll`, an error outside any test) counts one failure: its coverage is partial.
 */
export function vitestOutcome(res) {
  let tests = 0; let passed = 0; let failed = 0; let skipped = 0; let ms = 0;
  for (const tr of res?.testResults || []) {
    ms += Math.max(0, (tr.endTime || 0) - (tr.startTime || 0));
    for (const a of tr.assertionResults || []) {
      tests += 1;
      if (a.status === 'passed') passed += 1; else if (a.status === 'failed') failed += 1; else skipped += 1;
    }
    if (tr.status === 'failed' && !(tr.assertionResults || []).some((a) => a.status === 'failed')) failed += 1;
  }
  return { tests, passed, failed, skipped, ms };
}

function reduceVitestFile(pkg, file, run, outDir) {
  const { dir } = PACKAGES[pkg];
  const pkgDir = path.join(ROOT, dir);
  const cov = {};
  const covFile = path.join(run.covDir, 'coverage-final.json');
  if (fs.existsSync(covFile)) {
    const all = JSON.parse(fs.readFileSync(covFile, 'utf8'));
    for (const [abs, fc] of Object.entries(all)) {
      if (!isProduction(abs, pkgDir)) continue;
      mergeInto(cov, posix(path.relative(ROOT, abs)), reduceFileCoverage(fc));
    }
  }
  const { tests, passed, failed, skipped, ms } = vitestOutcome(fs.existsSync(run.outFile) ? JSON.parse(fs.readFileSync(run.outFile, 'utf8')) : null);
  const rec = {
    file, package: pkg, processes: 1, measured: fs.existsSync(covFile),
    tests, passed, failed, skipped, ms: Math.round(ms), cov: freeze(cov),
  };
  fs.writeFileSync(path.join(outDir, `${testId(file)}.json`), JSON.stringify(rec));
  return rec;
}

async function pool(items, jobs, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(jobs, items.length) }, async () => {
    while (next < items.length) { const i = next; next += 1; await fn(items[i], i); }
  });
  await Promise.all(workers);
}

// ── One package ──────────────────────────────────────────────────────────────

export const treeKey = () => execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: ROOT, encoding: 'utf8' }).trim();

/**
 * Measures `files` (default: every test file) and caches one reduced record per file under `tag`.
 * A cached record of the same tree is kept unless `force`.
 *
 * @returns {Promise<{files: string[], dir: string, skippedCached: number, unparsed: string[], exitCode: number|null}>}
 */
export async function measurePackage(pkg, { files, tag = 'reduced', jobs = 4, force = false, log = () => {} } = {}) {
  const def = PACKAGES[pkg];
  const list = files || discoverTestFiles(pkg);
  const out = reducedDir(pkg, tag);
  fs.mkdirSync(out, { recursive: true });
  const stateFile = path.join(WORK, pkg, `${tag}.state.json`);
  const key = treeKey();
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
  if (force || state.key !== key) fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const have = (f) => fs.existsSync(path.join(out, `${testId(f)}.json`));
  const todo = list.filter((f) => !have(f));
  const result = { files: list, dir: out, skippedCached: list.length - todo.length, unparsed: [], exitCode: null };
  if (todo.length) {
    log(`${pkg}: measuring ${todo.length} of ${list.length} files (${list.length - todo.length} cached)`);
    if (def.kind === 'node') {
      const raw = path.join(WORK, pkg, `${tag}.raw`);
      const rep = path.join(WORK, pkg, `${tag}.report.jsonl`);
      result.exitCode = runNodeSuite(pkg, todo, raw, rep);
      const r = await reduceNodeDumps(pkg, todo, raw, rep, out);
      result.unparsed = r.unparsed;
      fs.rmSync(raw, { recursive: true, force: true });
    } else {
      ensureVitestProvider(path.join(ROOT, def.dir));
      let done = 0;
      await pool(todo, jobs, async (file) => {
        const tmp = path.join(WORK, pkg, `${tag}.tmp`, testId(file));
        const run = await runVitestFile(pkg, file, tmp);
        reduceVitestFile(pkg, file, run, out);
        fs.rmSync(tmp, { recursive: true, force: true });
        done += 1;
        if (done % 25 === 0) log(`${pkg}: ${done}/${todo.length}`);
      });
    }
  }
  fs.writeFileSync(stateFile, JSON.stringify({ key, files: list.length, of: discoverTestFiles(pkg).length, at: new Date().toISOString() }));
  return result;
}

/**
 * Rule 10: what the cache of `pkg` holds — `{ key, files, of }` — and whether it is a sample (fewer files measured than the
 * package has) or stale (measured on another tree). The report says « sample » from this, not from the command line.
 */
export function cacheState(pkg, tag = 'reduced') {
  const stateFile = path.join(WORK, pkg, `${tag}.state.json`);
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
  if (!state) return null;
  return { ...state, sampled: !(state.of > 0) || state.files < state.of, stale: state.key !== treeKey() };
}

export function readReduced(pkg, tag = 'reduced') {
  const dir = reducedDir(pkg, tag);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}

// ── Calibration (rule 2: alone == attributed by the batch run) ───────────────

const ALONE_REPEATS = 5;

/** The covered elements of a record as a flat Set of "script:L<line>" and "script:B<arm>" strings. */
export const elementsOf = (rec) => {
  const set = new Set();
  for (const [rel, c] of Object.entries(rec.cov)) {
    c.l.forEach((l) => set.add(`${rel}:L${l}`));
    c.b.forEach((b) => set.add(`${rel}:B${b}`));
  }
  return set;
};

/**
 * Compares, for each file of `sample`, the record the batch measure (`measurePackage` over the sample, already cached) attributed to it with the one a run of that file
 * alone produces. Equal means identical sets of lines and branch arms.
 */
export async function calibrate(pkg, sample) {
  // The batch side is the measure the report is built from (`reduced`): the very attribution being proved.
  const batchRecs = new Map(readReduced(pkg).filter((r) => sample.includes(r.file)).map((r) => [r.file, r]));
  const alone = [];
  fs.rmSync(reducedDir(pkg, 'calib-alone'), { recursive: true, force: true });
  for (const file of sample) {
    // One file per runner invocation, nothing else of the audit running: the reference measure.
    await measurePackage(pkg, { files: [file], tag: 'calib-alone', jobs: 1, force: false, log: () => {} });
  }
  const aloneRecs = new Map(readReduced(pkg, 'calib-alone').map((r) => [r.file, r]));
  const rows = [];
  for (const file of sample) {
    const a = batchRecs.get(file); const b = aloneRecs.get(file);
    if (!a || !b) { rows.push({ file, equal: false, note: 'missing record' }); continue; }
    const ea = elementsOf(a); const eb = elementsOf(b);
    const onlyBatch = [...ea].filter((x) => !eb.has(x));
    const onlyAlone = [...eb].filter((x) => !ea.has(x));
    let aloneVariance = null;
    if (onlyBatch.length || onlyAlone.length) {
      // A difference is either the method or the code under test: rerun the file alone a few more times. Elements that
      // come and go between runs alone are a timing-dependent path of the production code, not an attribution error.
      const runs = [eb];
      for (let i = 0; i < ALONE_REPEATS; i += 1) {
        await measurePackage(pkg, { files: [file], tag: `calib-repeat-${i}`, jobs: 1, force: true });
        runs.push(elementsOf(readReduced(pkg, `calib-repeat-${i}`)[0]));
      }
      const union = new Set(runs.flatMap((r) => [...r]));
      const flicker = [...union].filter((x) => runs.some((r) => !r.has(x)));
      const explained = [...onlyBatch, ...onlyAlone].every((x) => flicker.includes(x));
      aloneVariance = { runs: runs.length, flickering: flicker.length, explained };
    }
    rows.push({
      file, equal: onlyBatch.length === 0 && onlyAlone.length === 0, elements: ea.size, aloneElements: eb.size,
      onlyBatch: onlyBatch.length, onlyAlone: onlyAlone.length, sample: [...onlyBatch.slice(0, 3), ...onlyAlone.slice(0, 3)],
      aloneVariance, tests: a.tests, batchMs: a.ms, aloneMs: b.ms, unmeasured: !a.measured,
    });
  }
  return { package: pkg, suite: PACKAGES[pkg].suite, kind: PACKAGES[pkg].kind, n: sample.length, equal: rows.filter((r) => r.equal).length, rows, unparsed: [], os: `${os.platform()} ${os.cpus().length} cpus` };
}

// ── CLI ──────────────────────────────────────────────────────────────────────

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i === -1 ? d : process.argv[i + 1]; };
  const pkg = arg('package');
  if (!PACKAGES[pkg]) { console.error(`Usage: coverage.mjs --package ${Object.keys(PACKAGES).join('|')} [--sample N] [--jobs N] [--force]`); process.exit(2); }
  const all = discoverTestFiles(pkg);
  const files = pickSample(all, Number(arg('sample', 0)));
  const r = await measurePackage(pkg, { files, jobs: Number(arg('jobs', 4)), force: process.argv.includes('--force'), log: (m) => console.log(m) });
  console.log(`${pkg}: ${r.files.length} files measured in ${r.dir}${r.unparsed.length ? `, ${r.unparsed.length} unparsed scripts` : ''}`);
}
