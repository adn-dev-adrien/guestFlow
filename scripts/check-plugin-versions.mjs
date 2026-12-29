#!/usr/bin/env node
/**
 * A plugin, the SDK or the WordPress connector that changed says so in a fragment of `versions.d/`; only the release
 * sets versions (specs/plugins/release-versions-from-fragments.md; it supersedes rules 23, 28 of
 * specs/plugins/plugins-phase-4-registry.md, P26).
 *
 *   node scripts/check-plugin-versions.mjs            # the release's `verify` job: fails when a plugin
 *                                                      # changed since the previous tag with neither a new
 *                                                      # version nor a fragment (rule 18)
 *   node scripts/check-plugin-versions.mjs --base origin/master
 *                                                      # every PR (rules 8-12): a fragment for each plugin, the SDK
 *                                                      # and the connector it changes, and no version moved
 *   node scripts/check-plugin-versions.mjs --built plugins-dist --previous prev-dist
 *                                                      # the release's package job and the release skill's
 *                                                      # pre-flight (rule 27): a package whose built content
 *                                                      # differs from the one already published under the
 *                                                      # same version fails — the version must be bumped.
 *                                                      # The published package is only compared, never
 *                                                      # shipped again (audit r2 N4)
 *
 *   node scripts/check-plugin-versions.mjs --core-version X.Y.Z
 *                                                      # the release skill's pre-flight, before the bump:
 *                                                      # the shipped manifests judged against the version
 *                                                      # about to be released (rule 62)
 *
 * Every run but `--built` also checks that every shipped manifest admits the core it ships with (the
 * root package.json version, or `--core-version`) and the SDK of `sdk/version.js` (rule 62, D24), that
 * the host module list only grows (rule 33), that the
 * core modules a server plugin reaches through `coreModule()` lose nothing unless the SDK's major
 * version moves (rule 35), and that the `requires` of the shipped manifests form a sound graph:
 * every requirement is shipped, at a version its range accepts, with no cycle
 * (specs/plugins/plugin-dependencies.md rule 16).
 *
 * "Changed" means a file of `server/src/plugins/<id>/` or `client/src/plugins/<id>/` differs from the
 * previous tag, tests excepted (a test changes no package) — or a file of the core client a web app of the plugin
 * builds in (`server/src/plugins/<id>/apps/*` importing `@guestflow/…`, and what those files import in turn: rule 28,
 * reading of 2026-11-10, audit R36-CON-L1). Its package carries that build, so the core change reaches it.
 * The previous tag is the newest `v*` tag reachable from HEAD — from HEAD's parent when HEAD itself is the tag
 * being released. A plugin with no manifest at that tag (its first packaged release) is never a violation.
 *
 * The decision is a pure function, exported for the unit suite.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  FRAGMENT_DIR, SDK, WORDPRESS, parseFragment, fragmentHint, connectorFields, declaresSdkRemoval,
  bumpVersion, levelOf, strongest, applyToManifest,
} from './lib/versionFragments.mjs';
import { CONNECTOR, CONNECTOR_DIR, lockOf, unitsOf } from './lib/pluginLockFiles.mjs';

const require = createRequire(import.meta.url);

// GF_REPO_ROOT: the unit suite runs these scripts on a scratch repository (release-versions-from-fragments rules 14-18).
export const ROOT = process.env.GF_REPO_ROOT ? path.resolve(process.env.GF_REPO_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SERVER_PLUGINS = 'server/src/plugins';
const CLIENT_PLUGINS = 'client/src/plugins';
const HOST_DIRS = new Set(['sdk']);
const HOST_JSON = 'client/src/plugins/hostModules.json';
const CORE_JSON = 'server/src/plugins/sdk/coreModules.json';
export const SDK_VERSION_FILE = 'server/src/plugins/sdk/version.js';

export const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** Whether a changed path counts for a plugin's package: tests do not. */
export const countsForPackage = (file) => !/\/(tests|__tests__)\//.test(file);

/** Rule 18 → [{ id, version }] — the plugins that changed since the tag and kept its version, with no fragment to say why. */
export function findViolations({ changed, baseVersions, headVersions, fragmentIds = new Set() }) {
  return [...changed].sort()
    .filter((id) => !fragmentIds.has(id))
    .filter((id) => baseVersions[id] && headVersions[id] && baseVersions[id] === headVersions[id])
    .map((id) => ({ id, version: headVersions[id] }));
}

