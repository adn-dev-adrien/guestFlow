#!/usr/bin/env node
/**
 * Publishes one plugin version to the registry (specs/plugins/plugin-repositories.md rules 1-4, 5b, 6, 7b): a plugin still in
 * this repository from it, a plugin of `plugins.lock.json` from a clone of its own repository (`--repo <clone>`, on prepare,
 * check and publish; publish then writes its version, commit and SHA-256 in the lock; the entry joins the next release PR).
 *
 *   node scripts/publish-plugin.mjs keygen <key-file>                     the registry's key; prints the public half
 *   node scripts/publish-plugin.mjs prepare <id>                          applies the plugin's fragments to its manifest
 *                                                                         (commit that alone, in its own pull request)
 *   node scripts/publish-plugin.mjs check <id>                            builds it and tests it in the released GuestFlow
 *                                                                         and in this tree; writes nothing on GitHub
 *   node scripts/publish-plugin.mjs publish <id> --key <file> [--dry-run] release `plugin-<id>-v<version>`, signed index
 *                                           [--sdk-reviewed]              needed while the SDK has unreleased changes
 *                                           [--core-ref <branch>]         with --repo: the GuestFlow branch, master by default
 *   node scripts/publish-plugin.mjs withdraw <id> <version> --key <file>  removes the entry; the asset stays
 *
 * `<id>` may be `wordpress`, the site's connector (specs/site/wordpress-connector-repository.md rule 2): prepare, check and
 * publish with `--repo <clone>` of guestflow-wordpress; publish also takes `--release-key <file>`, which signs its
 * `SHA256SUMS`, and releases `v<version>` in that repository.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  decideVersion, levelOf, applyToManifest, applyToConnector, connectorFields, compareVersions, SDK,
} from './apply-version-fragments.mjs';
import {
  readFragments, coreRangeViolations, sdkVersionOf, SERVER_PLUGINS, SDK_VERSION_FILE,
} from './check-plugin-versions.mjs';
import {
  findDateBombs, dropKnownLines as dropKnownDates, dropRewrittenDateLines, localToday,
} from './check-test-dates.mjs';
import { parseDiff, dropKnownLines as dropKnownProbes, judgeAddedLine, readTables } from './check-schema-probes.mjs';
import { fetchPlugins } from './fetch-plugins.mjs';
import {
  CONNECTOR, CONNECTOR_DIR, partsOf, targetsOf, unitsOf,
} from './lib/pluginLockFiles.mjs';
import { buildPackage, pluginWebApps, missingHostExports } from './build-plugin-packages.mjs';
import { previousRelease, publishedReleases } from './previous-release.mjs';
import { generateKeyFile, publicKeyOf } from './lib/ed25519Key.mjs';
import {
  REPOSITORY, REGISTRY_BRANCH, REGISTRY_PUBLIC_KEY, releaseTag, readIndex,
} from './lib/pluginRegistry.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST_JSON = 'client/src/plugins/hostModules.json';

// The environment as the command was given it: building the client sets NODE_ENV=production in this process, under which
// `npm ci` skips the test runners and React has no `act`.
const ENV = { ...process.env };

const run = (cmd, args, { cwd = ROOT, input, inherit = false } = {}) => execFileSync(cmd, args, {
  cwd, input, env: ENV, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  stdio: inherit ? 'inherit' : ['pipe', 'pipe', 'pipe'],
});

/** Every outside effect of the commands, replaced by the unit suite. */
export const defaults = () => ({
  root: ROOT,
  run,
  fetchImpl: fetch,
  publicKey: REGISTRY_PUBLIC_KEY,
  releaseTag: () => previousRelease(null, publishedReleases()),
  build: buildPackage,
  hostExports: undefined,
  urlOf: undefined,
  now: () => new Date(),
  log: (line) => process.stdout.write(`${line}\n`),
});

const manifestFile = (root, id) => path.join(root, SERVER_PLUGINS, id || '', 'manifest.json');

function manifestOf(root, id) {
  if (!/^[a-z][a-z0-9-]*$/.test(id || '') || !fs.existsSync(manifestFile(root, id))) throw new Error(`unknown plugin: ${id}`);
  return JSON.parse(fs.readFileSync(manifestFile(root, id), 'utf8'));
}

/** The connector's two versioned files under `dir`, a clone of its repository. */
const connectorFile = (dir, name) => path.join(dir, path.basename(CONNECTOR_DIR), name);
const connectorVersion = (dir) => connectorFields({ php: fs.readFileSync(connectorFile(dir, 'guestflow-booking.php'), 'utf8') }).header;

/** Rule 5b — the lock entry of a moved plugin, whose clone `repo` is; null for a plugin still in this repository. */
function lockedPlugin(root, id, repo) {
  const locked = unitsOf(root)[id];
  if (!locked) {
    if (repo) throw new Error(`${id} still lives in this repository: drop --repo`);
    return null;
  }
  if (!repo) throw new Error(`${id} lives in its own repository (${locked.repo}): --repo <clone> is required`);
  if (id === CONNECTOR) {
    if (!fs.existsSync(connectorFile(repo, 'guestflow-booking.php'))) throw new Error(`${repo} is not a clone of the connector: no guestflow-booking/`);
    return locked;
  }
  const manifest = path.join(repo, 'manifest.json');
  const found = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')).id : null;
  if (found !== id) throw new Error(`${repo} is not a clone of ${id}: its manifest.json says ${found}`);
  return locked;
}

