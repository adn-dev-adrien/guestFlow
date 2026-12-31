#!/usr/bin/env node
/**
 * The plugin tree helpers and the isolated pass (specs/plugins/plugin-removal-resilience.md rules 14, 34, 38). The removal
 * matrix itself lives in the `guestflow-e2e` repository and imports these helpers from this checkout
 * (specs/tech/e2e-repository.md rule 3).
 *
 *   list                              the plugin ids of the tree, as JSON
 *   remove <id> [--root dir]          delete a plugin — and the plugins that require it — from the tree:
 *                                     both folders and its line in both module lists; prints the ids
 *   isolated [--base ref] [--files a,b] [--zone tz]
 *                                     rule 38: the server tests the branch touches, each with only the plugins it declares, on one
 *                                     copy of the tree; `--files` names the tests (server-relative or repo-relative paths) instead
 *
 * Exit code 1 when a step failed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { changedFiles } from './prepush.mjs';
import { fixtureClosure, serverTestFiles, testCommand } from './plugin-removal-selection.mjs';
import { declaredPlugins, nextGroups, otherDayZone, touchedServerTests } from './plugin-isolated-pass.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));

// Vouchers want their pepper (gift-vouchers rule 32, plugin-removal-resilience rule 22). A fixed one
// in the suite's environment: writing server/.env.local from the seed would touch the file the checkout shares.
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

// ---------------------------------------------------------------------------------------- the isolated pass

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

/** Rule 38: the isolated pass keeps `npm test`'s own 60 s cap, eight files at a time. */
export const ISOLATED_FILE_CAP_MS = 60000;
export const ISOLATED_CONCURRENCY = 8;
const SUITE_ENV = (work, capMs) => ({ TMPDIR: work, DB_PATH: path.join(work, 'suite.db'), GUESTFLOW_SMTP_DETECT: 'off', REMOVAL_WORK: work, GIFT_VOUCHER_PEPPER: REMOVAL_PEPPER, GUESTFLOW_TEST_FILE_CAP_MS: String(capMs) });

/** The server suite, on the selected files, under `capMs` for node's timeout as for the reporter. */
function serverSuite(step, root, work, files, preamble, { name, capMs, concurrency, env }) {
  const command = testCommand(JSON.parse(fs.readFileSync(path.join(root, 'server', 'package.json'), 'utf8')), files, capMs, concurrency);
  return step(name, 'sh', ['-c', command], { cwd: path.join(root, 'server'), env: { ...SUITE_ENV(work, capMs), ...env }, preamble });
}

/** A fresh copy of the tree to work on, and the folder of the job's logs. */
function jobFolders(label, source, sandbox) {
  const root = path.resolve(sandbox);
  fs.rmSync(root, { recursive: true, force: true });
  copyTree(source, root);
  const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), `gf-removal-${label}-`));
  const logDir = path.join(work, 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  return { root, work, logDir };
}

function stepRunner({ label, root, logDir, results }) {
  return (name, command, cmdArgs, opts = {}) => {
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

const invokedPath = () => { try { return fs.realpathSync(process.argv[1]); } catch { return null; } };
if (process.argv[1] && invokedPath() === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [command] = positional;
  const root = path.resolve(flag('--root', path.resolve(HERE, '..')));
  try {
    if (command === 'list') {
      console.log(JSON.stringify(listPlugins(root)));
    } else if (command === 'remove') {
      console.log(JSON.stringify(removePlugin(root, positional[1])));
    } else if (command === 'isolated') {
      process.exit(isolated());
    } else {
      console.error('usage: plugin-removal.mjs list | remove <id> | isolated [--base ref] [--files a,b] [--zone tz]');
      process.exit(2);
    }
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}
