// specs/plugins/plugins-phase-4-registry.md rule 64 (added 2026-12-10, loop 2 round 4 plugins-misc-e1) — a plugin's changelog says each thing once.
// The update dialog lists every entry between the installed version and the new one, so a line repeated in two entries is read twice, and a copy of
// an older line can praise what a newer entry removed. Union merges of master into the integration branch put such copies back twice (guest-app
// 1.23.8, hourly-resources 1.37.1): nothing refused them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { skipWithoutAnyPlugin } = require('../plugins/sdk/testing');

const ROOT = path.join(__dirname, '..', '..', '..');
const PLUGINS = path.join(ROOT, 'server', 'src', 'plugins');
const manifestOf = (id) => JSON.parse(fs.readFileSync(path.join(PLUGINS, id, 'manifest.json'), 'utf8'));
// plugin-repositories rule 12b — a locked plugin's changelog is written and checked in its own repository.
const LOCKED = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'plugins.lock.json'), 'utf8')).plugins;
const ids = () => fs.readdirSync(PLUGINS).filter((d) => !LOCKED[d] && fs.existsSync(path.join(PLUGINS, d, 'manifest.json')));
// The SDK line of an entry — « Demande le SDK 2.56.0 de GuestFlow. », and the older « Compatible avec … (SDK 2.31). » — repeats from entry to entry by design.
const SDK_LINE = /^(?:Demande le SDK|Compatible avec)\b[^.]*(?:\.\d+)*[^.]*\.$/;
const PREFIX = 90;

// The three repeats published before the rule; their entries cannot be edited any more.
const PUBLISHED_REPEATS = {
  'accounting-export': ['1.2.2', '1.2.3', '1.2.4'],
  'guest-app': ['1.1.1', '1.1.2', '1.2.0'],
  sas: ['1.2.0', '1.3.0'],
};
const version = (v) => v.split('.').map(Number);
const newer = (a, b) => { const x = version(a); const y = version(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

/** → ['<line> (<v1>, <v2>)'] — every non-SDK line said by two entries of the changelog, the published repeats left out. */
function repeatedLines(id, changelog) {
  const seen = new Map();
  for (const [v, lines] of Object.entries(changelog)) {
    for (const line of lines) {
      if (SDK_LINE.test(line)) continue;
      if (!seen.has(line)) seen.set(line, []);
      seen.get(line).push(v);
    }
  }
  const allowed = new Set(PUBLISHED_REPEATS[id] || []);
  return [...seen].filter(([, vs]) => vs.length > 1 && !vs.every((v) => allowed.has(v))).map(([line, vs]) => `${id}: ${line.slice(0, 70)}… (${vs.join(', ')})`);
}

/** → the versions of the changelog newer than the manifest of the last tag; every one when the plugin is new since. */
function unpublishedVersions(id, changelog) {
  let tagged;
  try {
    const tag = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    try {
      tagged = JSON.parse(execFileSync('git', ['show', `${tag}:${path.relative(ROOT, path.join(PLUGINS, id, 'manifest.json')).split(path.sep).join('/')}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).version;
    } catch { return Object.keys(changelog); }
  } catch { return null; }
  return Object.keys(changelog).filter((v) => newer(v, tagged) > 0);
}

/** → the lines of the entries that share their first 90 characters. */
function sharedStarts(id, changelog, versions) {
  const starts = new Map();
  for (const v of versions) {
    for (const line of changelog[v]) {
      if (SDK_LINE.test(line)) continue;
      const key = line.slice(0, PREFIX);
      if (!starts.has(key)) starts.set(key, []);
      starts.get(key).push(v);
    }
  }
  return [...starts].filter(([, vs]) => vs.length > 1).map(([key, vs]) => `${id}: ${key}… (${vs.join(', ')})`);
}

test('rule 64: no manifest says a line (but the SDK one) in two of its entries', { skip: skipWithoutAnyPlugin() }, () => {
  assert.ok(ids().length >= 1, "the scan reads the manifests that are shipped (a removal cell has fewer)");
  assert.deepEqual(ids().flatMap((id) => repeatedLines(id, manifestOf(id).changelog)), []);
});

test('rule 64: no two lines of the entries newer than the last tag open the same way', () => {
  const clash = ids().flatMap((id) => {
    const changelog = manifestOf(id).changelog;
    const versions = unpublishedVersions(id, changelog);
    return versions ? sharedStarts(id, changelog, versions) : [];
  });
  assert.deepEqual(clash, []);
});

test('rule 64: the reader sees a repeated line, a shared start, and leaves the SDK line and the published repeats alone', () => {
  const sdk = 'Demande le SDK 2.56.0 de GuestFlow.';
  assert.equal(repeatedLines('x', { '1.0.0': ['A.', sdk], '1.0.1': ['A.', sdk] }).length, 1);
  assert.deepEqual(repeatedLines('x', { '1.0.0': ['A.', sdk], '1.0.1': ['B.', sdk] }), []);
  assert.deepEqual(repeatedLines('sas', { '1.2.0': ['A.'], '1.3.0': ['A.'] }), [], 'a published repeat');
  assert.equal(repeatedLines('sas', { '1.2.0': ['A.'], '1.3.0': ['A.'], '1.4.0': ['A.'] }).length, 1, 'a new copy of it is not');
  const long = 'x'.repeat(95);
  assert.equal(sharedStarts('x', { '1.0.0': [`${long}a`], '1.0.1': [`${long}b`] }, ['1.0.0', '1.0.1']).length, 1);
  assert.deepEqual(sharedStarts('x', { '1.0.0': [`${long}a`], '1.0.1': [`${long}b`] }, ['1.0.1']), []);
});
