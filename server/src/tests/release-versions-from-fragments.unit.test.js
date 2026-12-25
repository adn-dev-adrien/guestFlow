// specs/plugins/release-versions-from-fragments.md — a pull request says what it changed in a `versions.d/` fragment; the
// release decides every version (plugins, SDK, WordPress connector) from the categories. Pure decisions, no git, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (file) => import(pathToFileURL(path.join(ROOT, 'scripts', file)).href);
const PLUGINS = ['demo-a', 'demo-b'];
const fragment = (file, content = '- Une ligne.\n') => ({ file, content, pluginIds: PLUGINS });

test('rules 1-4, 12: a fragment names its component, category and French bullets', async () => {
  const { parseFragment } = await load('lib/versionFragments.mjs');
  const ok = parseFragment(fragment('demo-a--fixed--towel-stock.md', '- Le stock est lu.\n- Une seconde ligne\n  sur deux lignes.\n'));
  assert.deepEqual([ok.ok, ok.component, ok.kind, ok.category, ok.slug], [true, 'demo-a', 'plugin', 'fixed', 'towel-stock']);
  assert.deepEqual(ok.lines, ['Le stock est lu.', 'Une seconde ligne sur deux lignes.']);
  assert.equal(parseFragment(fragment('sdk--added--x.md', '- Added `ctx.foo`.')).kind, 'sdk');
  assert.equal(parseFragment(fragment('wordpress--changed--x.md')).kind, 'wordpress');
});

test('rule 12: an unknown plugin or category, an empty file, a heading or a loose line fails', async () => {
  const { parseFragment } = await load('lib/versionFragments.mjs');
  const bad = [
    fragment('ghost--fixed--x.md'),
    fragment('demo-a--tweaked--x.md'),
    fragment('demo-a-fixed.md'),
    fragment('demo-a--fixed--x.md', '\n'),
    fragment('demo-a--fixed--x.md', '# Title\n- a\n'),
    fragment('demo-a--fixed--x.md', 'a loose sentence\n'),
  ].map(parseFragment);
  bad.forEach((result) => assert.equal(result.ok, false, result.errors.join()));
  assert.match(bad[0].errors[0], /neither a plugin/);
});

test('rule 13: the level of a category, per kind of component', async () => {
  const { levelOf } = await load('lib/versionFragments.mjs');
  const table = (kind) => ['added', 'changed', 'fixed', 'removed'].map((c) => levelOf(kind, c));
  assert.deepEqual(table('plugin'), ['minor', 'minor', 'patch', 'minor']);
  assert.deepEqual(table('wordpress'), ['minor', 'minor', 'patch', 'minor']);
  assert.deepEqual(table('sdk'), ['minor', 'major', 'patch', 'major']);
});

test('rule 13: several fragments for one component, the strongest level wins', async () => {
  const { strongest, decideVersion } = await load('lib/versionFragments.mjs');
  assert.equal(strongest(['patch', 'minor', 'patch']), 'minor');
  assert.equal(strongest([]), null);
  const d = decideVersion({ kind: 'plugin', previous: '1.4.0', current: '1.4.0', levels: ['patch', 'minor'] });
  assert.deepEqual([d.level, d.next, d.action], ['minor', '1.5.0', 'bump']);
});

test('rule 14: the new version is the previous tag’s version plus the level, patch resets nothing it should not', async () => {
  const { decideVersion } = await load('lib/versionFragments.mjs');
  const at = (levels, previous = '1.4.9') => decideVersion({ kind: 'plugin', previous, current: previous, levels }).next;
  assert.equal(at(['patch']), '1.4.10');
  assert.equal(at(['minor']), '1.5.0');
  assert.equal(at([], '1.4.9'), '1.4.9');
});

test('rule 14, transition: a manifest already above the computed version keeps it, with no second bump', async () => {
  const { decideVersion } = await load('lib/versionFragments.mjs');
  const kept = decideVersion({ kind: 'plugin', previous: '1.17.0', current: '1.18.3', levels: ['minor'] });
  assert.deepEqual([kept.next, kept.action], ['1.18.3', 'keep']);
  const bumpedByAPr = decideVersion({ kind: 'plugin', previous: '1.5.2', current: '1.6.5', levels: [] });
  assert.deepEqual([bumpedByAPr.next, bumpedByAPr.action], ['1.6.5', 'keep']);
  const exact = decideVersion({ kind: 'plugin', previous: '1.0.0', current: '1.1.0', levels: ['minor'] });
  assert.deepEqual([exact.next, exact.action], ['1.1.0', 'bump']);
});

