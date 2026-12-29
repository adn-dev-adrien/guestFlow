#!/usr/bin/env node
/**
 * The release sets every version it publishes, from the fragments of `versions.d/`
 * (specs/plugins/release-versions-from-fragments.md; fragment convention: versions.d/README.md).
 *
 *   node scripts/apply-version-fragments.mjs --plan
 *       one plan for the whole release (core, SDK, every plugin, the WordPress connector): old -> new, level, fragments.
 *       Writes nothing. Exit 1 when the user must decide (an SDK major) or a fragment is malformed (rule 19).
 *   node scripts/apply-version-fragments.mjs --apply [--sdk-version X.0.0] [--wordpress-version X.0.0]
 *       writes SDK_VERSION, the manifests of the plugins it bumps (`version`, `sdk`, `changelog`), the connector's three
 *       version places and readme entry, renames "next" in coreModuleHistory.json, deletes the fragments (rules 13-17).
 *       The core's three package.json stay with the release skill (npm version). A major is the user's call: it is only
 *       written with the explicit --sdk-version / --wordpress-version.
 *
 * The previous tag is the newest `v*` tag reachable from HEAD (as check-plugin-versions reads it). The decisions are pure
 * functions of scripts/lib/versionFragments.mjs, re-exported here for the unit suite.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROOT, SERVER_PLUGINS, SDK_VERSION_FILE, git, previousTag, manifestAt, sdkVersionOf, readFragments,
} from './check-plugin-versions.mjs';
import { CONNECTOR_DIR, lockOf, unitsOf } from './lib/pluginLockFiles.mjs';
import {
  FRAGMENT_DIR, SDK, WORDPRESS, decideVersion, levelOf, bumpVersion, coreLevel, groupFragments,
  applyToManifest, applyToConnector, renameNext, connectorFields, compareVersions,
} from './lib/versionFragments.mjs';

export * from './lib/versionFragments.mjs';

const HISTORY_FILE = 'server/src/plugins/sdk/coreModuleHistory.json';
const CHANGELOG_D = 'changelog.d';

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const showOr = (ref, file) => { try { return git(['show', `${ref}:${file}`]); } catch { return ''; } };
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** Rule 13 — the plan of the whole release. Pure: every input is passed in. → { components, stops } */
export function buildPlan({
  core, sdk, wordpress, plugins, fragments, coreCategories, overrides = {},
}) {
  const by = groupFragments(fragments);
  const levelsOf = (kind, component) => (by[component] || []).map((f) => levelOf(kind, f.category));
  const components = [];
  const coreDecided = coreLevel(coreCategories);
  components.push({
    id: 'core', kind: 'core', previous: core, current: core, level: coreDecided, fragments: coreCategories.length,
    next: coreDecided ? bumpVersion(core, coreDecided) : core, action: coreDecided ? 'bump' : 'none', stop: null,
  });
  const add = (id, kind, versions, override) => components.push({
    id, kind, fragments: (by[id] || []).length,
    ...decideVersion({ kind, previous: versions.previous, current: versions.current, levels: levelsOf(kind, id), override }),
  });
  add(SDK, 'sdk', sdk, overrides.sdk);
  // An SDK major refuses every plugin built against the old one: each plugin is bumped (a patch at least) and gets the
  // new floor, or `check-plugin-versions --core-version` would stop the release with no way out (rule 15).
  const sdkPlan = components[components.length - 1];
  const sdkMajor = Boolean(sdkPlan.previous && sdkPlan.next && sdkPlan.next.split('.')[0] !== sdkPlan.previous.split('.')[0]);
  Object.keys(plugins).sort().forEach((id) => {
    if (sdkMajor && !(by[id] || []).length) {
      components.push({ id, kind: 'plugin', fragments: 0, ...decideVersion({ kind: 'plugin', ...plugins[id], levels: ['patch'] }) });
    } else add(id, 'plugin', plugins[id]);
  });
  add(WORDPRESS, 'wordpress', wordpress, overrides.wordpress);
  const sdkNotes = (by[SDK] || []).flatMap((f) => f.lines);
  return { components, sdkNotes, stops: components.filter((c) => c.stop).map((c) => `${c.id}: ${c.stop}`) };
}