/** The fragments of `id` under `root`; a clone (`own`) holds no other component's. */
const fragmentsOf = (root, id, own = false) => {
  const all = readFragments([id], root);
  const found = all.filter((f) => f.file.startsWith(`${id}--`));
  const foreign = own ? all.filter((f) => !found.includes(f)).map((f) => f.file) : [];
  if (foreign.length) throw new Error(`versions.d/ of ${id} names something else: ${foreign.join(', ')}`);
  const errors = found.flatMap((f) => f.errors);
  if (errors.length) throw new Error(errors.join('\n'));
  return found;
};

// ── prepare ──────────────────────────────────────────────────────────────────

function prepareConnector(locked, repo, { log }) {
  const fragments = fragmentsOf(repo, CONNECTOR, true);
  if (!fragments.length) throw new Error(`${CONNECTOR}: no versions.d/ fragment, nothing to prepare`);
  const current = connectorVersion(repo);
  const { next } = decideVersion({
    kind: 'wordpress', previous: current, current, levels: fragments.map((f) => levelOf('wordpress', f.category)),
  });
  const [php, readme] = ['guestflow-booking.php', 'readme.txt'].map((name) => connectorFile(repo, name));
  const out = applyToConnector({ php: fs.readFileSync(php, 'utf8'), readme: fs.readFileSync(readme, 'utf8'), version: next, lines: fragments.flatMap((f) => f.lines) });
  fs.writeFileSync(php, out.php);
  fs.writeFileSync(readme, out.readme);
  fragments.forEach((f) => fs.unlinkSync(path.join(repo, 'versions.d', f.file)));
  log(`${CONNECTOR}: ${current} -> ${next} (${fragments.length} fragment(s) applied). Commit and push it on main of ${locked.repo}.`);
  return next;
}

export function prepare(id, deps = defaults(), { repo = null } = {}) {
  const { root, log } = deps;
  const locked = lockedPlugin(root, id, repo);
  if (id === CONNECTOR) return prepareConnector(locked, repo, deps);
  const file = locked ? path.join(repo, 'manifest.json') : manifestFile(root, id);
  const manifest = locked ? JSON.parse(fs.readFileSync(file, 'utf8')) : manifestOf(root, id);
  const source = locked ? repo : root;
  const fragments = fragmentsOf(source, id, !!locked);
  if (!fragments.length) throw new Error(`${id}: no versions.d/ fragment, nothing to prepare`);
  // Outside a release, a manifest's version moves only to be published: it is the one the fragments count from.
  const { next } = decideVersion({
    kind: 'plugin', previous: manifest.version, current: manifest.version, levels: fragments.map((f) => levelOf('plugin', f.category)),
  });
  const sdkVersion = sdkVersionOf(fs.readFileSync(path.join(root, SDK_VERSION_FILE), 'utf8'));
  const updated = applyToManifest(manifest, { version: next, sdkVersion, lines: fragments.flatMap((f) => f.lines) });
  fs.writeFileSync(file, `${JSON.stringify(updated, null, 2)}\n`);
  fragments.forEach((f) => fs.unlinkSync(path.join(source, 'versions.d', f.file)));
  log(`${id}: ${manifest.version} -> ${next} (${fragments.length} fragment(s) applied). `
    + (locked ? `Commit and push it on main of ${locked.repo}.` : 'Commit it alone, in its own pull request.'));
  return next;
}

// ── check ────────────────────────────────────────────────────────────────────

/** Why the released GuestFlow would refuse the built package. `manifest`: the built one (with `hostImports`). → [message] */
export function releaseProblems(manifest, { coreVersion, sdkVersion, hostExports }) {
  const usage = Object.fromEntries(Object.entries(manifest.hostImports || {}).map(([spec, names]) => [spec, new Set(names)]));
  return [
    ...coreRangeViolations({ [manifest.id]: manifest }, { coreVersion, sdkVersion }),
    ...missingHostExports(usage, hostExports).map((name) => `${manifest.id} needs the host module ${name}, which GuestFlow ${coreVersion} does not expose`),
  ];
}

const testFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const full = path.join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'apps' ? [] : testFiles(full);
  return /\.test\.(m?jsx?|tsx?)$/.test(e.name) ? [full] : [];
}) : []);

/** The plugin's (or connector's) own tests and the core tests that name it (rule 6), relative to `server/` and `client/`. */
function suiteFiles(tree, id, sh) {
  let named = [];
  const pattern = id === CONNECTOR ? `integrations(/|['"], ['"])wordpress` : `plugins/${id}/|['"]${id}['"]`;
  try {
    named = sh('git', ['grep', '-lE', pattern, '--', 'server/src/tests', 'client/src'], { cwd: tree })
      .split('\n').filter((f) => /\.test\.(m?jsx?|tsx?)$/.test(f) && !f.includes('src/plugins/')
        // A release made before the move tracks the connector's own tests: they describe the connector it shipped.
        && !(id === CONNECTOR && /(tests|__tests__)\/wordpress/.test(f)));
  } catch { named = []; /* git grep exits 1 when nothing matches */ }
  const own = (side) => (id === CONNECTOR ? partsOf(id).find((part) => part.key === side).to : `${side}/src/plugins/${id}`);
  return Object.fromEntries(['server', 'client'].map((side) => [side, [
    ...testFiles(path.join(tree, own(side))).map((f) => path.relative(path.join(tree, side), f)),
    ...named.filter((f) => f.startsWith(`${side}/`)).map((f) => f.slice(side.length + 1)),
  ]]));
}