test('rule 13: an SDK changed or removed stops the release; only an explicit major goes on', async () => {
  const { decideVersion } = await load('lib/versionFragments.mjs');
  const stop = decideVersion({ kind: 'sdk', previous: '2.90.0', current: '2.90.0', levels: ['major', 'minor'] });
  assert.match(stop.stop, /SDK major/);
  assert.match(stop.stop, /--sdk-version 3\.0\.0/);
  const go = decideVersion({ kind: 'sdk', previous: '2.90.0', current: '2.90.0', levels: ['major'], override: '3.0.0' });
  assert.deepEqual([go.stop, go.next], [null, '3.0.0']);
  const low = decideVersion({ kind: 'sdk', previous: '2.90.0', current: '2.90.0', levels: ['major'], override: '2.91.0' });
  assert.match(low.stop, /below/);
  const minor = decideVersion({ kind: 'sdk', previous: '2.90.0', current: '2.90.0', levels: ['minor'] });
  assert.deepEqual([minor.stop, minor.next], [null, '2.91.0']);
});

test('rule 15: a bumped plugin declares the new SDK floor and ends its entry with the SDK line', async () => {
  const { applyToManifest } = await load('lib/versionFragments.mjs');
  const manifest = { id: 'demo-a', version: '1.4.0', sdk: '^2.80.0', changelog: { '1.4.0': ['Old.', 'Demande le SDK 2.80.0 de GuestFlow.'] } };
  const out = applyToManifest(manifest, { version: '1.5.0', sdkVersion: '2.91.0', lines: ['Alerte de manque.'] });
  assert.equal(out.version, '1.5.0');
  assert.equal(out.sdk, '^2.91.0');
  assert.deepEqual(out.changelog['1.5.0'], ['Alerte de manque.', 'Demande le SDK 2.91.0 de GuestFlow.']);
  assert.deepEqual(out.changelog['1.4.0'], manifest.changelog['1.4.0']);
  const kept = applyToManifest({ ...out, version: '1.5.0' }, { version: '1.5.0', sdkVersion: '2.92.0', lines: ['Autre ligne.'] });
  assert.deepEqual(kept.changelog['1.5.0'], ['Alerte de manque.', 'Autre ligne.', 'Demande le SDK 2.92.0 de GuestFlow.']);
});

const PHP = " * Version:           1.38.0\n * Requires at least: 6.4\ndefine('GF_BOOKING_VERSION', '1.38.0');\n";
const README = 'Stable tag: 1.38.0\n\n== Changelog ==\n\n= 1.38.0 =\n* Ancienne.\n\n= 1.37.0 =\n* Plus ancienne.\n';

test('rule 15bis: the connector gets its three version places and a readme entry', async () => {
  const { applyToConnector, connectorFields } = await load('lib/versionFragments.mjs');
  const out = applyToConnector({ php: PHP, readme: README, version: '1.39.0', lines: ['Une ligne.', 'Une autre.'] });
  const fields = connectorFields(out);
  assert.deepEqual([fields.header, fields.constant, fields.stable], ['1.39.0', '1.39.0', '1.39.0']);
  assert.match(out.readme, /== Changelog ==\n\n= 1\.39\.0 =\n\* Une ligne\.\n\* Une autre\.\n\n= 1\.38\.0 =/);
  const kept = applyToConnector({ php: PHP, readme: README, version: '1.38.0', lines: ['Nouvelle.'] });
  assert.match(kept.readme, /= 1\.38\.0 =\n\* Nouvelle\.\n\* Ancienne\./);
  assert.equal((kept.readme.match(/= 1\.38\.0 =/g) || []).length, 1);
  assert.throws(() => applyToConnector({ php: 'nothing', readme: README, version: '1.39.0', lines: ['x'] }), /no longer match/);
});

