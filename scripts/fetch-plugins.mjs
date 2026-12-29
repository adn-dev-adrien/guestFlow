#!/usr/bin/env node
/**
 * Lays the sources of the plugins that live in their own repository back where the tools expect them
 * (specs/plugins/plugin-repositories.md rules 9-10), from `scripts/plugins.lock.json`.
 *
 *   node scripts/fetch-plugins.mjs                      # every locked plugin at its locked commit
 *   node scripts/fetch-plugins.mjs --local <id>=<path>  # a copy of a sibling clone's working tree, until the next plain run
 *
 * Git ignore: each laid folder gets its own `.gitignore` naming exactly what was laid. Not `.git/info/exclude` (shared by
 * every worktree) nor `*` (left over after a switch to a branch that still tracks the folder): both would hide new files.
 * Work belongs in the clone, not in the laid copy: git overwrites ignored files when it switches to a branch that tracks them.
 * A copy, never symlinks: test discovery skips a linked folder and Node would resolve its imports from the clone.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MARKER, readJson, readLock, readMarker, serverDir } from './lib/pluginLockFiles.mjs';

export { readLock };

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const githubUrl = (repo) => `https://github.com/${repo}.git`;
const SKIPPED = new Set(['node_modules', '.git']);
const clientDir = (id) => `client/src/plugins/${id}`;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
const exists = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

/** The hash of a laid file; null when it is gone or is no longer a file. */
function fingerprint(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  return stat?.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
}

/** The laid paths edited since, and the files added that git does not ignore. A deleted file holds no work to lose: see `missing`. */
function localChanges(root, id, marker) {
  const edited = Object.entries(marker?.files || {})
    .filter(([file, print]) => exists(path.join(root, file)) && fingerprint(path.join(root, file)) !== print).map(([file]) => file);
  const added = git(root, 'ls-files', '-z', '--others', '--exclude-standard', '--', serverDir(id), clientDir(id)).split('\0')
    .filter((file) => file && !marker?.files?.[file] && path.posix.basename(file) !== MARKER);
  return [...edited, ...added];
}

const missing = (root, marker) => Object.keys(marker?.files || {}).filter((file) => !exists(path.join(root, file)));

const isLocked = (marker, entry) => marker && !marker.local && marker.commit === entry.commit && marker.version === entry.version;

/** Why the tree is not the one the lock describes (`verify` refuses it). */
export function lockProblems(root = ROOT) {
  const lock = readLock(root);
  const plugins = path.join(root, 'server/src/plugins');
  const left = (fs.existsSync(plugins) ? fs.readdirSync(plugins) : []).filter((id) => !lock[id] && readMarker(root, id))
    .map((id) => `plugin ${id} : posé mais plus dans le lock (supprimer ${serverDir(id)} et ${clientDir(id)})`);
  return left.concat(Object.entries(lock).flatMap(([id, entry]) => {
    const marker = readMarker(root, id);
    if (marker?.local) return [`plugin ${id} : copie locale de ${marker.local} (relancer node scripts/fetch-plugins.mjs)`];
    if (!isLocked(marker, entry)) return [`plugin ${id} : absent ou différent du lock (lancer node scripts/fetch-plugins.mjs)`];
    const changed = [...localChanges(root, id, marker), ...missing(root, marker)];
    return changed.length ? [`plugin ${id} : modifié localement (${changed.slice(0, 3).join(', ')})`] : [];
  }));
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !SKIPPED.has(e.name)).flatMap((e) => {
  const file = path.join(dir, e.name);
  if (e.isSymbolicLink()) throw new Error(`a symbolic link is not accepted: ${e.name}`);
  return e.isDirectory() ? walk(file) : [file];
});

function checkManifest(source, id, version) {
  const manifest = readJson(path.join(source, 'manifest.json'));
  if (manifest.id !== id) throw new Error(`manifest.json says id "${manifest.id}"`);
  if (version && manifest.version !== version) throw new Error(`manifest.json says version ${manifest.version}, the lock ${version}`);
  if (!fs.existsSync(path.join(source, 'server'))) throw new Error('no server/ folder');
}

/** Writes `.gitignore` in a staged folder, after the plugin's own lines if it has one. */
function ignoreLaid(dir, names) {
  const file = path.join(dir, '.gitignore');
  const own = fs.existsSync(file) ? `${fs.readFileSync(file, 'utf8')}\n` : '';
  const lines = [...new Set([...names, '.gitignore', MARKER])].map((name) => `/${name.replace(/[*?[\\ ]/g, '\\$&')}`);
  fs.writeFileSync(file, `${own}${lines.join('\n')}\n`);
}