const OUTDATED_FILE = 'outdated-core-tests.json';
const CORE_TEST = /^(server\/src\/tests|client\/src)\/.+\.test\.(m?jsx?|tsx?)$/;

/** Rule 6b — the core tests the plugin's repository declares outdated: `[{ file, test, reason }]`, `file` from GuestFlow's root, `test` its exact name. */
export function outdatedCoreTests(repo) {
  const source = repo && path.join(repo, OUTDATED_FILE);
  if (!source || !fs.existsSync(source)) return [];
  const entries = JSON.parse(fs.readFileSync(source, 'utf8'));
  const text = (value) => typeof value === 'string' && value.trim() !== '';
  const valid = Array.isArray(entries) && entries.every((e) => e && text(e.test) && text(e.reason)
    && text(e.file) && path.posix.normalize(e.file) === e.file && CORE_TEST.test(e.file) && !e.file.includes('src/plugins/')
    && entries.filter((other) => other.file === e.file && other.test === e.test).length === 1);
  if (!valid) throw new Error(`${OUTDATED_FILE}: a list of { file, test, reason } is expected, \`file\` a core test of GuestFlow (server/src/tests/… or client/src/…)`);
  return entries;
}

const FAILURES_REPORTER = path.join(ROOT, 'scripts/test-runner/test-failures-reporter.mjs');
const reportLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

/** The failures of a red `node --test` run, by name; a file that cannot load, or exits early, is one, named by its path. A parent fails through its subtests. */
export const nodeFailures = (file) => reportLines(file).split('\n').filter(Boolean).map((line) => JSON.parse(line))
  .filter((failure) => failure.type !== 'subtestsFailed').map((failure) => failure.name);

/** The same of a Vitest JSON report, a test of a `describe` named as Vitest prints it: « suite > test ». */
export const vitestFailures = (file) => JSON.parse(reportLines(file) || '{}').testResults?.flatMap((result) => {
  const failed = result.assertionResults.filter((r) => r.status === 'failed').map((r) => [...r.ancestorTitles, r.title].join(' > '));
  return failed.length || result.status !== 'failed' ? failed : [result.name];
}) || [];

/** A `-t` pattern that leaves out these exact names. */
export const allBut = (tests) => `^(?!(?:${tests.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$)`;

/**
 * Rule 6b — runs a core test file that has declared entries. → the entries that failed. Each entry answers for one failure: any other
 * failure of the file throws, whatever it is.
 */