test('rule 16: "next" in coreModuleHistory.json takes the new SDK version, merged into an entry that exists', async () => {
  const { renameNext } = await load('lib/versionFragments.mjs');
  const history = { added: [
    { version: '2.89.0', modules: [], names: { a: ['x'] } },
    { version: '2.91.0', modules: ['m1'], names: {} },
    { version: 'next', modules: ['m2'], names: { a: ['y'] } },
  ] };
  const out = renameNext(history, '2.91.0');
  assert.deepEqual(out.added.map((e) => e.version), ['2.89.0', '2.91.0']);
  assert.deepEqual(out.added[1], { version: '2.91.0', modules: ['m1', 'm2'], names: { a: ['y'] } });
  const fresh = renameNext({ added: [{ version: '2.89.0', modules: [], names: {} }, { version: 'next', modules: ['m'], names: {} }] }, '2.90.0');
  assert.deepEqual(fresh.added.map((e) => e.version), ['2.89.0', '2.90.0']);
  assert.equal(renameNext(history.added[0] && { added: [history.added[0]] }, '2.90.0').added.length, 1);
});

test('rules 2ter, 19: one plan for the whole release; versions already bumped stay as they are and nothing else moves', async () => {
  const { buildPlan, formatPlan } = await load('apply-version-fragments.mjs');
  // the core keeps deriving its version from the changelog.d categories (rule 2ter)
  const plan = buildPlan({
    core: '4.30.0', sdk: { previous: '2.79.0', current: '2.90.0' }, wordpress: { previous: '1.36.0', current: '1.38.0' },
    plugins: { 'demo-a': { previous: '1.4.0', current: '1.4.4' }, 'demo-b': { previous: '1.0.0', current: '1.0.0' } },
    fragments: [], coreCategories: ['added', 'fixed'],
  });
  const next = Object.fromEntries(plan.components.map((c) => [c.id, c.next]));
  assert.deepEqual(next, { core: '4.31.0', sdk: '2.90.0', 'demo-a': '1.4.4', 'demo-b': '1.0.0', wordpress: '1.38.0' });
  assert.deepEqual(plan.stops, []);
  assert.match(formatPlan(plan, 'v4.30.0'), /nothing is bumped by the release/);
});

test('rule 19: the plan bumps what has fragments, from the previous tag, the SDK first', async () => {
  const { buildPlan, parseFragment } = await load('apply-version-fragments.mjs');
  const fragments = [
    parseFragment(fragment('demo-a--fixed--a.md')), parseFragment(fragment('demo-a--added--b.md')),
    parseFragment(fragment('sdk--added--c.md', '- Added x.')), parseFragment(fragment('wordpress--fixed--d.md')),
  ];
  const plan = buildPlan({
    core: '4.30.0', sdk: { previous: '2.90.0', current: '2.90.0' }, wordpress: { previous: '1.38.0', current: '1.38.0' },
    plugins: { 'demo-a': { previous: '1.4.0', current: '1.4.0' }, 'demo-b': { previous: '1.0.0', current: '1.0.0' } },
    fragments, coreCategories: ['fixed'],
  });
  const by = Object.fromEntries(plan.components.map((c) => [c.id, [c.next, c.level, c.fragments]]));
  assert.deepEqual(by, { core: ['4.30.1', 'patch', 1], sdk: ['2.91.0', 'minor', 1], 'demo-a': ['1.5.0', 'minor', 2], 'demo-b': ['1.0.0', null, 0], wordpress: ['1.38.1', 'patch', 1] });
});

test('rules 2, 2bis, 8, 9: a changed plugin, the SDK or the connector without a fragment of the branch fails, naming the file to create', async () => {
  const { gateProblems } = await load('check-plugin-versions.mjs');
  const { parseFragment } = await load('lib/versionFragments.mjs');
  const added = [parseFragment(fragment('demo-a--fixed--a.md'))];
  const none = { changedPlugins: ['demo-a', 'demo-b'], sdkChanged: true, connectorChanged: true, addedFragments: added, moved: [] };
  const out = gateProblems(none);
  assert.equal(out.length, 3);
  assert.match(out[0], /^demo-b changed .*versions\.d\/demo-b--<added\|changed\|fixed\|removed>--<branch-slug>\.md/);
  assert.match(out[1], /SDK changed .*versions\.d\/sdk--/);
  assert.match(out[2], /WordPress connector changed .*versions\.d\/wordpress--/);
  assert.deepEqual(gateProblems({ ...none, addedFragments: [...added, ...['demo-b--fixed--b.md', 'sdk--added--c.md', 'wordpress--fixed--d.md'].map((f) => parseFragment(fragment(f)))] }), []);
  assert.deepEqual(gateProblems({ ...none, changedPlugins: [], sdkChanged: false, connectorChanged: false }), []);
});

