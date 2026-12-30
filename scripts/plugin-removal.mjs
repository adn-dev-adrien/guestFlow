#!/usr/bin/env node
/**
 * The plugin removal matrix (specs/plugins/plugin-removal-resilience.md rules 7, 13, 14, 15, 33-37). It runs on the developer's
 * Mac, on copies of the tree, never on GitHub.
 *
 *   list                              the plugin ids of the tree, as JSON
 *   remove <id> [--root dir]          delete a plugin — and the plugins that require it — from the tree:
 *                                     both folders and its line in both module lists; prints the ids
 *   routes <id>                       the API paths the plugin registers and the tables of its erasure, as JSON
 *   cell <id> [--full-suite] [--sandbox dir] [--work dir] [--only a,b] [--port n] [--snapshot-port n]
 *                                     one cell of the matrix: seed every plugin's data, remove the plugin, run the part of
 *                                     the server suite that can tell it is gone (rule 33; `--full-suite` runs all of it),
 *                                     build the client and the packages, run the removal E2E
 *   bare [--sandbox dir] [--work dir] every plugin removed, the whole server suite once (rule 34)
 *   sweep [--shard i/n] [--port n] [--sandbox dir] [--work dir]
 *                                     the toggle sweep: deactivate, reactivate, uninstall, purge and reinstall every plugin
 *                                     of the shard on one server
 *   isolated [--base ref] [--files a,b] [--zone tz]
 *                                     rule 38: the server tests the branch touches, each with only the plugins it declares, on one
 *                                     copy of the tree; `--files` names the tests (server-relative or repo-relative paths) instead
 *   all [--jobs N] [--full-suite] [--redo "job,job" --fix-from ref]
 *                                     the bare pass, every cell and the two sweep shards, N at a time (default 3), each on its
 *                                     own ports; one line per job, the logs folder named at the end; refuses to start when
 *                                     Node is not the .nvmrc one (rule 36); `--full-suite` runs only the cells, each
 *                                     on the whole suite (rule 35's comparison). `npm run removal:all`. `--redo` reruns only the named
 *                                     red jobs (as printed: `cell linen`, `sweep 2/2`, `bare`), and only when the diff of `--fix-from <ref>`
 *                                     to HEAD holds test files alone (rule 37, release-9); any other fix reruns everything
 *
 * Every step is run even after a failure, so a job reports all it can. Ports: --port (default 4400), the Vite-less production
 * server of the removal E2E listens there; the seed-time snapshot server listens on --snapshot-port (default: port + 2).
 * Exit code 1 when a step or a job failed.
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nodeMatches } from './verify.mjs';
import { lockProblems } from './fetch-plugins.mjs';
import { changedFiles } from './prepush.mjs';
import { fixtureClosure, selectTests, serverTestFiles, testCommand } from './plugin-removal-selection.mjs';
import { declaredPlugins, nextGroups, otherDayZone, touchedServerTests } from './plugin-isolated-pass.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));

// The seed inserts vouchers, so gift-vouchers' rule 32 wants their pepper (plugin-removal-resilience rule 22). A fixed one
// in the cells' environment: writing server/.env.local from the seed would touch the file the checkout shares.
const REMOVAL_PEPPER = 'removal-matrix-pepper-not-a-secret-0123456789abcdef';

const serverPlugins = (root) => path.join(root, 'server', 'src', 'plugins');
const clientPlugins = (root) => path.join(root, 'client', 'src', 'plugins');

/** → the sorted ids of the folders of `server/src/plugins` that hold a manifest. */
export function listPlugins(root) {
  return fs.readdirSync(serverPlugins(root), { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(serverPlugins(root), d.name, 'manifest.json')))
    .map((d) => d.name)
    .sort();
}

/** → the ids of the client folders (a folder with an index module), without the SDK. */
export function listClientPlugins(root) {
  return fs.readdirSync(clientPlugins(root), { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== 'sdk' && ['index.js', 'index.jsx'].some((f) => fs.existsSync(path.join(clientPlugins(root), d.name, f))))
    .map((d) => d.name)
    .sort();
}

/** Rule 14 — `id`, then every plugin whose manifest requires one already in the set, until stable. */
export function removalSet(root, id) {
  const ids = listPlugins(root);
  if (!ids.includes(id)) throw new Error(`unknown plugin "${id}"`);
  const requires = Object.fromEntries(ids.map((p) => [
    p, (JSON.parse(fs.readFileSync(path.join(serverPlugins(root), p, 'manifest.json'), 'utf8')).requires || []).map((r) => r.id),
  ]));
  const set = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    ids.filter((p) => !set.has(p) && requires[p].some((r) => set.has(r))).forEach((p) => { set.add(p); grew = true; });
  }
  return [...set].sort();
}

