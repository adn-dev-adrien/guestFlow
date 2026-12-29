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
import {
  CONNECTOR, CONNECTOR_DIR, MARKER, partsOf, readJson, readLock, readMarker, targetsOf, unitsOf,
} from './lib/pluginLockFiles.mjs';
import { connectorFields } from './lib/versionFragments.mjs';

export { readLock };

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const githubUrl = (repo) => `https://github.com/${repo}.git`;
const SKIPPED = new Set(['node_modules', '.git']);
const nameOf = (id) => (id === CONNECTOR ? 'connecteur' : 'plugin');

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
  const added = git(root, 'ls-files', '-z', '--others', '--exclude-standard', '--', ...targetsOf(id)).split('\0')
    .filter((file) => file && !marker?.files?.[file] && path.posix.basename(file) !== MARKER);
  return [...edited, ...added];
}

const missing = (root, marker) => Object.keys(marker?.files || {}).filter((file) => !exists(path.join(root, file)));

const isLocked = (marker, entry) => marker && !marker.local && marker.commit === entry.commit && marker.version === entry.version;

/** Why the tree is not the one the lock describes (`verify` refuses it). */
export function lockProblems(root = ROOT) {
  const lock = unitsOf(root);
  const plugins = path.join(root, 'server/src/plugins');
  const known = [...(fs.existsSync(plugins) ? fs.readdirSync(plugins) : []), CONNECTOR];
  const left = known.filter((id) => !lock[id] && readMarker(root, id))
    .map((id) => `${nameOf(id)} ${id} : posé mais plus dans le lock (supprimer ${targetsOf(id).join(' et ')})`);
  return left.concat(Object.entries(lock).flatMap(([id, entry]) => {
    const name = `${nameOf(id)} ${id}`;
    const marker = readMarker(root, id);
    if (marker?.local) return [`${name} : copie locale de ${marker.local} (relancer node scripts/fetch-plugins.mjs)`];
    if (!isLocked(marker, entry)) return [`${name} : absent ou différent du lock (lancer node scripts/fetch-plugins.mjs)`];
    const changed = [...localChanges(root, id, marker), ...missing(root, marker)];
    return changed.length ? [`${name} : modifié localement (${changed.slice(0, 3).join(', ')})`] : [];
  }));
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !SKIPPED.has(e.name)).flatMap((e) => {
  const file = path.join(dir, e.name);
  if (e.isSymbolicLink()) throw new Error(`a symbolic link is not accepted: ${e.name}`);
  return e.isDirectory() ? walk(file) : [file];
});

function checkManifest(source, id, version) {
  if (id === CONNECTOR) {
    const file = path.join(source, path.basename(CONNECTOR_DIR), 'guestflow-booking.php');
    const found = fs.existsSync(file) ? connectorFields({ php: fs.readFileSync(file, 'utf8') }).header : null;
    if (!found) throw new Error('no guestflow-booking/guestflow-booking.php with a version');
    if (version && found !== version) throw new Error(`guestflow-booking.php says version ${found}, the lock ${version}`);
    return;
  }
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

/** Builds `<out>/<part>` as each part will sit in the tree (`partsOf`), marker included. */
function prepare({ id, entry, local, out, urlOf }) {
  let source = local;
  if (!local) {
    source = path.join(out, 'clone');
    git(out, 'init', '-q', source);
    git(source, 'fetch', '-q', '--depth', '1', urlOf(entry.repo), entry.commit);
    git(source, 'checkout', '-q', 'FETCH_HEAD');
    if (git(source, 'rev-parse', 'HEAD').trim() !== entry.commit) throw new Error(`the fetched commit is not ${entry.commit}`);
  }
  const parts = partsOf(id);
  // `walk` judges what a folder holds, not the folder itself.
  for (const name of parts.flatMap((part) => [...(part.from ? [part.from] : []), ...(part.items || [])])) {
    if (fs.lstatSync(path.join(source, name), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`a symbolic link is not accepted: ${name}`);
  }
  checkManifest(source, id, local ? null : entry.version);

  const files = {};
  const copy = (from, to) => fs.cpSync(from, to, { recursive: true, filter: (file) => !SKIPPED.has(path.basename(file)) });
  for (const { key, to, from, items = [] } of parts) {
    const content = from && path.join(source, from);
    if (content && !fs.existsSync(content)) continue;
    const dir = path.join(out, key);
    if (content) {
      walk(content); // refuses the links before anything is copied
      copy(content, dir);
    } else fs.mkdirSync(dir);
    for (const item of items) {
      const at = path.join(source, item);
      if (fs.statSync(at).isDirectory()) walk(at);
      copy(at, path.join(dir, item));
    }
    const names = walk(dir).map((file) => path.relative(dir, file).split(path.sep).join('/'));
    ignoreLaid(dir, names);
    for (const name of new Set([...names, '.gitignore'])) files[`${to}/${name}`] = fingerprint(path.join(dir, name));
  }
  const marker = local ? { local, files } : { commit: entry.commit, version: entry.version, files };
  fs.writeFileSync(path.join(out, parts[0].key, MARKER), `${JSON.stringify(marker, null, 2)}\n`);
}

/** Lays every locked plugin, all or none. Returns the ids laid; a plugin already right is left alone. */
export function fetchPlugins({ root = ROOT, locals = {}, urlOf = githubUrl } = {}) {
  const lock = unitsOf(root);
  for (const id of Object.keys(locals)) if (!lock[id]) throw new Error(`${id} is not in plugins.lock.json`);

  const todo = [];
  for (const [id, entry] of Object.entries(lock)) {
    const local = locals[id] ? path.resolve(locals[id]) : null;
    if (git(root, 'ls-files', '--', ...targetsOf(id))) throw new Error(`${id}: its folder is tracked by git, it is not overwritten`);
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
      for (const { key, to: target } of partsOf(id)) {
        const to = path.join(root, target);
        const from = path.join(staging, id, key);
        if (exists(to)) move(to, path.join(staging, id, `old-${key}`));
        if (exists(from)) {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          move(from, to);
        }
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
