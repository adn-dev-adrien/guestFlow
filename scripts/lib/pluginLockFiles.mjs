/**
 * The laid plugin sources, for the tools that list files through git: git ignores them, so a moved plugin would be lost in
 * silence (specs/plugins/plugin-repositories.md rule 12b). With an empty lock every function answers [] without running git.
 *
 *   node scripts/lib/pluginLockFiles.mjs <prefix>     # prints the laid files under <prefix> (release.sh)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCK = 'scripts/plugins.lock.json';
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MARKER = '.plugin-lock.json';
export const serverDir = (id) => `server/src/plugins/${id}`;
export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

export function readLock(root = ROOT) {
  const { plugins } = readJson(path.join(root, 'scripts', 'plugins.lock.json'));
  if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) throw new Error('plugins.lock.json: "plugins" must be an object');
  for (const [id, entry] of Object.entries(plugins)) {
    const bad = (what) => { throw new Error(`plugins.lock.json: ${id}: ${what}`); };
    if (!ID.test(id)) bad('the id is not kebab case');
    if (entry?.repo !== `adn-dev-adrien/guestflow-plugin-${id}`) bad(`repo must be adn-dev-adrien/guestflow-plugin-${id}`);
    if (!/^\d+\.\d+\.\d+$/.test(entry.version)) bad('version must be X.Y.Z');
    if (!/^[0-9a-f]{40}$/.test(entry.commit)) bad('commit must be 40 hex characters');
    // Absent until the plugin is published on its own (rule 9).
    if (entry.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(entry.sha256)) bad('sha256 must be 64 hex characters');
  }
  return plugins;
}

/** What the laying command wrote in a laid folder; null when the plugin is not laid. */
export const readMarker = (root, id) => {
  const file = path.join(root, serverDir(id), MARKER);
  return fs.existsSync(file) ? readJson(file) : null;
};

/** id → entry; empty for a tree with no lock file. */
export const lockOf = (root = ROOT) => (fs.existsSync(path.join(root, LOCK)) ? readLock(root) : {});

/** The repo-relative paths of the files laid for `ids` (every locked plugin by default). */
export function laidFiles(root = ROOT, ids = Object.keys(lockOf(root))) {
  return ids.flatMap((id) => Object.keys(readMarker(root, id)?.files || {}))
    // The `.gitignore` of a laid folder is the laying command's own.
    .filter((file) => path.posix.basename(file) !== '.gitignore' && fs.existsSync(path.join(root, file)));
}

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const mergeBase = (root, base, head) => git(root, 'merge-base', base, head).trim();

/** The locked ids whose entry differs from the one at the merge base of `base` and HEAD (the working tree's lock against it). */
export function changedLockIds(base, { root = ROOT } = {}) {
  const now = lockOf(root);
  if (!Object.keys(now).length) return [];
  const from = mergeBase(root, base, 'HEAD');
  const before = git(root, 'ls-tree', '--name-only', from, LOCK).trim() ? JSON.parse(git(root, 'show', `${from}:${LOCK}`)).plugins : {};
  return Object.keys(now).filter((id) => JSON.stringify(before[id]) !== JSON.stringify(now[id]));
}

/** The laid files of the changed plugins that the merge base did not track: what a diff would show as added. */
export function arrivedFiles(base, { root = ROOT } = {}) {
  const files = laidFiles(root, changedLockIds(base, { root }));
  if (!files.length) return [];
  const tracked = new Set(git(root, 'ls-tree', '-r', '-z', '--name-only', mergeBase(root, base, 'HEAD')).split('\0'));
  return files.filter((file) => !tracked.has(file));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const prefix = `${process.argv[2] || ''}`;
  process.stdout.write(laidFiles().filter((file) => file.startsWith(prefix)).map((file) => `${file}\n`).join(''));
}