const lockFile = (root) => path.join(root, 'scripts', 'plugins.lock.json');

/** A removed plugin leaves the lock too, or every tool that reads it would report the plugin as not laid. */
function dropFromLock(root, ids) {
  if (!fs.existsSync(lockFile(root))) return;
  const lock = JSON.parse(fs.readFileSync(lockFile(root), 'utf8'));
  ids.forEach((id) => { delete lock.plugins[id]; });
  fs.writeFileSync(lockFile(root), `${JSON.stringify(lock, null, 2)}\n`);
}

const camel = (id) => id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function dropLine(file, pattern) {
  const text = fs.readFileSync(file, 'utf8');
  const kept = text.split('\n').filter((line) => !pattern.test(line));
  if (kept.length === text.split('\n').length) throw new Error(`${path.relative(process.cwd(), file)} does not name the plugin`);
  fs.writeFileSync(file, kept.join('\n'));
}

function dropFromClientArray(file, name) {
  const text = fs.readFileSync(file, 'utf8');
  const next = text
    .replace(new RegExp(`\\s*\\b${name}\\b,`), (m) => (m.includes('\n') ? m.replace(/[^\n]*$/, '') : ''))
    .replace(new RegExp(`(?:,\\s*)?\\b${name}\\b(?=\\s*\\])`), '');
  if (next === text) throw new Error(`${path.relative(process.cwd(), file)} does not list ${name}`);
  fs.writeFileSync(file, next);
}

/** Rules 7, 14 — removes the plugin, its `versions.d/` fragments and its dependents from the tree; returns their ids. */
export function removePlugin(root, id) {
  const removed = removalSet(root, id);
  removed.forEach((p) => {
    fs.rmSync(path.join(serverPlugins(root), p), { recursive: true, force: true });
    fs.rmSync(path.join(clientPlugins(root), p), { recursive: true, force: true });
    // A fragment naming a plugin no longer in the tree is refused by check-plugin-versions.
    const fragments = path.join(root, 'versions.d');
    if (fs.existsSync(fragments)) fs.readdirSync(fragments).filter((f) => f.startsWith(`${p}--`)).forEach((f) => fs.rmSync(path.join(fragments, f)));
    dropLine(path.join(serverPlugins(root), 'index.js'), new RegExp(`require\\('\\./${p}'\\)`));
    const clientIndex = path.join(clientPlugins(root), 'index.js');
    dropLine(clientIndex, new RegExp(`^import ${camel(p)} from '\\./${p}';`));
    dropFromClientArray(clientIndex, camel(p));
  });
  dropFromLock(root, removed);
  return removed;
}

/** Rules 34, 38 — the tree holds only the plugins of `keep`: the other folders and their lines in both module lists go; returns the ids removed. */
export function keepOnlyPlugins(root, keep) {
  const removed = listPlugins(root).filter((p) => !keep.includes(p));
  removed.forEach((p) => {
    fs.rmSync(path.join(serverPlugins(root), p), { recursive: true, force: true });
    fs.rmSync(path.join(clientPlugins(root), p), { recursive: true, force: true });
  });
  const kept = (line, pattern) => { const m = pattern.exec(line); return !m || keep.includes(m[1]); };
  const serverIndex = path.join(serverPlugins(root), 'index.js');
  fs.writeFileSync(serverIndex, fs.readFileSync(serverIndex, 'utf8').split('\n').filter((line) => kept(line, /^\s*require\('\.\/([a-z-]+)'\),?$/)).join('\n'));
  const clientIndex = path.join(clientPlugins(root), 'index.js');
  const names = keep.map(camel);
  const text = fs.readFileSync(clientIndex, 'utf8').split('\n')
    .filter((line) => kept(line, /^import \w+ from '\.\/([a-z-]+)';/))
    .map((line) => line.replace(/^(const PLUGIN_MODULES = )\[(.*)\];$/, (_, head, list) => `${head}[${list.split(',').map((n) => n.trim()).filter((n) => names.includes(n)).join(', ')}];`));
  fs.writeFileSync(clientIndex, text.join('\n'));
  dropFromLock(root, removed);
  return removed;
}

/** Rule 34 — every plugin out of the tree: all folders, both module lists empty; returns the ids. */
export const removeAllPlugins = (root) => keepOnlyPlugins(root, []);