/** Builds `<out>/server` (and `<out>/client`) as they will sit in the tree, marker included. */
function prepare({ id, entry, local, out, urlOf }) {
  let source = local;
  if (!local) {
    source = path.join(out, 'clone');
    git(out, 'init', '-q', source);
    git(source, 'fetch', '-q', '--depth', '1', urlOf(entry.repo), entry.commit);
    git(source, 'checkout', '-q', 'FETCH_HEAD');
    if (git(source, 'rev-parse', 'HEAD').trim() !== entry.commit) throw new Error(`the fetched commit is not ${entry.commit}`);
  }
  // `walk` judges what a folder holds, not the folder itself.
  for (const name of ['manifest.json', 'server', 'client']) {
    if (fs.lstatSync(path.join(source, name), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`a symbolic link is not accepted: ${name}`);
  }
  checkManifest(source, id, local ? null : entry.version);

  const files = {};
  for (const [side, target] of [['server', serverDir(id)], ['client', clientDir(id)]]) {
    const from = path.join(source, side);
    if (!fs.existsSync(from)) continue;
    const dir = path.join(out, side);
    walk(from); // refuses the links before anything is copied
    fs.cpSync(from, dir, { recursive: true, filter: (file) => !SKIPPED.has(path.basename(file)) });
    if (side === 'server') fs.copyFileSync(path.join(source, 'manifest.json'), path.join(dir, 'manifest.json'));
    const names = walk(dir).map((file) => path.relative(dir, file).split(path.sep).join('/'));
    ignoreLaid(dir, names);
    for (const name of new Set([...names, '.gitignore'])) files[`${target}/${name}`] = fingerprint(path.join(dir, name));
  }
  const marker = local ? { local, files } : { commit: entry.commit, version: entry.version, files };
  fs.writeFileSync(path.join(out, 'server', MARKER), `${JSON.stringify(marker, null, 2)}\n`);
}

/** Lays every locked plugin, all or none. Returns the ids laid; a plugin already right is left alone. */
export function fetchPlugins({ root = ROOT, locals = {}, urlOf = githubUrl } = {}) {
  const lock = readLock(root);
  for (const id of Object.keys(locals)) if (!lock[id]) throw new Error(`${id} is not in plugins.lock.json`);

  const todo = [];
  for (const [id, entry] of Object.entries(lock)) {
    const local = locals[id] ? path.resolve(locals[id]) : null;
    if (git(root, 'ls-files', '--', serverDir(id), clientDir(id))) throw new Error(`${id}: its folder is tracked by git, it is not overwritten`);
    const marker = readMarker(root, id);
    const changed = localChanges(root, id, marker);
    if (changed.length) throw new Error(`${id}: local changes are not overwritten: ${changed.join(', ')}`);
    if (local || !isLocked(marker, entry) || missing(root, marker).length) todo.push({ id, entry, local });
  }
  if (!todo.length) return [];

  const staging = fs.mkdtempSync(path.join(root, '.plugin-fetch-'));
  const undo = [];
  try {
    for (const plugin of todo) {
      const out = path.join(staging, plugin.id);
      fs.mkdirSync(out);
      try { prepare({ ...plugin, out, urlOf }); } catch (error) { throw new Error(`${plugin.id}: ${error.stderr?.trim() || error.message}`); }
    }
    const move = (from, to) => { fs.renameSync(from, to); undo.push(() => fs.renameSync(to, from)); };
    for (const { id } of todo) {
      for (const [side, target] of [['server', serverDir(id)], ['client', clientDir(id)]]) {
        const to = path.join(root, target);
        const from = path.join(staging, id, side);
        if (exists(to)) move(to, path.join(staging, id, `old-${side}`));
        if (exists(from)) move(from, to);
      }
    }
  } catch (error) {
    for (const back of undo.reverse()) back();
    throw error;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  return todo.map((plugin) => plugin.id);
}

export function parseLocals(argv) {
  const locals = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [id, ...rest] = String(argv[i + 1] || '').split('=');
    if (argv[i] !== '--local' || !id || !rest.join('=')) throw new Error('usage: fetch-plugins.mjs [--local <id>=<path>]...');
    locals[id] = rest.join('=');
  }
  return locals;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const locals = parseLocals(process.argv.slice(2));
    const laid = fetchPlugins({ locals });
    if (laid.length) console.log(`plugins laid: ${laid.join(', ')}`);
  } catch (error) {
    console.error(`fetch-plugins: ${error.message}`);
    process.exit(1);
  }
}