/** The plan as the text the skill shows. */
export function formatPlan(plan, tag) {
  const rows = plan.components.filter((c) => c.kind === 'core' || c.fragments || c.action === 'keep' || c.next !== c.previous);
  const lines = [`Release plan since ${tag || 'the start'}`];
  for (const c of rows) {
    const move = c.next === c.previous ? `${c.previous} (unchanged)` : `${c.previous || 'new'} -> ${c.next}`;
    const note = c.action === 'keep' ? 'kept: already bumped by a pull request' : c.action === 'new' ? 'first release' : '';
    lines.push(`  ${c.id.padEnd(24)} ${move.padEnd(26)} ${(c.level || '-').padEnd(6)} ${String(c.fragments).padStart(2)} fragment(s) ${note}`.trimEnd());
  }
  if (!plan.components.some((c) => c.kind !== 'core' && c.fragments)) lines.push('  no SDK, plugin or connector fragment: nothing is bumped by the release, versions already bumped stay as they are');
  if ((plan.sdkNotes || []).length) {
    lines.push('SDK changes (rule 4, for the release report):');
    plan.sdkNotes.forEach((note) => lines.push(`  - ${note}`));
  }
  plan.stops.forEach((s) => lines.push(`STOP — ${s}`));
  return lines.join('\n');
}

/**
 * The version a plugin's next one counts from: the previous release's, or a higher one published on its own since
 * (specs/plugins/plugin-repositories.md rule 7b — its tag `plugin-<id>-v<version>`, never reused).
 */
export function lastPublished(released, id, tags) {
  const prefix = `plugin-${id}-v`;
  return tags.filter((t) => t.startsWith(prefix) && /^\d+\.\d+\.\d+$/.test(t.slice(prefix.length))).map((t) => t.slice(prefix.length))
    .reduce((best, v) => (!best || compareVersions(v, best) > 0 ? v : best), released);
}

function gather(tag) {
  const pluginsDir = path.join(ROOT, SERVER_PLUGINS);
  const ids = fs.readdirSync(pluginsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(pluginsDir, d.name, 'manifest.json'))).map((d) => d.name);
  // A locked plugin is versioned in its own repository (plugin-repositories rule 12b): never bumped, and no fragment here.
  const lock = lockOf(ROOT);
  // The connector too once it is locked (specs/site/wordpress-connector-repository.md rule 2).
  const units = unitsOf(ROOT);
  const fragments = readFragments([...ids, ...Object.keys(lock)]).map((f) => (units[f.component]
    ? { ...f, ok: false, errors: [`${FRAGMENT_DIR}/${f.file}: ${f.component} lives in its own repository (${units[f.component].repo}): move the fragment to its ${FRAGMENT_DIR}/`] }
    : f));
  const publishedTags = git(['tag', '-l', 'plugin-*']).split('\n');
  const own = ids.filter((id) => !lock[id]);
  const plugins = Object.fromEntries(own.map((id) => [id, {
    previous: lastPublished((manifestAt(tag, id) || {}).version || null, id, publishedTags),
    current: JSON.parse(read(`${SERVER_PLUGINS}/${id}/manifest.json`)).version,
  }]));
  const sdk = { previous: sdkVersionOf(showOr(tag, SDK_VERSION_FILE)), current: sdkVersionOf(read(SDK_VERSION_FILE)) };
  const wordpress = {
    previous: connectorFields({ php: showOr(tag, `${CONNECTOR_DIR}/guestflow-booking.php`) }).header,
    current: connectorFields({ php: read(`${CONNECTOR_DIR}/guestflow-booking.php`) }).header,
  };
  const core = JSON.parse(showOr(tag, 'package.json') || read('package.json')).version;
  const coreCategories = fs.existsSync(path.join(ROOT, CHANGELOG_D))
    ? fs.readdirSync(path.join(ROOT, CHANGELOG_D)).map((f) => (/^(added|changed|fixed|removed|migration)--/.exec(f) || [])[1]).filter(Boolean) : [];
  return { ids: own, fragments, plugins, sdk, wordpress, core, coreCategories };
}

