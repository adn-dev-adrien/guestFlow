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
const clientDir = (id) => `client/src/plugins/${id}`;
/** The site's connector (specs/site/wordpress-connector-repository.md): locked like a plugin, under `connectors` of the lock. */
export const CONNECTOR = 'wordpress';
export const CONNECTOR_REPO = 'adn-dev-adrien/guestflow-wordpress';
export const CONNECTOR_DIR = 'integrations/wordpress/guestflow-booking';

/**
 * Where a locked repository is laid: each part copies the content of `from`, plus the `items` as they are, into `to`.
 * The first part's folder holds the marker.
 */
export const partsOf = (id) => (id === CONNECTOR ? [
  { key: 'root', to: 'integrations/wordpress', items: ['guestflow-booking', 'INSTALL.md'] },
  { key: 'server', to: 'server/src/tests/wordpress-connector', from: 'tests/server' },
  { key: 'client', to: 'client/src/__tests__/wordpress-connector', from: 'tests/client' },
] : [
  { key: 'server', to: serverDir(id), from: 'server', items: ['manifest.json'] },
  { key: 'client', to: clientDir(id), from: 'client' },
]);
export const targetsOf = (id) => partsOf(id).map((part) => part.to);
export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const checkEntry = (name, entry, repo) => {
  const bad = (what) => { throw new Error(`plugins.lock.json: ${name}: ${what}`); };
  if (entry?.repo !== repo) bad(`repo must be ${repo}`);
  if (!/^\d+\.\d+\.\d+$/.test(entry.version)) bad('version must be X.Y.Z');
  if (!/^[0-9a-f]{40}$/.test(entry.commit)) bad('commit must be 40 hex characters');
  // Absent until it is published on its own (rule 9).
  if (entry.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(entry.sha256)) bad('sha256 must be 64 hex characters');
};

export function readLock(root = ROOT) {
  const { plugins } = readJson(path.join(root, 'scripts', 'plugins.lock.json'));
  if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) throw new Error('plugins.lock.json: "plugins" must be an object');
  for (const [id, entry] of Object.entries(plugins)) {
    if (!ID.test(id) || id === CONNECTOR) throw new Error(`plugins.lock.json: ${id}: the id is not kebab case, or is the connector's`);
    checkEntry(id, entry, `adn-dev-adrien/guestflow-plugin-${id}`);
  }
  return plugins;
}

/** What the laying command wrote in a laid folder; null when it is not laid. */
export const readMarker = (root, id) => {
  const file = path.join(root, targetsOf(id)[0], MARKER);
  return fs.existsSync(file) ? readJson(file) : null;
};

/** id → entry; empty for a tree with no lock file. */
export const lockOf = (root = ROOT) => (fs.existsSync(path.join(root, LOCK)) ? readLock(root) : {});

/** A lock document's plugins and connector, by id. */
function unitsIn(doc) {
  const connector = doc?.connectors?.[CONNECTOR];
  return { ...(doc?.plugins || {}), ...(connector ? { [CONNECTOR]: connector } : {}) };
}

/** Everything the laying command puts in place: the locked plugins and the connector (`wordpress`); empty with no lock file. */
export function unitsOf(root = ROOT) {
  if (!fs.existsSync(path.join(root, LOCK))) return {};
  const plugins = readLock(root);
  const doc = readJson(path.join(root, LOCK));
  const connector = doc.connectors?.[CONNECTOR];
  if (connector) checkEntry(`connectors.${CONNECTOR}`, connector, CONNECTOR_REPO);
  return unitsIn({ plugins, connectors: doc.connectors });
}

/** The repo-relative paths of the files laid for `ids` (everything locked by default). */
export function laidFiles(root = ROOT, ids = Object.keys(unitsOf(root))) {
  return ids.flatMap((id) => Object.keys(readMarker(root, id)?.files || {}))
    // The `.gitignore` of a laid folder is the laying command's own.
    .filter((file) => path.posix.basename(file) !== '.gitignore' && fs.existsSync(path.join(root, file)));
}

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const mergeBase = (root, base, head) => git(root, 'merge-base', base, head).trim();

/** The locked ids whose entry differs from the one at the merge base of `base` and HEAD (the working tree's lock against it). */
export function changedLockIds(base, { root = ROOT } = {}) {
  const now = unitsOf(root);
  if (!Object.keys(now).length) return [];
  const from = mergeBase(root, base, 'HEAD');
  const before = git(root, 'ls-tree', '--name-only', from, LOCK).trim() ? unitsIn(JSON.parse(git(root, 'show', `${from}:${LOCK}`))) : {};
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
