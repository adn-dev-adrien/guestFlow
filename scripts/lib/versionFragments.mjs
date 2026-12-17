/**
 * Pure decisions of the release's version mechanism (specs/plugins/release-versions-from-fragments.md): what a fragment of
 * `versions.d/` says, the level each category asks for, the version a component gets. No file, no git: the callers
 * (`scripts/apply-version-fragments.mjs`, `scripts/check-plugin-versions.mjs`) read the repository and write the result.
 */

export const FRAGMENT_DIR = 'versions.d';
export const SDK = 'sdk';
export const WORDPRESS = 'wordpress';
export const CATEGORIES = ['added', 'changed', 'fixed', 'removed'];
export const SDK_LINE = (sdkVersion) => `Demande le SDK ${sdkVersion} de GuestFlow.`;
const SDK_LINE_RE = /^Demande le SDK \d+\.\d+\.\d+ de GuestFlow\.$/;

const NAME = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)--(added|changed|fixed|removed)--([a-z0-9][a-z0-9._-]*)\.md$/;

/** The path of the fragment the gate asks a pull request to create. */
export const fragmentHint = (component, slug = '<branch-slug>', category = '<added|changed|fixed|removed>') =>
  `versions.d/${component}--${category}--${slug}.md`;

/** 'plugin' | 'sdk' | 'wordpress' | null (unknown component). */
export function kindOf(component, pluginIds) {
  if (component === SDK) return 'sdk';
  if (component === WORDPRESS) return 'wordpress';
  return pluginIds.includes(component) ? 'plugin' : null;
}

/**
 * Rules 3, 4, 12 — one fragment. → { ok, errors, component, kind, category, slug, lines }.
 * `lines`: the bullets without their `- `; an indented line continues the bullet above it.
 */