/** A plugin whose version moved since the tag (a pull request merged before the fragments) says what changed in it, in French. → [{ id, version }] */
export function missingChangelog({ changed, baseVersions, headManifests }) {
  return [...changed].sort()
    .filter((id) => headManifests[id] && headManifests[id].version !== baseVersions[id])
    .filter((id) => !((headManifests[id].changelog || {})[headManifests[id].version] || []).length)
    .map((id) => ({ id, version: headManifests[id].version }));
}

/**
 * Rule 27 — the built packages against the previous release's: same version, other content.
 * `current` / `previous`: id → { version, contentHash }. → [{ id, version }]
 */
export function findContentViolations(current, previous) {
  return Object.keys(current).sort()
    .filter((id) => previous[id] && previous[id].version === current[id].version
      && previous[id].contentHash && current[id].contentHash && previous[id].contentHash !== current[id].contentHash)
    .map((id) => ({ id, version: current[id].version }));
}

/**
 * Rule 33 — what the host module list lost between two versions of `hostModules.json`
 * (spec → '*' | [names]). A whole module ('*') covers every name. → ['spec', 'spec#name']
 */
export function hostRemovals(before, after) {
  const removed = [];
  for (const [spec, names] of Object.entries(before || {})) {
    const now = (after || {})[spec];
    if (now === undefined) { removed.push(spec); continue; }
    if (now === '*') continue;
    if (names === '*') { removed.push(`${spec} (whole namespace)`); continue; }
    names.filter((n) => !now.includes(n)).forEach((n) => removed.push(`${spec}#${n}`));
  }
  return removed;
}

/**
 * Rule 35 — what `coreModules.json` lost, when the SDK major did not move. → ['module', 'module#name']
 */
export function coreRemovals(before, after, { sdkBefore = null, sdkAfter = null } = {}) {
  const major = (v) => String(v || '').split('.')[0];
  if (sdkBefore && sdkAfter && major(sdkBefore) !== major(sdkAfter)) return [];
  return hostRemovals(before, after);
}

/**
 * Rule 35 (reading of 2026-12-09) — what `coreModules.json` gained since the previous tag without a line in
 * `coreModuleHistory.json` above that tag's SDK: the floor test only trusts what the history records.
 * → ['module', 'module#name']
 */
export function coreUnrecorded(before, after, history, { sdkBefore = null } = {}) {
  const above = (history.added || []).filter(({ version }) => version === 'next' || !sdkBefore || cmp(triple(version), triple(sdkBefore)) > 0);
  const recordedModules = new Set(above.flatMap(({ modules }) => modules || []));
  const recordedNames = new Set(above.flatMap(({ names }) => Object.entries(names || {}).flatMap(([m, list]) => list.map((n) => `${m}#${n}`))));
  const out = [];
  for (const [module, names] of Object.entries(after || {})) {
    if (!Array.isArray(names)) continue;
    if (!(module in (before || {}))) { if (!recordedModules.has(module)) out.push(module); continue; }
    names.filter((n) => !before[module].includes(n) && !recordedNames.has(`${module}#${n}`)).forEach((n) => out.push(`${module}#${n}`));
  }
  return out;
}

const triple = (v) => String(v).split('-')[0].split('.').map(Number);
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * A range check with no dependency (this script runs in CI with no node_modules), for the forms a
 * manifest's `requires` uses: `^x.y.z` and `>=x.y.z`. → true | false | null (a form it does not read).
 */
export function satisfiesSimple(version, range) {
  const v = triple(version);
  const m = String(range).trim().match(/^(\^|>=)\s*(\d+\.\d+\.\d+)$/);
  if (!m || v.length !== 3 || v.some(Number.isNaN)) return null;
  const floor = triple(m[2]);
  if (cmp(v, floor) < 0) return false;
  if (m[1] === '>=') return true;
  const ceiling = floor[0] > 0 ? [floor[0] + 1, 0, 0] : floor[1] > 0 ? [0, floor[1] + 1, 0] : [0, 0, floor[2] + 1];
  return cmp(v, ceiling) < 0;
}

/**
 * Rule 16 — what is wrong with the `requires` of the shipped manifests (id → manifest): a requirement
 * that is not shipped, a plugin requiring itself, a range the shipped version does not satisfy, a
 * cycle. → ['message', …], in English, one per violation.
 */