function runDeclared(file, entries, { run, failuresOf, confirm }, log) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-core-tests-'));
  try {
    const report = path.join(dir, 'report');
    try { run(file, report); return []; } catch { /* red: the report says which tests */ }
    const failures = failuresOf(report);
    const failing = entries.filter((entry) => failures.includes(entry.test));
    if (!failures.length || failures.length !== failing.length) throw new Error(`${file}: undeclared failures`);
    confirm(file, failing.map((entry) => entry.test));
    failing.forEach((entry) => log(`⚠ LEFT OUT, declared outdated: ${entry.file}: « ${entry.test} » — ${entry.reason}`));
    return failing;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** → the entries of `outdated` that failed in this tree, left out of its verdict. */
function runSuites(tree, id, label, { run: sh, log }, outdated = []) {
  const { server, client } = suiteFiles(tree, id, sh);
  if (!server.length && !client.length) throw new Error(`${id}: no test to run in ${label}`);
  log(`Testing ${id} in ${label}: ${server.length} server file(s), ${client.length} client file(s)`);
  const node = (...args) => sh('node', ['--test', '--require', './src/tests/setup/isolateDefaultDb.js', ...args], { cwd: path.join(tree, 'server'), inherit: true });
  const vitest = (...args) => sh('npx', ['vitest', 'run', ...args], { cwd: path.join(tree, 'client'), inherit: true });
  const sides = [
    {
      side: 'server', files: server, all: node, failuresOf: nodeFailures, confirm: () => {},
      run: (file, report) => node('--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${FAILURES_REPORTER}`, `--test-reporter-destination=${report}`, file),
    },
    {
      side: 'client', files: client, all: vitest, failuresOf: vitestFailures,
      run: (file, report) => vitest(file, '--reporter=default', '--reporter=json', `--outputFile.json=${report}`),
      // Its report does not name an error thrown outside a test: the rest of the file must be green on its own.
      confirm: (file, names) => vitest(file, '-t', allBut(names)),
    },
  ];
  try {
    return sides.flatMap(({ side, files, all, ...runner }) => {
      const entriesOf = (file) => outdated.filter((e) => e.file === `${side}/${file}`);
      const plain = files.filter((file) => !entriesOf(file).length);
      if (plain.length) all(...plain);
      return files.filter((file) => !plain.includes(file)).flatMap((file) => runDeclared(file, entriesOf(file), runner, log));
    });
  } catch (err) {
    throw new Error(`${id}: its tests fail in ${label}`);
  }
}

/** A worktree of `ref` with the current plugin folders laid over it, given to `use`, then removed. */
function withOverlay(ref, id, { root, run: sh, urlOf }, use) {
  const holder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-plugin-')));
  const tree = path.join(holder, 'tree');
  const links = [];
  try {
    sh('git', ['worktree', 'add', '--detach', tree, ref], { cwd: root });
    // A release that already had moved plugins needs them laid, at the versions it locked.
    if (Object.keys(unitsOf(tree)).length) fetchPlugins({ root: tree, urlOf });
    for (const rel of targetsOf(id)) {
      fs.rmSync(path.join(tree, rel), { recursive: true, force: true });
      if (fs.existsSync(path.join(root, rel))) {
        fs.cpSync(path.join(root, rel), path.join(tree, rel), { recursive: true, filter: (src) => path.basename(src) !== 'node_modules' });
      }
    }
    for (const dir of ['.', 'server', 'client']) {
      const lock = path.join(dir, 'package-lock.json');
      if (!fs.existsSync(path.join(tree, lock))) continue;
      const modules = path.join(root, dir, 'node_modules');
      const same = fs.existsSync(modules) && fs.existsSync(path.join(root, lock))
        && fs.readFileSync(path.join(root, lock), 'utf8') === fs.readFileSync(path.join(tree, lock), 'utf8');
      if (same) {
        links.push(path.join(tree, dir, 'node_modules'));
        fs.symlinkSync(modules, links[links.length - 1]);
      } else sh('npm', ['ci'], { cwd: path.join(tree, dir), inherit: true });
    }
    use(tree);
  } finally {
    // The links go first: nothing that removes the worktree may reach the real node_modules through them.
    links.forEach((link) => fs.rmSync(link, { force: true }));
    try { sh('git', ['worktree', 'remove', '--force', tree], { cwd: root }); } catch { /* never added */ }
    fs.rmSync(holder, { recursive: true, force: true });
  }
}

/**
 * Rule 5b — the gates `verify` cannot run on a moved plugin, on the lines its clone added since its previous `v*` tag (its
 * first commit when it has none): a test date the calendar will pass, a schema probe. Paths are judged where they are laid,
 * so this needs the clone laid in `root`. → [message]
 */
export function addedLineProblems(id, repo, { root, run: sh, now }) {
  const git = (...args) => sh('git', args, { cwd: repo });
  if (git('rev-parse', '--is-shallow-repository').trim() === 'true') throw new Error(`${repo} is a shallow clone, its added lines cannot be read: git fetch --unshallow`);
  let base;
  try { base = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD').trim(); } catch {
    base = git('rev-list', '--max-parents=0', 'HEAD').trim().split('\n')[0];
  }
  const sides = id === CONNECTOR ? ['tests', path.basename(CONNECTOR_DIR)] : ['server', 'client'];
  // Where a file of the clone sits once laid: what the gates read paths as.
  const laidPath = (file) => {
    for (const { to, from, items = [] } of partsOf(id)) {
      if (from && file.startsWith(`${from}/`)) return `${to}/${file.slice(from.length + 1)}`;
      if (items.includes(file.split('/')[0])) return `${to}/${file}`;
    }
    return file;
  };
  const diff = git('diff', '-U0', '-M', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '--diff-filter=AMR', base, '--', ...sides);
  const tables = readTables(root);
  const today = localToday(now());
  const problems = [];
  for (const { file, oldFile, added } of parseDiff(diff)) {
    const laid = laidPath(file);
    const content = fs.readFileSync(path.join(repo, file), 'utf8');
    const before = oldFile === '/dev/null' ? '' : git('show', `${base}:${oldFile}`);
    const known = () => [before];
    const dated = dropRewrittenDateLines(dropKnownDates([{ file: laid, content, added }], known), known, today);
    findDateBombs({ files: dated, today })
      .forEach((bomb) => problems.push(`${file}:${bomb.line}  the calendar will pass ${bomb.literal} (specs/tech/server-test-isolation.md rule 7)`));
    const lines = content.split('\n');
    for (const a of dropKnownProbes(added, before, content)) {
      const found = judgeAddedLine({ file: laid, text: a.text, prev: [lines[a.line - 2] || '', lines[a.line - 3] || ''] }, tables);
      if (found) problems.push(`${file}:${a.line}  ${found}`);
    }
  }
  return problems;
}

/** Lays a copy of the clone in place for `use`, then the locked version back whatever happened (rule 5b). */
async function withClone(id, repo, { root, urlOf }, use) {
  fetchPlugins({ root, urlOf, locals: { [id]: repo } });
  let failure = null;
  try {
    return await use();
  } catch (err) {
    failure = err;
    throw err;
  } finally {
    try {
      // A throwaway copy: whatever a test or a build wrote in it must not stop the lay-back.
      for (const rel of targetsOf(id)) fs.rmSync(path.join(root, rel), { recursive: true, force: true });
      fetchPlugins({ root, urlOf });
    } catch (err) {
      const message = `the locked version of ${id} could not be laid back (${err.message}): run node scripts/fetch-plugins.mjs`;
      if (!failure) throw new Error(message);
      failure.message += `\n${message}`;
    }
  }
}

/** Builds the package into `outDir` and judges it (rule 6). → the `build` result and the built manifest. */
export async function check(id, outDir, deps = defaults(), { repo = null, publishing = false } = {}) {
  if (!lockedPlugin(deps.root, id, repo)) return checkLaid(id, outDir, deps);
  return withClone(id, repo, deps, () => {
    const problems = addedLineProblems(id, repo, deps);
    if (problems.length) throw new Error(problems.join('\n'));
    return id === CONNECTOR ? checkConnector(repo, outDir, deps, publishing) : checkLaid(id, outDir, deps, repo);
  });
}

/** `check` runs without PHP and says so; `publish` does not: a syntax error would take the site down, and a published version never changes. */
function lintPhp(root, { run: sh, log }, required) {
  try { sh('php', ['-v']); } catch {
    if (required) throw new Error('PHP is not installed: the connector is not published without its syntax checked');
    log('⚠ PHP is not installed: the connector\'s PHP syntax was NOT checked, and `publish` will refuse.');
    return;
  }
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  walk(path.join(root, CONNECTOR_DIR)).filter((f) => f.endsWith('.php')).forEach((f) => sh('php', ['-l', f]));
}

/** Rule 2 — tested in the released GuestFlow and in this tree, then zipped as `release.yml` zipped it. */
async function checkConnector(repo, outDir, deps, publishing) {
  const { root, run: sh, log } = deps;
  const version = connectorVersion(repo);
  lintPhp(root, deps, publishing);
  if (fs.existsSync(path.join(root, 'client', 'package-lock.json'))) sh('npm', ['ci'], { cwd: path.join(root, 'client'), inherit: true });
  const tag = deps.releaseTag();
  if (!tag) throw new Error('no published GuestFlow release to check against');
  haveTag(tag, deps);
  withOverlay(tag, CONNECTOR, deps, (tree) => runSuites(tree, CONNECTOR, `GuestFlow ${tag}`, deps));
  runSuites(root, CONNECTOR, 'this tree', deps);
  const file = `guestflow-booking-${version}.zip`;
  sh('zip', ['-rq', path.resolve(outDir, file), path.basename(CONNECTOR_DIR), '-x', '*/.DS_Store', '-x', '*/node_modules/*'], { cwd: repo });
  log(`✓ ${CONNECTOR} ${version}: passes in GuestFlow ${tag} and in this tree`);
  return { id: CONNECTOR, version, file, releasedIn: tag };
}

/** The release list comes from GitHub: its tag may not be here yet. */
function haveTag(tag, { root, run: sh }) {
  try { sh('git', ['rev-parse', '--verify', `refs/tags/${tag}`], { cwd: root }); } catch { sh('git', ['fetch', 'origin', 'tag', tag], { cwd: root }); }
}

async function checkLaid(id, outDir, deps, repo = null) {
  const { root, run: sh, log } = deps;
  const outdated = outdatedCoreTests(repo);
  manifestOf(root, id);
  for (const [name, dist] of Object.entries(pluginWebApps(id, { root }))) {
    const app = path.dirname(path.join(root, dist));
    sh('npm', ['ci'], { cwd: app, inherit: true });
    if (JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).scripts?.test) sh('npm', ['test'], { cwd: app, inherit: true });
    sh('npm', ['run', 'build'], { cwd: app, inherit: true });
    if (!fs.existsSync(path.join(root, dist, 'index.html'))) throw new Error(`${id}: the ${name} web app did not build`);
    // The budget `verify` holds it to (specs/guest-app/guest-app.md plan step 60).
    if (id === 'guest-app' && name === 'guest') sh('node', ['scripts/check-bundle-budget.mjs', '--dist', dist, '--budget', '200000'], { cwd: root, inherit: true });
  }
  // What the lockfile says, not whatever this checkout last installed.
  if (fs.existsSync(path.join(root, 'client', 'package-lock.json'))) sh('npm', ['ci'], { cwd: path.join(root, 'client'), inherit: true });
  const built = await deps.build(id, outDir);
  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, id, 'manifest.json'), 'utf8'));

  const tag = deps.releaseTag();
  if (!tag) throw new Error('no published GuestFlow release to check against');
  haveTag(tag, deps);
  const show = (file) => sh('git', ['show', `${tag}:${file}`], { cwd: root });
  const problems = releaseProblems(manifest, {
    coreVersion: tag.slice(1), sdkVersion: sdkVersionOf(show(SDK_VERSION_FILE)), hostExports: JSON.parse(show(HOST_JSON)),
  });
  // This tree's app too (`hostExports` undefined: the committed list).
  missingHostExports(Object.fromEntries(Object.entries(manifest.hostImports || {}).map(([s, n]) => [s, new Set(n)])), deps.hostExports)
    .forEach((name) => problems.push(`${id} needs the host module ${name}, which this tree does not expose`));
  if (problems.length) throw new Error(problems.join('\n'));

  const failed = [];
  withOverlay(tag, id, deps, (tree) => failed.push(...runSuites(tree, id, `GuestFlow ${tag}`, deps, outdated)));
  failed.push(...runSuites(root, id, 'this tree', deps, outdated));
  const stale = outdated.filter((entry) => !failed.includes(entry));
  if (stale.length) {
    throw new Error(`${OUTDATED_FILE} of ${id} declares tests that no longer fail, or do not exist: delete them\n${stale.map((e) => `${e.file}: ${e.test}`).join('\n')}`);
  }
  log(`✓ ${id} ${built.version}: builds, and passes in GuestFlow ${tag} and in this tree`);
  return { ...built, manifest, releasedIn: tag };
}