export function parseFragment({ file, content, pluginIds }) {
  const name = String(file).split('/').pop();
  const m = NAME.exec(name);
  const errors = [];
  if (!m) {
    return { ok: false, errors: [`${file}: the name must be <component>--<added|changed|fixed|removed>--<slug>.md`], lines: [] };
  }
  const [, component, category, slug] = m;
  const kind = kindOf(component, pluginIds);
  if (!kind) errors.push(`${file}: "${component}" is neither a plugin, "${SDK}" nor "${WORDPRESS}"`);
  const lines = [];
  for (const raw of String(content || '').split('\n')) {
    if (!raw.trim()) continue;
    if (/^\s*#/.test(raw)) { errors.push(`${file}: a fragment holds bullets only, no heading (${raw.trim()})`); continue; }
    if (/^- /.test(raw)) lines.push(raw.slice(2).trim());
    else if (/^\s+\S/.test(raw) && lines.length) lines[lines.length - 1] += ` ${raw.trim()}`;
    else errors.push(`${file}: every line must be a "- " bullet (${raw.trim().slice(0, 40)})`);
  }
  if (!lines.length && !errors.length) errors.push(`${file}: empty fragment`);
  return { ok: errors.length === 0, errors, component, kind, category, slug, lines };
}

const ORDER = { patch: 1, minor: 2, major: 3 };

/** Rule 13 — the level a category asks for, per kind of component. */
export function levelOf(kind, category) {
  if (kind === 'sdk') return category === 'fixed' ? 'patch' : category === 'added' ? 'minor' : 'major';
  return category === 'fixed' ? 'patch' : 'minor';
}

/** Several fragments for one component → the strongest level wins. null when there is none. */
export function strongest(levels) {
  return levels.reduce((best, level) => (!best || ORDER[level] > ORDER[best] ? level : best), null);
}

const triple = (v) => String(v).split('-')[0].split('.').map(Number);
export const compareVersions = (a, b) => {
  const x = triple(a); const y = triple(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

export function bumpVersion(version, level) {
  const m = String(version).match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error(`not a MAJOR.MINOR.PATCH version: ${version}`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * Rules 13, 14 — the version one component carries in the release.
 * `previous`: its version at the previous tag (null: no release yet); `current`: the one in the working tree;
 * `levels`: the levels of its fragments; `override`: a version the user asked for (a major).
 * → { previous, current, level, next, action, stop }
 *   action: 'bump' (new version from the tag), 'keep' (the tree already carries a higher one: kept, no second bump),
 *   'none' (no fragment, nothing moves), 'new' (first release: kept as is). `stop`: a message when the user must decide.
 */
export function decideVersion({ kind, previous, current, levels, override = null }) {
  const level = strongest(levels);
  if (!previous) return { previous, current, level, next: current, action: 'new', stop: null };
  if (!level) {
    const stop = override ? `${override} was asked but no fragment asks for a new version: drop the option or add the fragment` : null;
    return { previous, current, level, next: current, action: compareVersions(current, previous) > 0 ? 'keep' : 'none', stop };
  }
  let candidate = bumpVersion(previous, level);
  let stop = null;
  if (override) {
    if (compareVersions(override, candidate) < 0) {
      return { previous, current, level, next: current, action: 'bump', stop: `${override} is below the ${candidate} the fragments ask for` };
    }
    candidate = override;
  } else if (level === 'major' && kind === 'sdk') {
    stop = `SDK major: its fragments (changed or removed) refuse every published plugin — your decision. `
      + `To go on, run again with --sdk-version ${candidate}`;
  }
  const kept = compareVersions(current, candidate) > 0;
  return { previous, current, level, next: kept ? current : candidate, action: kept ? 'keep' : 'bump', stop };
}

/** Rule 15 — the manifest of a plugin the release bumps: version, SDK floor, changelog entry (fragment lines, then the SDK line). */
export function applyToManifest(manifest, { version, sdkVersion, lines }) {
  const existing = (manifest.changelog || {})[version] || [];
  const entry = [...existing.filter((line) => !SDK_LINE_RE.test(line)), ...lines.filter((line) => !existing.includes(line)), SDK_LINE(sdkVersion)];
  return { ...manifest, version, sdk: `^${sdkVersion}`, changelog: { ...(manifest.changelog || {}), [version]: entry } };
}

/** Rule 16 — `coreModuleHistory.json`: the "next" entries take the new SDK version (merged into an entry that exists). */
export function renameNext(history, sdkVersion) {
  const added = history.added || [];
  const pending = added.filter((entry) => entry.version === 'next');
  if (!pending.length) return history;
  const merged = { version: sdkVersion, modules: [], names: {} };
  for (const entry of [...added.filter((e) => e.version === sdkVersion), ...pending]) {
    merged.modules = [...new Set([...merged.modules, ...(entry.modules || [])])];
    for (const [module, names] of Object.entries(entry.names || {})) {
      merged.names[module] = [...new Set([...(merged.names[module] || []), ...names])];
    }
  }
  const rest = added.filter((e) => e.version !== 'next' && e.version !== sdkVersion);
  const after = rest.findIndex((e) => compareVersions(e.version, sdkVersion) > 0);
  rest.splice(after === -1 ? rest.length : after, 0, merged);
  return { ...history, added: rest };
}

const HEADER_VERSION = /^(\s*\*\s*Version:\s*)\d+\.\d+\.\d+/m;
const CONSTANT_VERSION = /(define\('GF_BOOKING_VERSION',\s*')\d+\.\d+\.\d+('\))/;
const STABLE_TAG = /^(Stable tag:\s*)\d+\.\d+\.\d+/m;

/** Rule 15bis — the connector's three version places and its readme entry. → { php, readme } */
export function applyToConnector({ php, readme, version, lines }) {
  if (!HEADER_VERSION.test(php) || !CONSTANT_VERSION.test(php) || !STABLE_TAG.test(readme) || !/^== Changelog ==\s*$/m.test(readme)) {
    throw new Error('the connector files no longer match the shapes this script writes (Version:, GF_BOOKING_VERSION, Stable tag, == Changelog ==)');
  }
  const heading = `= ${version} =`;
  const stars = lines.map((line) => `* ${line}`).join('\n');
  const at = readme.split('\n').indexOf(heading);
  let nextReadme;
  if (at === -1) nextReadme = readme.replace(/^(== Changelog ==\s*\n\n)/m, `$1${heading}\n${stars}\n\n`);
  else { // the version is already there (kept, rule 14): the fragments' lines go under its heading
    const rows = readme.split('\n');
    rows.splice(at + 1, 0, ...stars.split('\n'));
    nextReadme = rows.join('\n');
  }
  return {
    php: php.replace(HEADER_VERSION, `$1${version}`).replace(CONSTANT_VERSION, `$1${version}$2`),
    readme: nextReadme.replace(STABLE_TAG, `$1${version}`),
  };
}

/** The connector's versions out of its two files, for the gate: { header, constant, stable, changelog }. */
export function connectorFields({ php = '', readme = '' }) {
  return {
    header: (/^\s*\*\s*Version:\s*(\d+\.\d+\.\d+)/m.exec(php) || [])[1] || null,
    constant: (/define\('GF_BOOKING_VERSION',\s*'(\d+\.\d+\.\d+)'\)/.exec(php) || [])[1] || null,
    stable: (/^Stable tag:\s*(\d+\.\d+\.\d+)/m.exec(readme) || [])[1] || null,
    changelog: (/^== Changelog ==\s*\n([\s\S]*?)(?=\n== |$)/m.exec(readme) || [])[1] || '',
  };
}

/** Groups parsed fragments by component. → { <component>: [fragment] } */
export function groupFragments(fragments) {
  const out = {};
  for (const fragment of fragments) (out[fragment.component] ||= []).push(fragment);
  return out;
}

/** Core level from the `changelog.d/` categories, as the release skill derives it (step 1). → 'minor' | 'patch' | null */
export function coreLevel(categories) {
  if (!categories.length) return null;
  return categories.every((category) => category === 'fixed') ? 'patch' : 'minor';
}

/** Rule 11 — whether the branch's fragments (their paths) say the SDK removes something. */
export const declaresSdkRemoval = (files) => files.some((file) => String(file).split('/').pop().startsWith(`${SDK}--removed--`));