test('rules 5, 10: a version field moved in the branch fails; the release PR is exempt', async () => {
  const { gateProblems, movedFields } = await load('check-plugin-versions.mjs');
  const { connectorFields } = await load('lib/versionFragments.mjs');
  const before = connectorFields({ php: PHP, readme: README });
  const input = {
    baseManifests: { 'demo-a': { version: '1.0.0', sdk: '^2.0.0', changelog: { '1.0.0': ['a'] } }, fresh: null },
    headManifests: { 'demo-a': { version: '1.0.1', sdk: '^2.0.0', changelog: { '1.0.0': ['a'] } }, fresh: { version: '1.0.0' } },
    sdkBefore: '2.90.0', sdkAfter: '2.91.0', connectorBefore: before, connectorAfter: connectorFields({ php: PHP.replace(/1\.38\.0/g, '1.39.0'), readme: README }),
  };
  const moved = movedFields(input);
  assert.deepEqual(moved.map((m) => m.split(' ')[0]), ['demo-a:', 'SDK_VERSION', 'WordPress', 'WordPress']);
  assert.match(moved[0], /version of its manifest moved/);
  const out = gateProblems({ changedPlugins: [], sdkChanged: false, connectorChanged: false, addedFragments: [], moved });
  assert.equal(out.length, 4);
  assert.match(out[0], /only the release moves a version/);
  assert.deepEqual(movedFields({ ...input, headManifests: input.baseManifests, sdkAfter: '2.90.0', connectorAfter: before }), []);
});

test('rule 11: an sdk--removed fragment of the branch stands for the SDK major bump', async () => {
  const { coreRemovals } = await load('check-plugin-versions.mjs');
  const { declaresSdkRemoval } = await load('lib/versionFragments.mjs');
  assert.equal(declaresSdkRemoval(['versions.d/sdk--removed--drop-x.md']), true);
  assert.equal(declaresSdkRemoval(['versions.d/sdk--added--x.md', 'versions.d/demo-a--removed--sdk.md']), false);
  assert.deepEqual(coreRemovals({ m: ['a', 'b'] }, { m: ['a'] }, { sdkBefore: '2.1.0', sdkAfter: '2.1.0' }), ['m#b']);
});