// ── The registry branch ──────────────────────────────────────────────────────

function loadKey(keyFile, { publicKey }) {
  if (!keyFile) throw new Error('--key <private-key-file> is required');
  const privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile));
  const own = publicKeyOf(privateKey);
  if (publicKey && own !== publicKey) throw new Error('this key is not the registry key (its public half differs from REGISTRY_PUBLIC_KEY)');
  return { privateKey, publicKey: own };
}

// The last index commit this Mac pushed, beside the key: the branch must still contain it, or signing it again would give a
// fresh date to a rolled-back index.
const lastHeadFile = (keyFile) => `${keyFile}.last-index`;

/** The branch as pushed: { parent, plugins, connectors }; parent null before its first publication. */
function remoteRegistry(key, keyFile, { root, run: sh }) {
  const ref = `refs/heads/${REGISTRY_BRANCH}`;
  const last = fs.existsSync(lastHeadFile(keyFile)) ? fs.readFileSync(lastHeadFile(keyFile), 'utf8').trim() : null;
  if (!sh('git', ['ls-remote', 'origin', ref], { cwd: root }).trim()) {
    if (last) throw new Error(`the ${REGISTRY_BRANCH} branch is gone, it held ${last}: push that commit back first`);
    return { parent: null, plugins: {}, connectors: {} };
  }
  sh('git', ['fetch', 'origin', ref], { cwd: root });
  const parent = sh('git', ['rev-parse', 'FETCH_HEAD'], { cwd: root }).trim();
  if (last) {
    try { sh('git', ['merge-base', '--is-ancestor', last, parent], { cwd: root }); } catch {
      throw new Error(`the ${REGISTRY_BRANCH} branch no longer contains ${last}, the last index pushed from here: it was rolled back`);
    }
  }
  const show = (file) => sh('git', ['show', `${parent}:${file}`], { cwd: root });
  const text = show('index.json');
  const plugins = readIndex(text, show('index.json.sig'), key.publicKey);
  // Read once the signature is verified: whatever is published next carries them over.
  return { parent, plugins, connectors: JSON.parse(text).connectors || {} };
}

