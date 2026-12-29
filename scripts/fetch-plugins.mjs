#!/usr/bin/env node
/**
 * Lays the sources of the plugins that live in their own repository back where the tools expect them
 * (specs/plugins/plugin-repositories.md rules 9-10), from `scripts/plugins.lock.json`.
 *
 *   node scripts/fetch-plugins.mjs                      # every locked plugin at its locked commit
 *   node scripts/fetch-plugins.mjs --link <id>=<path>   # symlinks to a sibling clone instead, until the next plain run
 *
 * Git ignore: each laid folder gets its own `.gitignore` naming exactly what was laid. Not `.git/info/exclude` (shared by
 * every worktree) nor `*` (left over after a switch to a branch that still tracks the folder): both would hide new files.
 * A linked plugin needs `NODE_OPTIONS=--preserve-symlinks`, or its `require('../sdk')` resolves inside the clone.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = '.plugin-lock.json';
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const githubUrl = (repo) => `https://github.com/${repo}.git`;
const serverDir = (id) => `server/src/plugins/${id}`;
const clientDir = (id) => `client/src/plugins/${id}`;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const exists = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

export function readLock(root = ROOT) {
  const { plugins } = readJson(path.join(root, 'scripts', 'plugins.lock.json'));
  if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) throw new Error('plugins.lock.json: "plugins" must be an object');
  for (const [id, entry] of Object.entries(plugins)) {
    const bad = (what) => { throw new Error(`plugins.lock.json: ${id}: ${what}`); };
    if (!ID.test(id)) bad('the id is not kebab case');
    if (entry?.repo !== `adn-dev-adrien/guestflow-plugin-${id}`) bad(`repo must be adn-dev-adrien/guestflow-plugin-${id}`);
    if (!/^\d+\.\d+\.\d+$/.test(entry.version)) bad('version must be X.Y.Z');
    if (!/^[0-9a-f]{40}$/.test(entry.commit)) bad('commit must be 40 hex characters');
    if (!/^[0-9a-f]{64}$/.test(entry.sha256)) bad('sha256 must be 64 hex characters');
  }
  return plugins;
}

const readMarker = (root, id) => {
  const file = path.join(root, serverDir(id), MARKER);
  return fs.existsSync(file) ? readJson(file) : null;
};

/** What a laid path holds now: a link's target or a file's hash; null when it is gone. */
function fingerprint(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(file)}`;
  return stat.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
}

/** The laid paths edited or removed since, and the files added that git does not ignore. */
function localChanges(root, id, marker) {
  const edited = Object.entries(marker?.files || {}).filter(([file, print]) => fingerprint(path.join(root, file)) !== print).map(([file]) => file);
  const added = git(root, 'ls-files', '-z', '--others', '--exclude-standard', '--', serverDir(id), clientDir(id)).split('\0').filter(Boolean);
  return [...new Set([...edited, ...added])];
}

const isLocked = (marker, entry) => marker && !marker.linked && marker.commit === entry.commit && marker.version === entry.version;

/** Why the tree is not the one the lock describes (`verify` refuses it). */
export function lockProblems(root = ROOT) {
  return Object.entries(readLock(root)).flatMap(([id, entry]) => {
    const marker = readMarker(root, id);
    if (marker?.linked) return [`plugin ${id} : lié à ${marker.linked} (relancer node scripts/fetch-plugins.mjs)`];
    if (!isLocked(marker, entry)) return [`plugin ${id} : absent ou différent du lock (lancer node scripts/fetch-plugins.mjs)`];
    const changed = localChanges(root, id, marker);
    return changed.length ? [`plugin ${id} : modifié localement (${changed.slice(0, 3).join(', ')})`] : [];
  });
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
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
function prepare({ id, entry, link, out, urlOf }) {
  let source = link;
  if (!link) {
    source = path.join(out, 'clone');
    git(out, 'init', '-q', source);
    git(source, 'fetch', '-q', '--depth', '1', urlOf(entry.repo), entry.commit);
    git(source, 'checkout', '-q', 'FETCH_HEAD');
    if (git(source, 'rev-parse', 'HEAD').trim() !== entry.commit) throw new Error(`the fetched commit is not ${entry.commit}`);
  }
  checkManifest(source, id, link ? null : entry.version);

  const files = {};
  for (const [side, target] of [['server', serverDir(id)], ['client', clientDir(id)]]) {
    const from = path.join(source, side);
    if (!fs.existsSync(from)) continue;
    const dir = path.join(out, side);
    fs.mkdirSync(dir);
    let names;
    if (link) {
      // One link per entry, in a real folder: manifest.json sits outside server/, and discovery skips a linked folder.
      names = fs.readdirSync(from).filter((name) => name !== 'node_modules' && name !== '.gitignore');
      for (const name of names) fs.symlinkSync(path.join(from, name), path.join(dir, name));
      if (side === 'server') {
        fs.rmSync(path.join(dir, 'manifest.json'), { force: true });
        fs.symlinkSync(path.join(source, 'manifest.json'), path.join(dir, 'manifest.json'));
        names = [...new Set([...names, 'manifest.json'])];
      }
    } else {
      walk(from); // refuses the links before anything is copied
      fs.cpSync(from, dir, { recursive: true });
      if (side === 'server') fs.copyFileSync(path.join(source, 'manifest.json'), path.join(dir, 'manifest.json'));
      names = walk(dir).map((file) => path.relative(dir, file).split(path.sep).join('/'));
    }
    ignoreLaid(dir, names);
    for (const name of new Set([...names, '.gitignore'])) files[`${target}/${name}`] = fingerprint(path.join(dir, name));
  }
  const marker = link ? { linked: link, files } : { commit: entry.commit, version: entry.version, files };
  fs.writeFileSync(path.join(out, 'server', MARKER), `${JSON.stringify(marker, null, 2)}\n`);
}

/** Lays every locked plugin, all or none. Returns the ids laid; a plugin already right is left alone. */
export function fetchPlugins({ root = ROOT, links = {}, urlOf = githubUrl } = {}) {
  const lock = readLock(root);
  for (const id of Object.keys(links)) if (!lock[id]) throw new Error(`${id} is not in plugins.lock.json`);

  const todo = [];
  for (const [id, entry] of Object.entries(lock)) {
    const link = links[id] ? path.resolve(links[id]) : null;
    if (git(root, 'ls-files', '--', serverDir(id), clientDir(id))) throw new Error(`${id}: its folder is tracked by git, it is not overwritten`);
    const marker = readMarker(root, id);
    const changed = localChanges(root, id, marker);
    if (changed.length) throw new Error(`${id}: local changes are not overwritten: ${changed.join(', ')}`);
    if (link || !isLocked(marker, entry)) todo.push({ id, entry, link });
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

export function parseLinks(argv) {
  const links = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [id, ...rest] = String(argv[i + 1] || '').split('=');
    if (argv[i] !== '--link' || !id || !rest.join('=')) throw new Error('usage: fetch-plugins.mjs [--link <id>=<path>]...');
    links[id] = rest.join('=');
  }
  return links;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const links = parseLinks(process.argv.slice(2));
    const laid = fetchPlugins({ links });
    if (laid.length) console.log(`plugins laid: ${laid.join(', ')}`);
    if (Object.keys(links).length) console.log('linked: run GuestFlow with NODE_OPTIONS=--preserve-symlinks');
  } catch (error) {
    console.error(`fetch-plugins: ${error.message}`);
    process.exit(1);
  }
}