/** Rule 38 — puts back the plugin folders and both module lists of `source` that `keepOnlyPlugins` took out of `root`. */
export function restorePlugins(source, root) {
  const copy = (from, to) => fs.cpSync(from, to, { recursive: true, filter: (f) => !isCopySkipped(path.basename(f)) });
  listPlugins(source).filter((p) => !fs.existsSync(path.join(serverPlugins(root), p))).forEach((p) => {
    copy(path.join(serverPlugins(source), p), path.join(serverPlugins(root), p));
    if (fs.existsSync(path.join(clientPlugins(source), p))) copy(path.join(clientPlugins(source), p), path.join(clientPlugins(root), p));
  });
  [serverPlugins, clientPlugins].forEach((dir) => fs.copyFileSync(path.join(dir(source), 'index.js'), path.join(dir(root), 'index.js')));
  if (fs.existsSync(lockFile(source))) fs.copyFileSync(lockFile(source), lockFile(root));
}

export function routesOf(root, id) {
  const code = `
    const Database = require('better-sqlite3');
    require('./src/db/bootstrap').bootstrap(require('./src/database'));
    const registry = require('./src/plugins/sdk/registry');
    const mod = require('./src/plugins').find((m) => m.id === ${JSON.stringify(id)});
    require('./src/plugins/loader').registerAll({ db: new Database(':memory:'), modules: [mod], settingsModel: () => ({}), isInstalled: () => false });
    const r = registry.get(${JSON.stringify(id)});
    console.log(JSON.stringify({
      mounts: r.mounts.map((m) => m.path),
      routes: r.routes.map((x) => x.path),
      webhooks: r.webhooks.map((w) => w.path),
      tables: (r.data && r.data.tables) || [],
    }));`;
  const out = execFileSync(process.execPath, ['-e', code], { cwd: path.join(root, 'server'), encoding: 'utf8', env: { ...process.env, DB_PATH: ':memory:' } });
  return JSON.parse(out.trim().split('\n').pop());
}

// ---------------------------------------------------------------------------------------- the cell

/** Folders a sandbox never needs (builds, reports, the code graph, the audit's work folder): one list, any depth. */
export const COPY_SKIP = new Set(['node_modules', '.git', 'dist', 'plugins-dist', '.auth', 'test-results', 'graphify-out', '.test-audit-work']);
export const isCopySkipped = (name) => COPY_SKIP.has(name) || name.startsWith('playwright-report');

export function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  fs.cpSync(from, to, {
    recursive: true,
    filter: (src) => !isCopySkipped(path.basename(src)) || src === from,
  });
  ['', 'server', 'client'].forEach((dir) => {
    const target = path.join(to, dir, 'node_modules');
    if (!fs.existsSync(target)) fs.symlinkSync(path.join(from, dir, 'node_modules'), target);
  });
  const gitFile = path.join(from, '.git');
  if (!fs.existsSync(gitFile)) return;
  // A worktree's `.git` is a file already pointing at the repository; a clone's is a directory: point the sandbox at it, so git-reading
  // tests (`check-plugin-versions --base HEAD`) work in a cell run from a clone too.
  if (fs.statSync(gitFile).isFile()) fs.copyFileSync(gitFile, path.join(to, '.git'));
  else fs.writeFileSync(path.join(to, '.git'), `gitdir: ${gitFile}\n`);
}