/** The signed pair of files of `plugins`, read back the way an instance reads it. */
function signedIndex({ plugins, connectors = {} }, key, { now }) {
  const { signIndex, MAX_INDEX_BYTES } = require('../server/src/plugins/registryClient.js');
  const index = `${JSON.stringify({ generatedAt: now().toISOString(), plugins, ...(Object.keys(connectors).length ? { connectors } : {}) }, null, 2)}\n`;
  if (Buffer.byteLength(index) > MAX_INDEX_BYTES) throw new Error(`the index would exceed the ${MAX_INDEX_BYTES} bytes an instance reads: withdraw old versions first`);
  return { index, sig: `${signIndex(index, key.privateKey)}\n` };
}

// One commit holding both files, built without touching any checkout; the push is never forced.
function pushIndex({ index, sig }, { parent, keyFile, message }, { root, run: sh }) {
  const git = (args, input) => sh('git', args, { cwd: root, input }).trim();
  const tree = git(['mktree'], [['index.json', index], ['index.json.sig', sig]]
    .map(([name, content]) => `100644 blob ${git(['hash-object', '-w', '--stdin'], content)}\t${name}\n`).join(''));
  const commit = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message]);
  const ref = `refs/heads/${REGISTRY_BRANCH}`;
  try { git(['push', 'origin', `${commit}:${ref}`]); } catch (err) {
    // The push may have landed and only its answer been lost: the branch says.
    let remote = null;
    try { remote = git(['ls-remote', 'origin', ref]).split(/\s/)[0]; } catch {
      throw new Error(`${err.message}\nGitHub cannot be read: check whether ${REGISTRY_BRANCH} is at ${commit} before doing anything else.`, { cause: 'unknown' });
    }
    if (remote !== commit) throw err;
  }
  fs.writeFileSync(lastHeadFile(keyFile), `${commit}\n`);
}

/** An entry's manifest: the changelog of its last versions only, which the update dialog reads; the package keeps it all. */
const INDEX_CHANGELOG_VERSIONS = 10;
const indexManifest = (manifest) => ({
  ...manifest,
  changelog: Object.fromEntries(Object.entries(manifest.changelog || {})
    .sort(([a], [b]) => compareVersions(b, a)).slice(0, INDEX_CHANGELOG_VERSIONS)),
});

// ── publish / withdraw ───────────────────────────────────────────────────────

/** The key that signs the connector's `SHA256SUMS`: the one its updater trusts, and no other (rule 2). */
function releaseKey(keyFile, repo) {
  if (!keyFile) throw new Error('--release-key <private-key-file> is required: it signs the connector\'s SHA256SUMS');
  const privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile));
  const raw = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  const trusted = fs.readFileSync(connectorFile(repo, 'includes/class-gf-updater.php'), 'utf8').match(/RELEASE_PUBLIC_KEY = '([^']+)'/)?.[1];
  if (raw !== trusted) throw new Error('this is not the release key the connector trusts (RELEASE_PUBLIC_KEY of its updater)');
  return privateKey;
}

/** The last ten versions of the connector's readme changelog: what WordPress shows. */
const connectorNotes = (repo) => {
  const changelog = fs.readFileSync(connectorFile(repo, 'readme.txt'), 'utf8').split(/^== Changelog ==[ \t]*$/m)[1]?.split(/^== /m)[0] || '';
  return changelog.split(/^= /m).slice(1, INDEX_CHANGELOG_VERSIONS + 1).map((block) => ({
    version: block.split(' =')[0].trim(),
    lines: block.split('\n').slice(1).filter((l) => l.startsWith('* ')).map((l) => l.slice(2).trim()),
  }));
};