export function requirementViolations(manifests) {
  const { createGraph } = require('../server/src/plugins/hostSupport/pluginGraph');
  const out = [];
  for (const id of Object.keys(manifests).sort()) {
    for (const req of manifests[id].requires || []) {
      const target = manifests[req.id];
      if (req.id === id) out.push(`${id} requires itself`);
      else if (!target) out.push(`${id} requires ${req.id}, which is not shipped`);
      else if (satisfiesSimple(target.version, req.range) === null) out.push(`${id} requires ${req.id} with a range this check does not read: ${req.range}`);
      else if (!satisfiesSimple(target.version, req.range)) out.push(`${id} requires ${req.id} ${req.range}, shipped ${target.version}`);
    }
  }
  createGraph({ manifests }).cycles().filter((cycle) => cycle.length > 1)
    .forEach((cycle) => out.push(`dependency cycle: ${[...cycle, cycle[0]].join(' -> ')}`));
  return out;
}

/**
 * Rule 62 (D24) — the shipped manifests (id → manifest) against the core and SDK they ship with: a
 * `guestflow` range that is not a floor, a floor above the core, an `sdk` range the SDK does not satisfy.
 * The same reading as the loader's (server/src/plugins/hostSupport/pluginOffers.js rangeRefusal), without its
 * dependencies, so a release whose own plugins would be refused at boot stops here. → ['message', …]
 */
export function coreRangeViolations(manifests, { coreVersion, sdkVersion }) {
  const out = [];
  for (const id of Object.keys(manifests).sort()) {
    const { guestflow, sdk } = manifests[id];
    const floor = String(guestflow || '').trim().match(/^>=(\d+\.\d+\.\d+)$/);
    if (!floor) out.push(`${id}: "guestflow" ${guestflow} is not a floor (">=X.Y.Z")`);
    else if (satisfiesSimple(coreVersion, guestflow) !== true) out.push(`${id} needs GuestFlow >=${floor[1]}, the core is ${coreVersion}`);
    const sdkOk = satisfiesSimple(sdkVersion, sdk);
    if (sdkOk === null) out.push(`${id}: "sdk" ${sdk} is a range this check does not read`);
    else if (!sdkOk) out.push(`${id}: "sdk" ${sdk} refuses SDK ${sdkVersion}`);
  }
  return out;
}

export const sdkVersionOf = (source) => ((String(source || '').match(/SDK_VERSION\s*=\s*'([^']+)'/) || [])[1] || null);

// id → { version, contentHash } of the `.tgz` packages in `dir` (their manifest only).
function packagesIn(dir) {
  const out = {};
  if (!dir || !fs.existsSync(dir)) return out;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.tgz'))) {
    try {
      const manifest = JSON.parse(execFileSync('tar', ['-xOzf', path.join(dir, file), 'manifest.json'], { encoding: 'utf8' }));
      out[manifest.id] = { version: manifest.version, contentHash: manifest.contentHash || null };
    } catch { /* not a plugin package */ }
  }
  return out;
}

/**
 * The plugin ids touched by a list of changed paths. `coreClient`: `{ <id>: Set(<client/src path>) }`, the core client
 * files a plugin's web apps build in (`coreClientClosure`).
 */
export function pluginsOf(files, { coreClient = {} } = {}) {
  const ids = new Set();
  for (const file of files.filter(countsForPackage)) {
    const m = file.match(/^(?:server|client)\/src\/plugins\/([^/]+)\//);
    if (m && !HOST_DIRS.has(m[1])) ids.add(m[1]);
    Object.entries(coreClient).forEach(([id, paths]) => { if (paths.has(file)) ids.add(id); });
  }
  return ids;
}

const CORE_CLIENT = 'client/src';
const ALIAS = '@guestflow/';
const SOURCE = /\.(m?jsx?|tsx?)$/;
const IMPORTED = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g;

/** The file a specifier names, with the extensions and index files Vite resolves; null when there is none. */
function resolveSource(root, base) {
  const tries = [base, ...['.js', '.jsx', '.mjs', '.ts', '.tsx'].map((ext) => `${base}${ext}`), ...['index.js', 'index.jsx'].map((f) => path.join(base, f))];
  return tries.find((candidate) => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile()) || null;
}

const sourcesUnder = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const full = path.join(dir, d.name);
  if (d.isDirectory()) return d.name === 'node_modules' || d.name === 'dist' ? [] : sourcesUnder(full);
  return SOURCE.test(d.name) ? [full] : [];
}) : []);

/**
 * Rule 28 reading (audit R36-CON-L1) — `{ <id>: Set(<path>) }`: the core client files the web apps of each plugin
 * build in. Starts from their `@guestflow/…` imports (the alias every app's Vite config maps on `client/src`) and
 * follows the relative imports of those files inside `client/src`. A plugin whose apps import nothing of it is absent.
 */