function runStep(name, command, cmdArgs, { cwd, env = {}, logDir, preamble = '' }) {
  const started = Date.now();
  const log = path.join(logDir, `${name}.log`);
  const out = fs.openSync(log, 'w');
  if (preamble) fs.writeSync(out, preamble);
  const res = spawnSync(command, cmdArgs, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  const seconds = Math.round((Date.now() - started) / 1000);
  const tail = fs.readFileSync(log, 'utf8').split('\n').filter((l) => /^(# |ℹ )(tests|pass|fail|skipped)|passed|failed|skipped/.test(l)).slice(-5).join(' | ');
  return { name, ok: res.status === 0, seconds, log, summary: tail };
}

/**
 * Rule 36: `all` runs three jobs at once, each suite four files at a time, so a file's wall time stretches; the 60 s per-file
 * cap is a speed rule that `npm run verify` enforces (server-test-isolation rule 15), not what a removal cell judges.
 */
export const REMOVAL_FILE_CAP_MS = 180000;
/** Rule 38: the isolated pass keeps `npm test`'s own 60 s cap, eight files at a time. */
export const ISOLATED_FILE_CAP_MS = 60000;
export const ISOLATED_CONCURRENCY = 8;
const SUITE_ENV = (work, capMs = REMOVAL_FILE_CAP_MS) => ({ TMPDIR: work, DB_PATH: path.join(work, 'suite.db'), GUESTFLOW_SMTP_DETECT: 'off', REMOVAL_WORK: work, GIFT_VOUCHER_PEPPER: REMOVAL_PEPPER, GUESTFLOW_TEST_FILE_CAP_MS: String(capMs) });

/** The server suite of a job, on the selected files or whole (`null`), under the cap above for node's timeout as for the reporter. */
function serverSuite(step, root, work, files, preamble, { name = 'server-suite', capMs = REMOVAL_FILE_CAP_MS, concurrency, env = {} } = {}) {
  const command = testCommand(JSON.parse(fs.readFileSync(path.join(root, 'server', 'package.json'), 'utf8')), files, capMs, concurrency);
  return step(name, 'sh', ['-c', command], { cwd: path.join(root, 'server'), env: { ...SUITE_ENV(work, capMs), ...env }, preamble });
}

/** A fresh copy of the tree to work on, and the folder of the job's logs. */
function jobFolders(label, source, sandbox = null) {
  const tmp = process.env.TMPDIR || os.tmpdir();
  const root = path.resolve(flag('--sandbox', sandbox || path.join(tmp, `gf-removal-sandbox-${label}`)));
  fs.rmSync(root, { recursive: true, force: true });
  copyTree(source, root);
  const work = flag('--work') ? path.resolve(flag('--work')) : fs.mkdtempSync(path.join(tmp, `gf-removal-${label}-`));
  const logDir = path.join(work, 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  return { root, work, logDir };
}

function stepRunner({ label, root, logDir, results }) {
  const only = flag('--only') ? flag('--only').split(',') : null;
  return (name, command, cmdArgs, opts = {}) => {
    if (only && !only.includes(name)) return { ok: true };
    const r = runStep(name, command, cmdArgs, { cwd: root, logDir, ...opts });
    results.push(r);
    console.log(`${r.ok ? 'pass' : 'FAIL'}  ${label}  ${name}  ${r.seconds}s  ${r.summary}`);
    return r;
  };
}

function finish(work, logDir, summary, results) {
  fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify({ ...summary, steps: results }, null, 2));
  console.log(`logs: ${logDir}`);
  return results.some((r) => !r.ok) ? 1 : 0;
}

/** Rule 33 — what the cell's server-suite step runs: the selection, with the criterion that picked each file. */
function selectionFor(root, removed, footprints, logDir) {
  const selected = selectTests(root, removed, footprints);
  const total = serverTestFiles(root).length;
  const text = [`${selected.length} of ${total} server test files selected for the removal of ${removed.join(', ')}`,
    ...selected.map((e) => `${e.file}  ←  ${e.criteria.join('; ')}`), ''].join('\n');
  fs.writeFileSync(path.join(logDir, 'server-suite.selection.log'), text);
  console.log(text.split('\n')[0]);
  return { files: selected.map((e) => e.file), preamble: text };
}

function cell(id) {
  const source = path.resolve(HERE, '..');
  const port = Number(flag('--port', '4400'));
  const snapshotPort = Number(flag('--snapshot-port', String(port + 2)));
  const { root, work, logDir } = jobFolders(id, source);
  const results = [];
  const step = stepRunner({ label: id, root, logDir, results });
  const baseEnv = { TMPDIR: work, DB_PATH: path.join(work, 'removal.db'), GUESTFLOW_SMTP_DETECT: 'off', REMOVAL_WORK: work, GIFT_VOUCHER_PEPPER: REMOVAL_PEPPER };
  step('seed', process.execPath, ['server/scripts/seed-e2e.js'], { env: { ...baseEnv, E2E_ADMIN_EMAIL: 'e2e@guestflow.test', E2E_ADMIN_PASSWORD: 'e2e-secret-1234' } });
  step('seed-data', process.execPath, ['server/scripts/seed-plugin-data.js'], { env: { ...baseEnv, REMOVAL_SEED_OUT: path.join(work, 'seed.json') } });
  step('snapshot', process.execPath, ['e2e/removal/snapshot.js'], { env: { ...baseEnv, SNAPSHOT_PORT: String(snapshotPort) } });
  const removed = removalSet(root, id);
  const footprints = Object.fromEntries(removed.map((p) => [p, routesOf(root, p)]));
  fs.writeFileSync(path.join(work, 'routes.json'), JSON.stringify(footprints));
  removePlugin(root, id);
  console.log(`removed: ${removed.join(', ')}`);
  if (args.includes('--full-suite')) {
    serverSuite(step, root, work, null);
  } else {
    const { files, preamble } = selectionFor(root, removed, footprints, logDir);
    serverSuite(step, root, work, files, preamble);
  }
  step('client-build', 'npx', ['vite', 'build'], { cwd: path.join(root, 'client') });
  step('packages', process.execPath, ['scripts/build-plugin-packages.mjs']);
  step('e2e', 'npx', ['playwright', 'test', '-c', 'playwright.removal.config.js', 'removal.spec.js'], {
    env: { ...baseEnv, CI: 'true', E2E_REMOVAL_PORT: String(port), REMOVED_PLUGINS: removed.join(',') },
  });
  return finish(work, logDir, { plugin: id, removed }, results);
}

/** Rule 34 — no plugin at all, the whole server suite once: a core test that needs a plugin without naming it fails here. */
function bare() {
  const { root, work, logDir } = jobFolders('bare', path.resolve(HERE, '..'));
  const results = [];
  const step = stepRunner({ label: 'bare', root, logDir, results });
  const removed = removeAllPlugins(root);
  console.log(`removed: ${removed.join(', ')}`);
  serverSuite(step, root, work, null);
  return finish(work, logDir, { plugin: 'bare', removed }, results);
}

/** Rule 38 — the server tests the branch touches, on one copy of the tree, each group of them with only the plugins it declares. */
function isolated() {
  const source = path.resolve(HERE, '..');
  const toServer = (f) => f.replace(/^server\//, '');
  const all = serverTestFiles(source);
  const closureOf = (f) => fixtureClosure(path.join(source, 'server', f)).map((a) => path.relative(source, a).split(path.sep).join('/'));
  const base = flag('--base', 'origin/master');
  const files = flag('--files') ? flag('--files').split(',').map(toServer) : touchedServerTests({ changed: changedFiles(base), tests: all, closureOf });
  const missing = files.filter((f) => !all.includes(f));
  if (missing.length) throw new Error(`not a server test file: ${missing.join(', ')}`);
  if (!files.length) { console.log('isolated pass: the branch touches no server test (nor a fixture of one), nothing to run.'); return 0; }
  const ids = listPlugins(source);
  const requires = Object.fromEntries(ids.map((p) => [p, (JSON.parse(fs.readFileSync(path.join(serverPlugins(source), p, 'manifest.json'), 'utf8')).requires || []).map((r) => r.id)]));
  // Chosen now, not by the caller: the server suite runs for minutes before this pass, and noon or midnight may go by.
  const zone = flag('--zone') || otherDayZone();
  // A copy of its own: the printed command may be run while another session's verify is in this step.
  const { root, work, logDir } = jobFolders('isolated', source, fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'gf-removal-sandbox-isolated-')));
  const record = path.join(work, 'declared-plugins.jsonl');
  fs.writeFileSync(record, '');
  const env = { TZ: zone, REMOVAL_DECLARED_OUT: record, NODE_OPTIONS: `--require=${path.join(HERE, 'record-declared-plugins.cjs')}` };
  const results = [];
  const step = stepRunner({ label: 'isolated', root, logDir, results });
  console.log(`isolated pass: ${files.length} server test file(s), zone ${zone}.`);
  const done = new Set();
  try {
    for (;;) {
      const groups = nextGroups({ files, ids, requires, declared: declaredPlugins(fs.readFileSync(record, 'utf8'), ids), done });
      if (!groups.length) break;
      groups.forEach((g) => {
        restorePlugins(source, root);
        keepOnlyPlugins(root, g.plugins);
        const present = g.plugins.length ? g.plugins.join(', ') : 'no plugin';
        const r = serverSuite(step, root, work, g.files, `with ${present}\n`, { name: `${results.length + 1}-with-${g.plugins.length}-plugins`, capMs: ISOLATED_FILE_CAP_MS, concurrency: ISOLATED_CONCURRENCY, env });
        if (r.ok) return;
        failingTitles(fs.readFileSync(r.log, 'utf8'), 10).forEach((t) => console.log(`    ✖ ${t}`));
        console.log(`    present: ${present}; to reproduce: node scripts/plugin-removal.mjs isolated --zone ${zone} --files ${g.files.map((f) => `server/${f}`).join(',')}`);
      });
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  return finish(work, logDir, { plugin: 'isolated', removed: [] }, results);
}

function sweep() {
  const port = flag('--port', '4410');
  const shard = flag('--shard', '1/1');
  const { root, work, logDir } = jobFolders(`sweep-${shard.replace('/', 'of')}`, path.resolve(HERE, '..'));
  const baseEnv = { TMPDIR: work, DB_PATH: path.join(work, 'removal.db'), GUESTFLOW_SMTP_DETECT: 'off', GIFT_VOUCHER_PEPPER: REMOVAL_PEPPER };
  fs.writeFileSync(path.join(work, 'routes.json'), JSON.stringify(Object.fromEntries(listPlugins(root).map((p) => [p, routesOf(root, p)]))));
  const results = [];
  const step = stepRunner({ label: `sweep ${shard}`, root, logDir, results });
  step('seed', process.execPath, ['server/scripts/seed-e2e.js'], { env: { ...baseEnv, E2E_ADMIN_EMAIL: 'e2e@guestflow.test', E2E_ADMIN_PASSWORD: 'e2e-secret-1234' } });
  step('seed-data', process.execPath, ['server/scripts/seed-plugin-data.js'], { env: { ...baseEnv, REMOVAL_SEED_OUT: path.join(work, 'seed.json') } });
  step('client-build', 'npx', ['vite', 'build'], { cwd: path.join(root, 'client') });
  step('packages', process.execPath, ['scripts/build-plugin-packages.mjs']);
  step('e2e', 'npx', ['playwright', 'test', '-c', 'playwright.removal.config.js', 'toggle-sweep.spec.js'], {
    env: { ...baseEnv, CI: 'true', E2E_REMOVAL_PORT: port, REMOVAL_WORK: work, SWEEP_SHARD: shard },
  });
  return finish(work, logDir, { plugin: `sweep ${shard}`, removed: [] }, results);
}

// ---------------------------------------------------------------------------------------- all

export const FIRST_PORT = 4400;
/** Rule 36: a job of `all` is killed and reported red after this long (the GitHub cell's cap was 35 minutes). */
export const JOB_TIMEOUT_MS = 45 * 60 * 1000;
export const PORT_STRIDE = 10;
export const SWEEP_SHARDS = 2;

/** Rule 36 — the jobs of `all`, in the order they are started (the longest first), each with its own ports: `port` and `port + 2`. */
export function planJobs(root, { fullSuite = false } = {}) {
  const jobs = fullSuite ? [] : [{ name: 'bare', args: ['bare'] }];
  if (!fullSuite) for (let i = 1; i <= SWEEP_SHARDS; i += 1) jobs.push({ name: `sweep ${i}/${SWEEP_SHARDS}`, args: ['sweep', '--shard', `${i}/${SWEEP_SHARDS}`] });
  listPlugins(root).forEach((id) => jobs.push({ name: `cell ${id}`, args: fullSuite ? ['cell', id, '--full-suite'] : ['cell', id] }));
  return jobs.map((job, index) => {
    const port = FIRST_PORT + index * PORT_STRIDE;
    const ports = job.args[0] === 'cell' ? ['--port', String(port), '--snapshot-port', String(port + 2)] : job.args[0] === 'sweep' ? ['--port', String(port)] : [];
    return { ...job, port: ports.length ? port : null, args: [...job.args, ...ports] };
  });
}

/** Rule 37 — a path a fix may touch for the red jobs alone to be rerun: a test, a test fixture, an E2E spec. */
const TEST_PATH = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/;
export const isTestPath = (file) => TEST_PATH.test(file);

/** Rule 37 — `queue` cut to the jobs named in `redo`; throws on an unknown name or on a fix that holds anything but test files. */
export function redoJobs(queue, redo, fixFiles) {
  const names = redo.split(',').map((n) => n.trim()).filter(Boolean);
  const unknown = names.filter((n) => !queue.some((j) => j.name === n));
  if (!names.length || unknown.length) throw new Error(`--redo names no known job: ${(unknown.length ? unknown : [redo]).join(', ')} (as printed: ${queue.map((j) => j.name).join(', ')})`);
  const other = fixFiles.filter((f) => !isTestPath(f));
  if (!fixFiles.length || other.length) throw new Error(`--redo only after a fix that holds test files alone: ${fixFiles.length ? `${other.slice(0, 5).join(', ')} is not one` : 'the fix changes nothing'} — run the whole matrix`);
  return queue.filter((j) => names.includes(j.name));
}

/** The titles of the failing tests a step log shows (node's `✖`, Playwright's numbered failures), at most `max`. */
export function failingTitles(logText, max = 3) {
  const titles = [];
  logText.split('\n').forEach((line) => {
    const node = /^\s*✖ (.+?)(?: \(\d[\d.]*m?s\))?$/.exec(line);
    const pw = /^\s+\d+\) (.+)$/.exec(line);
    const title = (node && node[1]) || (pw && pw[1]);
    if (title && !titles.includes(title) && !/^(\d+ )?(failing|tests?)\b/.test(title)) titles.push(title.trim());
  });
  return titles.slice(0, max);
}

const portIsFree = (port) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once('error', () => resolve(false));
  probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
});

/** The job's ports, moved up by whole strides while one of them answers (a stray server of an earlier run): its own block, or the next free one. */
async function claimPorts(job, taken) {
  if (job.port === null) return job;
  let base = job.port;
  for (;;) {
    const block = [base, base + 1, base + 2];
    if (!block.some((p) => taken.has(p)) && (await Promise.all(block.map(portIsFree))).every(Boolean)) {
      block.forEach((p) => taken.add(p));
      const shift = base - job.port;
      const args = job.args.map((a, i) => (['--port', '--snapshot-port'].includes(job.args[i - 1]) ? String(Number(a) + shift) : a));
      return { ...job, port: base, args };
    }
    base += PORT_STRIDE * 100;
  }
}

/** → every descendant of `pid` (children, their children…), read from `ps` before anything is killed. */
export function descendantsOf(pid) {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' });
  if (r.status !== 0) return [];
  const byParent = new Map();
  r.stdout.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([c, p]) => c && p).forEach(([c, p]) => {
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(c);
  });
  const out = [];
  for (let queue = [pid]; queue.length;) (byParent.get(queue.shift()) || []).forEach((c) => { out.push(c); queue.push(c); });
  return out;
}