test('rules 6, 12: "next" counts as recorded in the history; a fragment folder is read and judged as a whole', async () => {
  const { coreUnrecorded, readFragments } = await load('check-plugin-versions.mjs');
  const history = { added: [{ version: 'next', modules: ['fresh'], names: { m: ['x'] } }] };
  assert.deepEqual(coreUnrecorded({ m: ['a'] }, { m: ['a', 'x'], fresh: ['f'] }, history, { sdkBefore: '2.90.0' }), []);
  assert.deepEqual(coreUnrecorded({ m: ['a'] }, { m: ['a', 'y'] }, history, { sdkBefore: '2.90.0' }), ['m#y']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'versions-d-'));
  try {
    fs.mkdirSync(path.join(dir, 'versions.d'));
    fs.writeFileSync(path.join(dir, 'versions.d', 'README.md'), '# not a fragment\n');
    fs.writeFileSync(path.join(dir, 'versions.d', 'demo-a--fixed--a.md'), '- Ok.\n');
    fs.writeFileSync(path.join(dir, 'versions.d', 'gone--fixed--b.md'), '- Plugin deleted since.\n');
    const read = readFragments(['demo-a'], dir);
    assert.deepEqual(read.map((f) => [f.file, f.ok]), [['demo-a--fixed--a.md', true], ['gone--fixed--b.md', false]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 7: the English `plugin:<id>` bullet of changelog.d still names its plugin in the core section', async () => {
  const { extractPluginLines } = await load('build-changelog.mjs');
  assert.deepEqual(extractPluginLines({ fixed: ['- plugin:demo-a The stock is read.'] }).byKey.fixed, ['- **Plugin `demo-a`** — The stock is read.']);
});

// A scratch repository tagged v1.0.0, then one commit of changes: the scripts run on it through GF_REPO_ROOT.
function scratchRepo({ changePlugin = false, fragments = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'versions-release-'));
  const put = (file, content) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), content); };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  put('package.json', '{ "name": "x", "version": "1.0.0" }\n');
  put('server/src/plugins/demo-a/manifest.json', `${JSON.stringify({ id: 'demo-a', version: '1.4.0', guestflow: '>=1.0.0', sdk: '^2.90.0', changelog: { '1.4.0': ['Ancienne.', 'Demande le SDK 2.90.0 de GuestFlow.'] } }, null, 2)}\n`);
  put('server/src/plugins/demo-a/index.js', 'module.exports = {};\n');
  put('server/src/plugins/sdk/version.js', "const SDK_VERSION = '2.90.0';\nmodule.exports = { SDK_VERSION };\n");
  put('server/src/plugins/sdk/coreModules.json', '{}\n');
  put('client/src/plugins/hostModules.json', '{}\n');
  put('server/src/plugins/sdk/coreModuleHistory.json', `${JSON.stringify({ baseline: { version: '2.0.0', modules: [] }, added: [{ version: 'next', modules: ['m'], names: {} }] }, null, 2)}\n`);
  put('integrations/wordpress/guestflow-booking/guestflow-booking.php', PHP);
  put('integrations/wordpress/guestflow-booking/readme.txt', README);
  git('add', '.'); git('commit', '-q', '-m', 'base'); git('tag', 'v1.0.0');
  if (changePlugin) put('server/src/plugins/demo-a/index.js', 'module.exports = { changed: true };\n');
  put('changelog.d/added--x.md', '- A core change.\n');
  Object.entries(fragments).forEach(([name, content]) => put(`versions.d/${name}`, content));
  git('add', '.'); git('commit', '-q', '-m', 'changes');
  return dir;
}
const run = (script, dir, ...args) => spawnSync('node', [path.join(ROOT, 'scripts', script), ...args], { cwd: dir, env: { ...process.env, GF_REPO_ROOT: dir }, encoding: 'utf8' });