export function coreClientClosure(root = ROOT) {
  const out = {};
  const pluginsDir = path.join(root, SERVER_PLUGINS);
  if (!fs.existsSync(pluginsDir)) return out;
  for (const id of fs.readdirSync(pluginsDir)) {
    const appsDir = path.join(pluginsDir, id, 'apps');
    const seeds = sourcesUnder(appsDir).flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(IMPORTED)]
      .map((m) => m[1]).filter((spec) => spec.startsWith(ALIAS))
      .map((spec) => resolveSource(root, path.posix.join(CORE_CLIENT, spec.slice(ALIAS.length)))));
    const seen = new Set();
    const queue = seeds.filter(Boolean);
    while (queue.length) {
      const file = queue.shift();
      if (seen.has(file)) continue;
      seen.add(file);
      for (const m of fs.readFileSync(path.join(root, file), 'utf8').matchAll(IMPORTED)) {
        if (!m[1].startsWith('.')) continue;
        const next = resolveSource(root, path.posix.join(path.posix.dirname(file), m[1]));
        if (next && next.startsWith(`${CORE_CLIENT}/`)) queue.push(next);
      }
    }
    if (seen.size) out[id] = seen;
  }
  return out;
}

export function previousTag() {
  const headTags = git(['tag', '--points-at', 'HEAD']).split('\n').filter((t) => /^v\d/.test(t));
  const from = headTags.length ? 'HEAD^' : 'HEAD';
  try {
    return git(['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', from]);
  } catch {
    return null;
  }
}

export function manifestAt(ref, id) {
  try {
    return JSON.parse(git(['show', `${ref}:${SERVER_PLUGINS}/${id}/manifest.json`]));
  } catch {
    return null;
  }
}

const manifestPath = (id) => path.join(ROOT, SERVER_PLUGINS, id, 'manifest.json');