/** → the repo-relative paths it wrote (the release PR stages them) and the fragments it deleted. */
function apply(plan, { ids, fragments }) {
  const written = [];
  const write = (file, text) => { fs.writeFileSync(path.join(ROOT, file), text); written.push(file); };
  const by = groupFragments(fragments);
  const linesOf = (component) => (by[component] || []).flatMap((f) => f.lines);
  const sdk = plan.components.find((c) => c.id === SDK);
  if (sdk.next !== sdk.current) write(SDK_VERSION_FILE, read(SDK_VERSION_FILE).replace(/(SDK_VERSION\s*=\s*')[^']+(')/, `$1${sdk.next}$2`));
  const history = JSON.parse(read(HISTORY_FILE));
  const renamed = renameNext(history, sdk.next);
  if (renamed !== history) write(HISTORY_FILE, json(renamed));
  for (const id of ids) {
    const component = plan.components.find((c) => c.id === id);
    if (!(by[id] || []).length && !(component.action === 'bump' && component.next !== component.current)) continue;
    const file = `${SERVER_PLUGINS}/${id}/manifest.json`;
    write(file, json(applyToManifest(JSON.parse(read(file)), { version: component.next, sdkVersion: sdk.next, lines: linesOf(id) })));
  }
  if ((by[WORDPRESS] || []).length) {
    const connector = plan.components.find((c) => c.id === WORDPRESS);
    const phpFile = `${CONNECTOR_DIR}/guestflow-booking.php`;
    const readmeFile = `${CONNECTOR_DIR}/readme.txt`;
    const out = applyToConnector({ php: read(phpFile), readme: read(readmeFile), version: connector.next, lines: linesOf(WORDPRESS) });
    write(phpFile, out.php);
    write(readmeFile, out.readme);
  }
  for (const f of fragments) fs.unlinkSync(path.join(ROOT, FRAGMENT_DIR, f.file));
  return { written, deleted: fragments.map((f) => `${FRAGMENT_DIR}/${f.file}`) };
}

function main() {
  const args = process.argv.slice(2);
  const at = (flag) => { const i = args.indexOf(flag); return i === -1 ? null : args[i + 1]; };
  if (!args.includes('--plan') && !args.includes('--apply')) {
    process.stderr.write('usage: apply-version-fragments.mjs --plan | --apply [--sdk-version X.0.0] [--wordpress-version X.0.0]\n');
    return 2;
  }
  const tag = previousTag();
  if (!tag) { process.stderr.write('✗ no previous release tag to compute the versions from\n'); return 1; }
  const data = gather(tag);
  const bad = data.fragments.flatMap((f) => f.errors);
  if (bad.length) { bad.forEach((m) => process.stderr.write(`✗ ${m}\n`)); return 1; }
  const plan = buildPlan({
    core: data.core, sdk: data.sdk, wordpress: data.wordpress, plugins: data.plugins, fragments: data.fragments,
    coreCategories: data.coreCategories, overrides: { sdk: at('--sdk-version'), wordpress: at('--wordpress-version') },
  });
  process.stdout.write(`${formatPlan(plan, tag)}\n`);
  if (plan.stops.length) return 1;
  if (args.includes('--apply')) {
    const { written, deleted } = apply(plan, data);
    written.forEach((f) => process.stdout.write(`wrote ${f}\n`));
    process.stdout.write(`✓ versions written (${written.length} file(s)), ${deleted.length} fragment(s) deleted\n`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