/**
 * Kills a job and every process it started: its own group, and each descendant with its group — Playwright starts the E2E
 * server and the browser in groups of their own, which the job's group does not hold. The tree is read before any kill,
 * since an orphan is re-parented and could no longer be found.
 */
export function killGroup(child) {
  const tree = descendantsOf(child.pid);
  try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  tree.forEach((pid) => {
    try { process.kill(-pid, 'SIGKILL'); } catch { /* not a group leader */ }
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  });
}

export function runJob(job, { folder, script, timeoutMs = JOB_TIMEOUT_MS, running = new Set() }) {
  const dir = path.join(folder, job.name.replace(/[^a-z0-9-]+/gi, '_'));
  fs.mkdirSync(dir, { recursive: true });
  const started = Date.now();
  const out = fs.openSync(path.join(dir, 'job.out'), 'w');
  const sandbox = path.join(folder, `sandbox-${path.basename(dir)}`);
  return new Promise((resolve) => {
    // Its own process group, so the cap kills the steps it started (node --test, Playwright, the E2E server) with it.
    const child = spawn(process.execPath, [script, ...job.args, '--sandbox', sandbox, '--work', dir], { stdio: ['ignore', out, out], env: process.env, detached: true });
    // A step that never returns would hold the release forever: the job is killed, and reported red, after JOB_TIMEOUT_MS.
    child.sandbox = sandbox;
    running.add(child);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killGroup(child); }, timeoutMs);
    child.on('close', (rawCode) => {
      clearTimeout(timer);
      running.delete(child);
      const code = timedOut ? 1 : rawCode;
      fs.closeSync(out);
      const seconds = Math.round((Date.now() - started) / 1000);
      const failing = [];
      if (code !== 0) {
        const logs = path.join(dir, 'logs');
        (fs.existsSync(logs) ? fs.readdirSync(logs) : []).filter((f) => f.endsWith('.log') && !f.includes('selection')).forEach((f) => {
          const text = fs.readFileSync(path.join(logs, f), 'utf8');
          const titles = failingTitles(text);
          const steps = JSON.parse(fs.existsSync(path.join(dir, 'result.json')) ? fs.readFileSync(path.join(dir, 'result.json'), 'utf8') : '{"steps":[]}').steps;
          if (steps.some((r) => r.name === f.replace(/\.log$/, '') && !r.ok)) failing.push(`${f.replace(/\.log$/, '')}${titles.length ? `: ${titles.join(' | ')}` : ''}`);
        });
        if (timedOut) failing.unshift(`killed after ${Math.round(timeoutMs / 60000)} min without finishing`);
        if (!failing.length) failing.push(`exit ${code}, see ${path.join(dir, 'job.out')}`);
      }
      // A red job keeps its Playwright report and traces (written at the sandbox's root, CI=true) next to its logs; then the
      // copy of the tree goes, red or green.
      if (code !== 0) ['playwright-report-removal', 'test-results'].forEach((name) => {
        const from = path.join(sandbox, name);
        if (fs.existsSync(from)) fs.renameSync(from, path.join(dir, name));
      });
      fs.rmSync(sandbox, { recursive: true, force: true });
      resolve({ job, ok: code === 0, seconds, failing, dir });
    });
  });
}