const readOr = (file) => { try { return fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { return null; } };
const showOr = (ref, file) => { try { return git(['show', `${ref}:${file}`]); } catch { return ''; } };

/** Rules 3, 12 — every fragment of `versions.d/`, parsed: [{ file, ok, errors, component, kind, category, slug, lines }]. */
export function readFragments(pluginIds, root = ROOT) {
  const dir = path.join(root, FRAGMENT_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md').sort()
    .map((file) => ({ file, ...parseFragment({ file, content: fs.readFileSync(path.join(dir, file), 'utf8'), pluginIds }) }));
}

// The fragments the branch adds (committed, staged or still untracked): `versions.d/<file>` paths.
function addedFragments(from) {
  const lines = (text) => text.split('\n').filter(Boolean);
  return [...new Set([
    ...lines(git(['diff', '--name-only', '--diff-filter=A', from, '--', FRAGMENT_DIR])),
    ...lines(git(['ls-files', '--others', '--exclude-standard', '--', FRAGMENT_DIR])),
  ])];
}

// The release PR is the one that moves the core's version (release skill, step 4).
function releaseTreeMoved(from) {
  const at = (ref) => { try { return JSON.parse(git(['show', `${ref}:package.json`])).version; } catch { return null; } };
  return at(from) !== JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
}

const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Rule 5 — what a branch moved among the version fields only the release writes. → ['message', …]
 * `baseManifests` / `headManifests`: id → manifest (null at the base: a plugin new in the branch is free).
 */
export function movedFields({ baseManifests, headManifests, sdkBefore, sdkAfter, connectorBefore, connectorAfter }) {
  const out = [];
  for (const id of Object.keys(headManifests).sort()) {
    const before = baseManifests[id];
    if (!before) continue;
    // `sdk` is not frozen: a PR may raise a plugin's floor to the current SDK to call an entry point already shipped
    // (rule 5 amended 2026-12-17); rule 62 still refuses a range the SDK does not satisfy.
    const moved = ['version', 'changelog'].filter((field) => !sameJson(before[field], headManifests[id][field]));
    if (moved.length) out.push(`${id}: ${moved.join(', ')} of its manifest moved in this branch`);
  }
  if (sdkBefore && sdkAfter && sdkBefore !== sdkAfter) out.push(`SDK_VERSION moved ${sdkBefore} -> ${sdkAfter} in this branch`);
  const places = { header: 'Version: header', constant: 'GF_BOOKING_VERSION', stable: 'Stable tag', changelog: 'readme.txt changelog' };
  for (const [key, label] of Object.entries(places)) {
    if (connectorBefore[key] !== connectorAfter[key]) out.push(`WordPress connector: ${label} moved in this branch`);
  }
  return out;
}

/**
 * The one pull request that moves a version outside a release (specs/plugins/plugin-repositories.md rule 7b,
 * `publish-plugin.mjs prepare`): nothing but plugin manifests and the deletion of their fragments, each manifest
 * exactly what `prepare` writes from them. `changes`: [{ status, path }] of the whole branch; `deleted`: the parsed deleted
 * fragments. → Set of the plugin ids it prepares.
 */
export function preparedPlugins({
  changes, deleted, baseManifests, headManifests, sdkVersion,
}) {
  const manifest = /^server\/src\/plugins\/([^/]+)\/manifest\.json$/;
  const ids = changes.map((c) => (c.status === 'M' && (manifest.exec(c.path) || [])[1]) || null).filter(Boolean)
    .filter((id) => {
      const applied = deleted.filter((f) => f.ok && f.component === id);
      if (!applied.length || !baseManifests[id] || !headManifests[id]) return false;
      const version = bumpVersion(baseManifests[id].version, strongest(applied.map((f) => levelOf('plugin', f.category))));
      return sameJson(headManifests[id], applyToManifest(baseManifests[id], { version, sdkVersion, lines: applied.flatMap((f) => f.lines) }));
    });
  const allowed = new Set([
    ...ids.map((id) => `M server/src/plugins/${id}/manifest.json`),
    ...deleted.filter((f) => ids.includes(f.component)).map((f) => `D ${FRAGMENT_DIR}/${f.file}`),
  ]);
  return new Set(changes.every((c) => allowed.has(`${c.status} ${c.path}`)) ? ids : []);
}

/**
 * plugin-repositories rule 12b — a locked plugin needs neither fragment nor bump: its laid version is the lock's, and the pull
 * request that moves it out of git never lowers the version it had. → ['message', …]
 * `lock` / `baseLock`: id → entry; `manifests`: the laid ones; `baseManifests`: the tracked ones at the base (null: none).
 */
export function lockedViolations({ lock, baseLock = {}, manifests, baseManifests = {}, fragmentIds = new Set() }) {
  const out = [];
  for (const [id, { version }] of Object.entries(lock)) {
    if (!manifests[id]) out.push(`${id} is in plugins.lock.json but not laid: run node scripts/fetch-plugins.mjs`);
    else if (manifests[id].version !== version) out.push(`${id} is laid at ${manifests[id].version}, plugins.lock.json says ${version}`);
    const before = baseLock[id];
    // Publishing the locked version from its own repository only adds the package's SHA-256 (rule 5b).
    const publishedSince = before && !before.sha256 && lock[id].sha256 && before.version === version;
    if (before && !publishedSince && JSON.stringify(before) !== JSON.stringify(lock[id]) && cmp(triple(version), triple(before.version)) <= 0) {
      out.push(`${id} moves from ${before.version} to ${version} in plugins.lock.json: another commit or package needs a higher version`);
    }
    const tracked = !before && baseManifests[id];
    if (tracked && cmp(triple(version), triple(tracked.version)) < 0) out.push(`${id} leaves git at ${tracked.version}, plugins.lock.json says ${version}: a move never lowers the version`);
    if (fragmentIds.has(id)) out.push(`${id} lives in its own repository: drop its ${FRAGMENT_DIR}/ fragment`);
  }
  return out;
}

/**
 * specs/site/wordpress-connector-repository.md rules 1-2 — once the connector is locked, its version is the lock's: no
 * fragment here, and the pull request that moves it out of git never lowers it. → ['message', …]
 * `lock` / `baseLock`: the `connectors.wordpress` entry; `version` / `baseVersion`: the laid header, the one tracked at the base.
 */
export function connectorViolations({ lock, baseLock = null, version, baseVersion = null, fragments = [] }) {
  const out = fragments.filter((f) => f.component === WORDPRESS)
    .map((f) => `${FRAGMENT_DIR}/${f.file}: the WordPress connector lives in its own repository (${lock.repo}): move the fragment to its ${FRAGMENT_DIR}/`);
  if (!version) out.push('the WordPress connector is in plugins.lock.json but not laid: run node scripts/fetch-plugins.mjs');
  else if (version !== lock.version) out.push(`the WordPress connector is laid at ${version}, plugins.lock.json says ${lock.version}`);
  const publishedSince = baseLock && !baseLock.sha256 && lock.sha256 && baseLock.version === lock.version;
  if (baseLock && !publishedSince && JSON.stringify(baseLock) !== JSON.stringify(lock) && cmp(triple(lock.version), triple(baseLock.version)) <= 0) {
    out.push(`the WordPress connector moves from ${baseLock.version} to ${lock.version} in plugins.lock.json: another commit or package needs a higher version`);
  }
  if (!baseLock && baseVersion && cmp(triple(lock.version), triple(baseVersion)) < 0) {
    out.push(`the WordPress connector leaves git at ${baseVersion}, plugins.lock.json says ${lock.version}: a move never lowers the version`);
  }
  return out;
}

/**
 * Rules 8-10, 12 — the gate of a pull request. → ['message', …], each saying the file to create.
 * `addedFragments`: the parsed fragments the branch adds; `moved`: the result of `movedFields` (empty in the release PR).
 */
export function gateProblems({ changedPlugins, sdkChanged, connectorChanged, addedFragments: added, moved }) {
  const has = (component) => added.some((f) => f.component === component);
  const out = [];
  for (const id of [...changedPlugins].sort()) {
    if (!has(id)) out.push(`${id} changed but the branch adds no fragment: create ${fragmentHint(id)} with its French bullets (- …)`);
  }
  if (sdkChanged && !has(SDK)) out.push(`the SDK changed but the branch adds no fragment: create ${fragmentHint(SDK)} with one English bullet naming the entry points`);
  if (connectorChanged && !has(WORDPRESS)) out.push(`the WordPress connector changed but the branch adds no fragment: create ${fragmentHint(WORDPRESS)} with its French bullets (- …)`);
  moved.forEach((message) => out.push(`${message}: only the release moves a version, drop that change`));
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const at = (flag) => { const i = args.indexOf(flag); return i === -1 ? null : args[i + 1]; };
  if (at('--built')) {
    const builtDir = path.resolve(ROOT, at('--built'));
    const previousDir = at('--previous') && path.resolve(ROOT, at('--previous'));
    const built = packagesIn(builtDir);
    // A plugin with a fragment gets its new version at the release's step 4: its content may differ before that.
    const pending = new Set(readFragments(Object.keys(built)).filter((f) => f.ok).map((f) => f.component));
    const violations = findContentViolations(built, packagesIn(previousDir)).filter((v) => !pending.has(v.id));
    for (const v of violations) process.stderr.write(`✗ ${v.id} ${v.version}: the package differs from the one already published under that version.\n`);
    if (violations.length) {
      process.stderr.write(`\nThese plugins changed with no ${FRAGMENT_DIR}/<id>--<category>--<slug>.md fragment: add one in a pull request, then release.\n`
        + 'A published package is never reused: release assets are mutable, so nothing downloaded is shipped again.\n');
      return 1;
    }
    process.stdout.write('✓ No published plugin version changes content.\n');
    return 0;
  }
  const shipped = Object.fromEntries(fs.readdirSync(path.join(ROOT, SERVER_PLUGINS), { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(manifestPath(d.name)))
    .map((d) => [d.name, JSON.parse(fs.readFileSync(manifestPath(d.name), 'utf8'))]));
  const unsound = requirementViolations(shipped);
  if (unsound.length) {
    unsound.forEach((message) => process.stderr.write(`✗ ${message}\n`));
    process.stderr.write('\nFix the `requires` of the manifest(s) above (specs/plugins/plugin-dependencies.md rule 16).\n');
    return 1;
  }
  const coreVersion = at('--core-version') || (JSON.parse(readOr('package.json') || '{}').version ?? null);
  const sdkVersion = sdkVersionOf(readOr(SDK_VERSION_FILE));
  const refused = coreRangeViolations(shipped, { coreVersion, sdkVersion });
  if (refused.length) {
    refused.forEach((message) => process.stderr.write(`✗ ${message}\n`));
    process.stderr.write(`\nGuestFlow ${coreVersion} (SDK ${sdkVersion}) would refuse these bundled plugins at boot: fix their ranges in a\n`
      + 'pull request (specs/plugins/plugins-phase-4-registry.md rule 62).\n');
    return 1;
  }
  const baseArg = at('--base');
  const base = baseArg || previousTag();
  const lock = lockOf(ROOT);
  const pluginIds = [...new Set([...Object.keys(shipped), ...Object.keys(lock)])];
  const fragments = readFragments(pluginIds);
  const malformed = fragments.flatMap((f) => f.errors);
  if (malformed.length) {
    malformed.forEach((message) => process.stderr.write(`✗ ${message}\n`));
    process.stderr.write(`\nFix the fragment(s) above (${FRAGMENT_DIR}/README.md, rule 12).\n`);
    return 1;
  }
  const fragmentIds = new Set(fragments.map((f) => f.component));
  const connectorLock = unitsOf(ROOT)[CONNECTOR] || null;
  const connectorNow = connectorFields({ php: readOr(`${CONNECTOR_DIR}/guestflow-booking.php`) || '' }).header;
  if (!base) {
    const unlocked = lockedViolations({ lock, manifests: shipped, fragmentIds });
    if (connectorLock) unlocked.push(...connectorViolations({ lock: connectorLock, version: connectorNow, fragments }));
    unlocked.forEach((message) => process.stderr.write(`✗ ${message}\n`));
    if (unlocked.length) return 1;
    process.stdout.write('No previous release tag: every plugin is new.\n');
    return 0;
  }
  // A pull request is judged on what the branch changed, not on what master gained since it left.
  let from = base;
  if (baseArg) { try { from = git(['merge-base', base, 'HEAD']) || base; } catch { from = base; } }
  const coreClient = coreClientClosure();
  const files = git(['diff', '--name-only', from, '--', SERVER_PLUGINS, CLIENT_PLUGINS, ...(Object.keys(coreClient).length ? [CORE_CLIENT] : [])])
    .split('\n').filter(Boolean);
  const changed = pluginsOf(files, { coreClient });
  const unlocked = lockedViolations({
    lock, manifests: shipped, fragmentIds,
    baseLock: JSON.parse(showOr(from, 'scripts/plugins.lock.json') || '{"plugins":{}}').plugins,
    // Against the previous release (no --base) a plugin may have moved and gained a version since.
    baseManifests: baseArg ? Object.fromEntries(Object.keys(lock).map((id) => [id, manifestAt(from, id)])) : {},
  });
  if (connectorLock) {
    unlocked.push(...connectorViolations({
      lock: connectorLock, version: connectorNow, fragments,
      baseLock: JSON.parse(showOr(from, 'scripts/plugins.lock.json') || '{}').connectors?.[CONNECTOR] || null,
      baseVersion: baseArg ? connectorFields({ php: showOr(from, `${CONNECTOR_DIR}/guestflow-booking.php`) }).header : null,
    }));
  }
  if (unlocked.length) {
    unlocked.forEach((message) => process.stderr.write(`✗ ${message}\n`));
    return 1;
  }
  const ids = [...changed].filter((id) => !lock[id] && fs.existsSync(manifestPath(id)));
  const baseVersions = Object.fromEntries(ids.map((id) => [id, (manifestAt(from, id) || {}).version || null]));
  const headManifests = Object.fromEntries(ids.map((id) => [id, JSON.parse(fs.readFileSync(manifestPath(id), 'utf8'))]));
  const headVersions = Object.fromEntries(ids.map((id) => [id, headManifests[id].version]));
  const violations = baseArg ? [] : findViolations({ changed: new Set(ids), baseVersions, headVersions, fragmentIds });
  const undocumented = baseArg ? [] : missingChangelog({ changed: new Set(ids), baseVersions, headManifests });
  let hostBefore = null;
  try { hostBefore = JSON.parse(git(['show', `${from}:${HOST_JSON}`])); } catch { hostBefore = null; }
  const removals = Array.isArray(hostBefore) ? [] : hostRemovals(hostBefore, JSON.parse(fs.readFileSync(path.join(ROOT, HOST_JSON), 'utf8')));
  if (removals.length) {
    process.stderr.write(`✗ client/src/plugins/hostModules.json lost since ${from}: ${removals.join(', ')}.\n`
      + '  A plugin already published may need them: the list only grows.\n');
    return 1;
  }
  let coreBefore = null;
  let sdkBefore = null;
  try { coreBefore = JSON.parse(git(['show', `${from}:${CORE_JSON}`])); } catch { coreBefore = null; }
  try { sdkBefore = sdkVersionOf(git(['show', `${from}:${SDK_VERSION_FILE}`])); } catch { sdkBefore = null; }
  const sdkAfter = sdkVersionOf(fs.readFileSync(path.join(ROOT, SDK_VERSION_FILE), 'utf8'));
  const added = baseArg ? new Set(addedFragments(from)) : new Set();
  const sdkRemovedFragment = declaresSdkRemoval([...added]);
  const coreLost = coreBefore && !sdkRemovedFragment
    ? coreRemovals(coreBefore, JSON.parse(fs.readFileSync(path.join(ROOT, CORE_JSON), 'utf8')), { sdkBefore, sdkAfter }) : [];
  if (coreLost.length) {
    process.stderr.write(`✗ ${CORE_JSON} lost since ${from}: ${coreLost.join(', ')}.\n`
      + '  A published plugin may call them: keep them, or say so in an `sdk--removed--<slug>.md` fragment (the release then asks\n'
      + '  you for the SDK major version).\n');
    return 1;
  }
  const coreUnlisted = coreBefore ? coreUnrecorded(coreBefore, JSON.parse(fs.readFileSync(path.join(ROOT, CORE_JSON), 'utf8')),
    JSON.parse(readOr('server/src/plugins/sdk/coreModuleHistory.json') || '{}'), { sdkBefore }) : [];
  if (coreUnlisted.length) {
    process.stderr.write(`✗ ${CORE_JSON} gained since ${from} without a line in coreModuleHistory.json: ${coreUnlisted.join(', ')}.\n`
      + '  Record each in coreModuleHistory.json under the version "next" (the release renames it to the SDK it ships in).\n');
    return 1;
  }
  const problems = [];
  // Rule 10: the release PR (it moves the core version) applies and deletes the fragments, so the whole PR gate is off.
  if (baseArg && !releaseTreeMoved(from)) {
    const everywhere = (list) => list.split('\n').filter(Boolean);
    const sdkFiles = everywhere(git(['diff', '--name-only', from, '--', 'server/src/plugins/sdk', 'client/src/plugins/sdk', HOST_JSON]))
      .filter((f) => countsForPackage(f) && f !== SDK_VERSION_FILE);
    // A locked connector is judged above; its files leaving git are no change to say.
    const connectorFiles = connectorLock ? [] : everywhere(git(['diff', '--name-only', from, '--', CONNECTOR_DIR]));
    const baseManifests = Object.fromEntries(pluginIds.map((id) => [id, manifestAt(from, id)]));
    const changes = [
      ...everywhere(git(['diff', '--name-status', '--no-renames', from])).map((l) => ({ status: l[0], path: l.split('\t')[1] })),
      ...everywhere(git(['ls-files', '--others', '--exclude-standard'])).map((file) => ({ status: 'A', path: file })),
    ];
    const deleted = changes.filter((c) => c.status === 'D' && c.path.startsWith(`${FRAGMENT_DIR}/`)).map(({ path: file }) => ({
      file: path.posix.basename(file), ...parseFragment({ file, content: showOr(from, file), pluginIds }),
    }));
    const prepared = preparedPlugins({
      changes, deleted, baseManifests, headManifests: shipped, sdkVersion: sdkAfter,
    });
    problems.push(...gateProblems({
      changedPlugins: ids.filter((id) => baseVersions[id] && !prepared.has(id)),
      sdkChanged: sdkFiles.length > 0,
      connectorChanged: connectorFiles.length > 0,
      addedFragments: fragments.filter((f) => added.has(`${FRAGMENT_DIR}/${f.file}`)),
      moved: movedFields({
        baseManifests: Object.fromEntries(pluginIds.map((id) => [id, prepared.has(id) || lock[id] ? null : baseManifests[id]])),
        headManifests: shipped, sdkBefore, sdkAfter,
        connectorBefore: connectorLock ? {} : connectorFields({ php: showOr(from, `${CONNECTOR_DIR}/guestflow-booking.php`), readme: showOr(from, `${CONNECTOR_DIR}/readme.txt`) }),
        connectorAfter: connectorLock ? {} : connectorFields({ php: readOr(`${CONNECTOR_DIR}/guestflow-booking.php`) || '', readme: readOr(`${CONNECTOR_DIR}/readme.txt`) || '' }),
      }),
    }));
  }
  if (problems.length) {
    problems.forEach((message) => process.stderr.write(`✗ ${message}\n`));
    process.stderr.write(`\nThe release sets every version from ${FRAGMENT_DIR}/ (specs/plugins/release-versions-from-fragments.md).\n`);
    return 1;
  }
  if (violations.length || undocumented.length) {
    for (const v of violations) process.stderr.write(`✗ ${v.id} changed since ${base} but is still ${v.version}, and has no ${FRAGMENT_DIR}/${v.id}--… fragment.\n`);
    for (const v of undocumented) process.stderr.write(`✗ ${v.id} ${v.version} has no changelog lines in its manifest.\n`);
    process.stderr.write(`\nA plugin that changed carries a fragment (${FRAGMENT_DIR}/README.md) or a version bumped by a pull request merged before the fragments.\n`);
    return 1;
  }
  process.stdout.write(`✓ ${ids.length} plugin(s) changed since ${from}; each is covered by a fragment or a version bumped before.\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