test('rules 13-17: --apply writes the SDK, the bumped plugin, the connector and "next", then deletes the fragments', () => {
  const dir = scratchRepo({ fragments: {
    'demo-a--fixed--a.md': '- Le stock est lu.\n',
    'demo-a--added--b.md': '- Une alerte.\n',
    'sdk--added--c.md': '- Added ctx.foo.\n',
    'wordpress--fixed--d.md': '- Un correctif.\n',
  } });
  try {
    const plan = run('apply-version-fragments.mjs', dir, '--plan');
    assert.equal(plan.status, 0, plan.stderr);
    assert.match(plan.stdout, /core\s+1\.0\.0 -> 1\.1\.0\s+minor/);
    assert.match(plan.stdout, /demo-a\s+1\.4\.0 -> 1\.5\.0\s+minor\s+2 fragment/);
    assert.match(plan.stdout, /sdk\s+2\.90\.0 -> 2\.91\.0/);
    assert.match(plan.stdout, /wordpress\s+1\.38\.0 -> 1\.38\.1\s+patch/);
    assert.ok(fs.existsSync(path.join(dir, 'versions.d', 'demo-a--fixed--a.md')), '--plan writes nothing');
    const applied = run('apply-version-fragments.mjs', dir, '--apply');
    assert.equal(applied.status, 0, applied.stderr);
    assert.match(applied.stdout, /^wrote server\/src\/plugins\/demo-a\/manifest\.json$/m, 'the written paths are printed (self-update-and-releases rule 59)');
    const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
    assert.match(read('server/src/plugins/sdk/version.js'), /SDK_VERSION = '2\.91\.0'/);
    const manifest = JSON.parse(read('server/src/plugins/demo-a/manifest.json'));
    assert.deepEqual([manifest.version, manifest.sdk], ['1.5.0', '^2.91.0']);
    assert.deepEqual(manifest.changelog['1.5.0'], ['Une alerte.', 'Le stock est lu.', 'Demande le SDK 2.91.0 de GuestFlow.']);
    assert.deepEqual(JSON.parse(read('server/src/plugins/sdk/coreModuleHistory.json')).added.map((e) => e.version), ['2.91.0']);
    assert.match(read('integrations/wordpress/guestflow-booking/guestflow-booking.php'), /GF_BOOKING_VERSION', '1\.38\.1'/);
    assert.match(read('integrations/wordpress/guestflow-booking/readme.txt'), /Stable tag: 1\.38\.1\n[\s\S]*= 1\.38\.1 =\n\* Un correctif\./);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'versions.d')), [], 'the applied fragments are deleted');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 13: an SDK `changed` fragment stops --apply before anything is written, until the major is given', () => {
  const dir = scratchRepo({ fragments: { 'sdk--changed--a.md': '- Changed ctx.foo.\n', 'demo-a--fixed--b.md': '- Un correctif.\n' } });
  try {
    const stopped = run('apply-version-fragments.mjs', dir, '--apply');
    assert.equal(stopped.status, 1);
    assert.match(stopped.stdout, /STOP — sdk: SDK major.*--sdk-version 3\.0\.0/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'server/src/plugins/demo-a/manifest.json'), 'utf8')).version, '1.4.0');
    const done = run('apply-version-fragments.mjs', dir, '--apply', '--sdk-version', '3.0.0');
    assert.equal(done.status, 0, done.stderr);
    assert.match(fs.readFileSync(path.join(dir, 'server/src/plugins/sdk/version.js'), 'utf8'), /'3\.0\.0'/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'server/src/plugins/demo-a/manifest.json'), 'utf8')).sdk, '^3.0.0');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 18: a plugin that changed since the tag with neither a fragment nor a new version stops the release', () => {
  const without = scratchRepo({ changePlugin: true });
  const covered = scratchRepo({ changePlugin: true, fragments: { 'demo-a--fixed--a.md': '- Un correctif.\n' } });
  try {
    const stopped = run('check-plugin-versions.mjs', without, '--core-version', '1.1.0');
    assert.equal(stopped.status, 1);
    assert.match(stopped.stderr, /demo-a changed since v1\.0\.0 but is still 1\.4\.0/);
    assert.equal(run('check-plugin-versions.mjs', covered, '--core-version', '1.1.0').status, 0);
  } finally { [without, covered].forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })); }
});