/** Rule 36 — everything, `jobs` at a time. */
/**
 * Rule 36: the paths under the code folders that differ from HEAD (modified, staged or untracked). Every job copies the working
 * tree, so an uncommitted test or fixture would be run — a red that blocks the release, or a green the released tree would
 * not give. Empty when git is not available (a tree copied without it).
 */
export function uncommittedCode(root) {
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=all', '--', 'server', 'client', 'scripts', 'e2e'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').filter(Boolean);
}

async function all() {
  if (flag('--redo') && !flag('--fix-from')) { console.error('removal:all refusé : --redo wants --fix-from <ref>, the commit the red run judged.'); return 1; }
  const nvmrc = fs.readFileSync(path.join(HERE, '..', '.nvmrc'), 'utf8').trim();
  if (!nodeMatches(process.version, nvmrc)) {
    console.error(`removal:all refusé : Node ${process.version.replace(/^v/, '')} ne correspond pas à .nvmrc (${nvmrc}) : \`nvm use\`.`);
    return 1;
  }
  const root = path.resolve(HERE, '..');
  const dirty = uncommittedCode(root);
  if (dirty.length) {
    console.error(`removal:all refusé : le code a des changements non committés, que les copies emporteraient sans que la release les contienne :\n  ${dirty.slice(0, 10).join('\n  ')}`);
    return 1;
  }
  // plugin-repositories rule 12b: the laid folders are ignored by git, so a stale or local one does not show above.
  const unlocked = lockProblems(root);
  if (unlocked.length) {
    console.error(`removal:all refusé :\n  ${unlocked.join('\n  ')}`);
    return 1;
  }
  const concurrency = Math.max(1, Number(flag('--jobs', '3')) || 3);
  const folder = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'gf-removal-all-'));
  let queue = planJobs(root, { fullSuite: args.includes('--full-suite') });
  if (flag('--redo')) {
    try { queue = redoJobs(queue, flag('--redo'), changedFiles(flag('--fix-from'), { keepDeleted: true })); } catch (e) { console.error(`removal:all refusé : ${e.message}`); return 1; }
  }
  const started = Date.now();
  console.log(`removal:all — ${queue.length} jobs, ${concurrency} at a time, logs in ${folder}`);
  const done = [];
  const taken = new Set();
  // The jobs run in groups of their own, out of the terminal's reach: a Ctrl-C (or a kill) of removal:all takes them down too.
  const running = new Set();
  // SIGHUP too: the jobs are in sessions of their own, so closing the terminal would otherwise leave them running uncapped.
  const SIGNAL_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
  Object.keys(SIGNAL_CODES).forEach((signal) => process.on(signal, () => {
    running.forEach((child) => {
      killGroup(child);
      fs.rmSync(child.sandbox, { recursive: true, force: true });
    });
    console.log(`\nremoval:all interrupted (${signal}): ${running.size} running job(s) killed, their copies removed.`);
    process.exit(SIGNAL_CODES[signal]);
  }));
  const runOne = async (planned) => {
    const job = await claimPorts(planned, taken);
    const r = await runJob(job, { folder, script: fileURLToPath(import.meta.url), running });
    done.push(r);
    console.log(`${r.ok ? 'pass' : 'FAIL'}  ${r.job.name}  ${r.seconds}s${r.failing.length ? `  ${r.failing.join('  /  ')}` : ''}`);
  };
  const worker = async () => {
    for (let planned = queue.shift(); planned; planned = queue.shift()) await runOne(planned);
  };
  // A sweep is one Playwright worker waiting on server restarts for 13 min: it starts at once, outside the `--jobs` cap, instead of holding a slot (rule 36).
  const sweeps = queue.filter((j) => j.args[0] === 'sweep');
  sweeps.forEach((j) => queue.splice(queue.indexOf(j), 1));
  await Promise.all([...sweeps.map(runOne), ...Array.from({ length: concurrency }, worker)]);
  const red = done.filter((r) => !r.ok);
  const minutes = Math.round((Date.now() - started) / 6000) / 10;
  console.log(`\nremoval:all ${red.length ? `RED — ${red.length} of ${done.length} jobs failed` : `green — ${done.length} jobs`} in ${minutes} min`);
  console.log(`logs: ${folder}`);
  return red.length ? 1 : 0;
}

const invokedPath = () => { try { return fs.realpathSync(process.argv[1]); } catch { return null; } };
if (process.argv[1] && invokedPath() === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [command] = positional;
  const root = path.resolve(flag('--root', path.resolve(HERE, '..')));
  try {
    if (command === 'list') {
      console.log(JSON.stringify(listPlugins(root)));
    } else if (command === 'remove') {
      console.log(JSON.stringify(removePlugin(root, positional[1])));
    } else if (command === 'routes') {
      console.log(JSON.stringify(routesOf(root, positional[1])));
    } else if (command === 'cell') {
      process.exit(cell(positional[1]));
    } else if (command === 'bare') {
      process.exit(bare());
    } else if (command === 'isolated') {
      process.exit(isolated());
    } else if (command === 'sweep') {
      process.exit(sweep());
    } else if (command === 'all') {
      process.exit(await all());
    } else {
      console.error('usage: plugin-removal.mjs list | remove <id> | routes <id> | cell <id> [--full-suite] | bare | isolated [--base ref] [--files a,b] [--zone tz] | sweep | all [--jobs N] [--full-suite]');
      process.exit(2);
    }
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}