export async function publish(id, { keyFile, dryRun = false, sdkReviewed = false, repo = null, coreRef = null, releaseKeyFile = null }, deps = defaults()) {
  const { root, run: sh, log, fetchImpl } = deps;
  const { download, sha256 } = require('../server/src/plugins/packageStore.js');
  const { parseIndex, parseConnector } = require('../server/src/plugins/registryClient.js');
  const connector = id === CONNECTOR;
  const locked = lockedPlugin(root, id, repo);
  if (coreRef && !locked) throw new Error('--core-ref goes with --repo only: a plugin of this repository is published from origin/master');
  // Where the published commit lives: the plugin's clone, or this tree.
  const source = locked ? repo : root;
  let version;
  if (connector) version = connectorVersion(repo);
  else version = locked ? JSON.parse(fs.readFileSync(path.join(repo, 'manifest.json'), 'utf8')).version : manifestOf(root, id).version;
  const git = (args, cwd = root) => sh('git', args, { cwd }).trim();
  const tip = (cwd, branch) => {
    git(['fetch', 'origin', branch], cwd);
    // The lock another publication has just written waits for one commit.
    const own = cwd === root && locked ? ['--', '.', ':!scripts/plugins.lock.json'] : [];
    if (git(['status', '--porcelain', ...own], cwd)) throw new Error(`the working tree of ${cwd} is not clean: publish a committed, merged state`);
    const head = git(['rev-parse', 'HEAD'], cwd);
    if (head !== git(['rev-parse', 'FETCH_HEAD'], cwd)) throw new Error(`HEAD is not origin/${branch}: publish from its up-to-date tip (${cwd})`);
    return head;
  };

  const coreHead = tip(root, (coreRef || 'master').replace(/^origin\//, ''));
  const head = locked ? tip(repo, 'main') : coreHead;
  // GitHub made the tag of the previous version: the gates on added lines start from it.
  if (locked) git(['fetch', '--tags', 'origin'], repo);
  if (!locked) {
    // The build packs the folder as it is on disk: a file git ignores would go out with it.
    const stray = git(['ls-files', '--others', '--ignored', '--exclude-standard', '--', `${SERVER_PLUGINS}/${id}`, `client/src/plugins/${id}`])
      .split('\n').filter((f) => f && !/(^|\/)(node_modules|dist)\//.test(f));
    if (stray.length) throw new Error(`files ignored by git would be packed: ${stray.join(', ')}`);
  }
  if (locked && compareVersions(version, locked.version) < 0) throw new Error(`${id} ${version} is older than the ${locked.version} plugins.lock.json names`);
  const key = loadKey(keyFile, deps);
  const signingKey = connector ? releaseKey(releaseKeyFile, repo) : null;
  const registry = remoteRegistry(key, keyFile, deps);
  const versions = registry.plugins[id] || [];
  const listed = connector ? registry.connectors[CONNECTOR] : null;
  if (versions.some((v) => v.version === version) || listed?.version === version) throw new Error(`${id} ${version} is already in the index: a published version never changes`);
  if (listed && compareVersions(version, listed.version) < 0) throw new Error(`${id} ${version} is older than the ${listed.version} the index lists`);
  const tag = locked ? `v${version}` : releaseTag(id, version);
  const repository = locked ? locked.repo : REPOSITORY;
  const exists = () => {
    // Published from GuestFlow before its move, and withdrawn since.
    if (locked && !connector && git(['ls-remote', '--tags', 'origin', `refs/tags/${releaseTag(id, version)}`])) return true;
    if (git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], source)) return true;
    try { sh('gh', ['release', 'view', tag, '--repo', repository], { cwd: root }); return true; } catch { return false; }
  };
  if (exists()) throw new Error(`the release or tag ${tag} already exists: a published version never changes`);
  if (fragmentsOf(source, id, !!locked).length) {
    throw new Error(`${id} has pending versions.d/ fragments: run \`prepare ${id}${locked ? ' --repo <clone>' : ''}\` and merge it first`);
  }
  const released = deps.releaseTag();
  if (released) {
    haveTag(released, deps);
    // A release made after the move names the version in its lock, not in a tracked manifest.
    const shown = (file) => { try { return JSON.parse(git(['show', `${released}:${file}`])); } catch { return null; } };
    const header = () => { try { return connectorFields({ php: git(['show', `${released}:${CONNECTOR_DIR}/guestflow-booking.php`]) }).header; } catch { return null; } };
    const shipped = connector
      ? header() || shown('scripts/plugins.lock.json')?.connectors?.[CONNECTOR]?.version || null
      : (shown(`${SERVER_PLUGINS}/${id}/manifest.json`) || (shown('scripts/plugins.lock.json')?.plugins || {})[id])?.version || null;
    if (shipped === version) throw new Error(`${id} ${version} already ships with GuestFlow ${released}: a new version is needed (\`prepare ${id}\`)`);
    if (shipped && compareVersions(version, shipped) < 0) throw new Error(`${id} ${version} is older than the ${shipped} GuestFlow ${released} ships`);
  }
  // SDK_VERSION moves at a release only, so a range cannot tell that the plugin calls something the released SDK lacks.
  // The connector speaks HTTP to GuestFlow, never to the SDK.
  const sdkPending = connector ? [] : readFragments([id], root).filter((f) => f.component === SDK).map((f) => f.file);
  if (sdkPending.length && !sdkReviewed) {
    throw new Error(`the SDK has unreleased changes (${sdkPending.join(', ')}): read them, and publish with --sdk-reviewed only if ${id} uses none of them`);
  }

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-publish-'));
  try {
    // What is committed, not the clone's folder: a file git ignores there stays out.
    let committed = null;
    if (locked) {
      committed = path.join(out, 'clone');
      git(['clone', '-q', repo, committed]);
      git(['checkout', '-q', head], committed);
    }
    const built = await (deps.check || check)(id, out, deps, { repo: committed, publishing: true });
    const file = path.join(out, built.file);
    const bytes = fs.readFileSync(file);
    const url = `https://github.com/${repository}/releases/download/${tag}/${built.file}`;
    const publishedAt = deps.now().toISOString();
    let entry;
    let assets = [file];
    let title;
    let notes;
    let next;
    if (connector) {
      const { signSums } = require('../server/src/domains/settings/utils/releaseSignature.js');
      entry = { version, url, sha256: sha256(bytes), publishedAt, notes: connectorNotes(committed) };
      const sums = `${entry.sha256}  ${built.file}\n`;
      for (const [name, text] of [['SHA256SUMS', sums], ['SHA256SUMS.sig', `${signSums(sums, signingKey)}\n`]]) {
        fs.writeFileSync(path.join(out, name), text);
        assets.push(path.join(out, name));
      }
      title = `GuestFlow Booking ${version}`;
      notes = entry.notes.find((n) => n.version === version)?.lines || [];
      next = { plugins: registry.plugins, connectors: { ...registry.connectors, [CONNECTOR]: entry } };
    } else {
      entry = { version, sha256: sha256(bytes), size: bytes.length, manifest: indexManifest(built.manifest), publishedAt, url };
      title = `${built.manifest.name || id} ${version}`;
      notes = (built.manifest.changelog || {})[version] || [];
      next = { plugins: { ...registry.plugins, [id]: [...versions, entry] }, connectors: registry.connectors };
    }
    const signed = signedIndex(next, key, deps);
    const readable = connector
      ? parseConnector(signed.index)?.url === url
      : (parseIndex(signed.index)[id] || []).some((v) => v.version === version && v.url === url);
    if (!readable) throw new Error(`an instance would drop the entry of ${id} ${version}: nothing published`);
    if (dryRun) {
      log(`Dry run: ${tag} (${bytes.length} bytes, sha256 ${entry.sha256}) not released, the index not pushed.`);
      return entry;
    }
    sh('gh', ['release', 'create', tag, ...assets, '--repo', repository, '--latest=false', '--target', head,
      '--title', title, '--notes', notes.map((l) => `- ${l}`).join('\n')],
    { cwd: root });
    try {
      // `download` follows GitHub's redirect for a plugin's .tgz only; the connector's zip is read as WordPress reads it.
      const follow = (url, opts) => fetchImpl(url, { ...opts, redirect: 'follow' });
      const back = sha256(await download(entry.url, { fetchImpl: connector ? follow : fetchImpl }));
      if (back !== entry.sha256) throw new Error(`the released asset reads back as ${back}, not ${entry.sha256}`);
      pushIndex(signed, { parent: registry.parent, keyFile, message: `publish: ${id} ${version}` }, deps);
    } catch (err) {
      if (err.cause === 'unknown') throw err;
      throw new Error(`${err.message}\n${tag} is released but NOT listed: \`gh release delete ${tag} --repo ${repository} --cleanup-tag\`, then publish again.`);
    }
    log(`✓ ${id} ${version} published. Installing stays the operator's click.`);
    if (locked) {
      const lockFile = path.join(root, 'scripts', 'plugins.lock.json');
      const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      (connector ? lock.connectors : lock.plugins)[id] = { ...locked, version, commit: head, sha256: entry.sha256 };
      fs.writeFileSync(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
      log('Put its scripts/plugins.lock.json entry in the release queue: the next release PR carries it, no pull request of its own.');
    }
    return entry;
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

export function withdraw(id, version, { keyFile }, deps = defaults()) {
  const key = loadKey(keyFile, deps);
  const registry = remoteRegistry(key, keyFile, deps);
  const versions = registry.plugins[id] || [];
  if (!versions.some((v) => v.version === version)) throw new Error(`${id} ${version} is not in the index`);
  const rest = versions.filter((v) => v.version !== version);
  const plugins = { ...registry.plugins, [id]: rest };
  if (!rest.length) delete plugins[id];
  pushIndex(signedIndex({ plugins, connectors: registry.connectors }, key, deps), { parent: registry.parent, keyFile, message: `withdraw: ${id} ${version}` }, deps);
  deps.log(`✓ ${id} ${version} withdrawn from the index; its release asset stays.`);
}

// ── CLI ──────────────────────────────────────────────────────────────────────

async function main(argv) {
  const [command, first, second] = argv;
  const option = (flag) => { const at = argv.indexOf(flag); return at === -1 ? null : argv[at + 1]; };
  const keyFile = option('--key');
  const repo = option('--repo') && path.resolve(option('--repo'));
  if (command === 'keygen' && first) process.stdout.write(`${generateKeyFile(first)}\n`);
  else if (command === 'withdraw' && first === CONNECTOR) throw new Error('the connector has no withdraw: publish a higher version');
  else if (command === 'prepare' && first) prepare(first, defaults(), { repo });
  else if (command === 'check' && first) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-check-'));
    try { await check(first, out, defaults(), { repo }); } finally { fs.rmSync(out, { recursive: true, force: true }); }
  } else if (command === 'publish' && first) await publish(first, {
    keyFile, dryRun: argv.includes('--dry-run'), sdkReviewed: argv.includes('--sdk-reviewed'), repo, coreRef: option('--core-ref'),
    releaseKeyFile: option('--release-key'),
  });
  else if (command === 'withdraw' && first && second) withdraw(first, second, { keyFile });
  else {
    process.stderr.write('usage: publish-plugin.mjs keygen <file> | prepare <id> | check <id> | publish <id> --key <file> [--dry-run] [--sdk-reviewed] [--core-ref <branch>] (prepare, check, publish take --repo <clone> for a locked plugin or `wordpress`; publish wordpress takes --release-key <file>) | withdraw <id> <version> --key <file>\n');
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`✗ ${err.message}\n`);
    process.exit(1);
  });
}