test('rules 8, 10, 12 on a branch: a changed plugin without its fragment, a moved version and a malformed fragment are refused', () => {
  const dir = scratchRepo({ changePlugin: true });
  try {
    const noFragment = run('check-plugin-versions.mjs', dir, '--base', 'v1.0.0');
    assert.equal(noFragment.status, 1);
    assert.match(noFragment.stderr, /demo-a changed but the branch adds no fragment: create versions\.d\/demo-a--/);
    fs.mkdirSync(path.join(dir, 'versions.d'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'versions.d', 'demo-a--fixed--a.md'), '- Un correctif.\n');
    const covered = run('check-plugin-versions.mjs', dir, '--base', 'v1.0.0');
    assert.equal(covered.status, 0, covered.stderr);
    const manifestFile = path.join(dir, 'server/src/plugins/demo-a/manifest.json');
    fs.writeFileSync(manifestFile, fs.readFileSync(manifestFile, 'utf8').replace('"1.4.0",', '"1.4.1",'));
    const moved = run('check-plugin-versions.mjs', dir, '--base', 'v1.0.0');
    assert.equal(moved.status, 1);
    assert.match(moved.stderr, /demo-a: version of its manifest moved in this branch/);
    fs.writeFileSync(path.join(dir, 'versions.d', 'demo-a--oops.md'), '- x\n');
    assert.match(run('check-plugin-versions.mjs', dir, '--base', 'v1.0.0').stderr, /the name must be/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the old per-PR bump is gone: no --bump, and the release skill runs the plan then the apply', () => {
  const checker = fs.readFileSync(path.join(ROOT, 'scripts', 'check-plugin-versions.mjs'), 'utf8');
  assert.doesNotMatch(checker, /'--bump'/);
  const skill = fs.readFileSync(path.join(ROOT, '.claude', 'skills', 'guestflow-release', 'SKILL.md'), 'utf8');
  assert.ok(skill.indexOf('apply-version-fragments.mjs --plan') > 0);
  assert.ok(skill.indexOf('apply-version-fragments.mjs --apply') > skill.indexOf('npm version X.Y.Z --no-git-tag-version'));
  assert.doesNotMatch(skill, /check-plugin-versions\.mjs --bump/);
});

test('rule 20: the release PR\'s allowed content names the versions the apply writes and the deleted fragments', () => {
  for (const file of ['.claude/skills/guestflow-release/SKILL.md', 'docs/agent/releases.md']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(text, /coreModuleHistory\.json/, file);
    assert.match(text, /versions\.d\//, file);
  }
});

test('rule 10: the release PR (apply + core version) passes the gate although it rewrites manifests and deletes fragments', () => {
  const dir = scratchRepo({ changePlugin: true, fragments: {
    'demo-a--fixed--a.md': '- Un correctif.\n', 'sdk--added--b.md': '- Added ctx.bar.\n', 'wordpress--fixed--c.md': '- Un correctif.\n',
  } });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe' });
  try {
    git('tag', 'fake-master');
    const applied = run('apply-version-fragments.mjs', dir, '--apply');
    assert.equal(applied.status, 0, applied.stderr);
    assert.match(applied.stdout, /SDK changes[\s\S]*- Added ctx\.bar\./, 'the plan lists the SDK bullets (rule 19)');
    fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "x", "version": "1.1.0" }\n');
    git('add', '-A'); git('commit', '-q', '-m', 'release');
    const gate = run('check-plugin-versions.mjs', dir, '--base', 'fake-master');
    assert.equal(gate.status, 0, gate.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 15: an SDK major bumps every plugin, those without a fragment with the SDK line only', () => {
  const dir = scratchRepo({ fragments: { 'sdk--removed--a.md': '- Removed ctx.old.\n' } });
  try {
    const done = run('apply-version-fragments.mjs', dir, '--apply', '--sdk-version', '3.0.0');
    assert.equal(done.status, 0, done.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'server/src/plugins/demo-a/manifest.json'), 'utf8'));
    assert.deepEqual([manifest.version, manifest.sdk], ['1.4.1', '^3.0.0']);
    assert.deepEqual(manifest.changelog['1.4.1'], ['Demande le SDK 3.0.0 de GuestFlow.']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 5 (review): a PR may raise a plugin\'s sdk floor to the current SDK, not its version', () => {
  const dir = scratchRepo({ changePlugin: true, fragments: { 'demo-a--changed--a.md': '- Nouveau calcul.\n' } });
  try {
    const manifestFile = path.join(dir, 'server/src/plugins/demo-a/manifest.json');
    const m = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    fs.writeFileSync(manifestFile, `${JSON.stringify({ ...m, sdk: '^2.80.0' }, null, 2)}\n`);
    const gate = run('check-plugin-versions.mjs', dir, '--base', 'v1.0.0');
    assert.equal(gate.status, 0, gate.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 19: a version asked for a component no fragment moves stops the plan', async () => {
  const { decideVersion } = await load('lib/versionFragments.mjs');
  const out = decideVersion({ kind: 'wordpress', previous: '1.38.0', current: '1.38.0', levels: [], override: '2.0.0' });
  assert.equal(out.next, '1.38.0');
  assert.match(out.stop, /no fragment asks for a new version/);
});

test('rule 19bis: --built spares a plugin whose package changed under its published version when it carries a fragment', () => {
  const dir = scratchRepo();
  const pack = (sub, contentHash) => {
    const stage = path.join(dir, `${sub}-stage`);
    fs.mkdirSync(stage, { recursive: true });
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({ id: 'demo-a', version: '1.4.0', contentHash }));
    execFileSync('tar', ['-czf', path.join(dir, sub, 'demo-a-1.4.0.tgz'), '-C', stage, 'manifest.json']);
  };
  try {
    pack('prev', 'aaa');
    pack('built', 'bbb');
    const refused = run('check-plugin-versions.mjs', dir, '--built', 'built', '--previous', 'prev');
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /demo-a 1\.4\.0: the package differs/);
    fs.mkdirSync(path.join(dir, 'versions.d'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'versions.d', 'demo-a--fixed--a.md'), '- Un correctif.\n');
    const spared = run('check-plugin-versions.mjs', dir, '--built', 'built', '--previous', 'prev');
    assert.equal(spared.status, 0, spared.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
