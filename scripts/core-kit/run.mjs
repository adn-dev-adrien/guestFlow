#!/usr/bin/env node
/**
 * The core kit's command (specs/plugins/plugin-core-kit.md rules 4, 6-8): from a plugin's clone, `npm test` lays the core and
 * this plugin alone in `<clone>/.core/`, judges the contract, runs the plugin's own suites and holds the count of test files
 * reaching past the contract.
 *
 *   guestflow-core-kit [<clone>]      # default: the current folder
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONNECTOR, partsOf, readJson } from '../lib/pluginLockFiles.mjs';
import { keepOnlyPlugins } from '../plugin-removal.mjs';
import { classifyClientImport, clauseNames, rewriteServerRequires } from '../build-plugin-packages.mjs';
import { coreRangeViolations, sdkVersionOf } from '../check-plugin-versions.mjs';
import { modulesOf, readsOf } from '../lib/coreModuleReads.mjs';
import { cloneGate } from '../check-spec-coverage.mjs';

const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIPPED = new Set(['node_modules', '.git', 'dist', '.core']);
const SOURCE = /\.[cm]?[jt]sx?$/;
const TEST = /\.test\.[cm]?[jt]sx?$/;

const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
  .filter((e) => !SKIPPED.has(e.name))
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

/** The clone laid, alone, in `<clone>/.core/` with the core → { core, id, dirs }. */
export function layPlugin({ kit, clone, deps }) {
  const id = fs.existsSync(path.join(clone, 'manifest.json')) ? readJson(path.join(clone, 'manifest.json')).id
    : fs.existsSync(path.join(clone, 'guestflow-booking')) ? CONNECTOR : null;
  if (!id) throw new Error(`${clone} is not a plugin's clone (no manifest.json) nor the connector's`);
  const core = path.join(clone, '.core');
  fs.rmSync(core, { recursive: true, force: true });
  fs.mkdirSync(core);
  fs.writeFileSync(path.join(core, '.gitignore'), '*\n');
  const copy = (from, to) => fs.cpSync(from, to, { recursive: true, filter: (file) => file === from || !SKIPPED.has(path.basename(file)) });
  for (const name of ['server', 'client', 'scripts', '.nvmrc', 'package.json']) {
    if (fs.existsSync(path.join(kit, name))) copy(path.join(kit, name), path.join(core, name));
  }
  const parts = partsOf(id);
  for (const { to, from, items = [] } of parts) {
    if (from && fs.existsSync(path.join(clone, from))) copy(path.join(clone, from), path.join(core, to));
    for (const item of items) copy(path.join(clone, item), path.join(core, to, item));
  }
  keepOnlyPlugins(core, [id]);
  for (const side of ['server', 'client']) fs.symlinkSync(deps[side], path.join(core, side, 'node_modules'), 'dir');
  return { core, id, dirs: parts.map((part) => path.join(core, part.to)) };
}

const exportedNames = (source) => new Set([
  ...[...source.matchAll(/^export\s+(?:const|let|(?:async\s+)?function|class)\s+(\w+)/gm)].map((m) => m[1]),
  ...[...source.matchAll(/^export\s*\{([^}]*)\}/gm)].flatMap((m) => m[1].split(',').map((part) => part.trim().split(/\s+/).pop()).filter(Boolean)),
]);

/** Rule 6 — what the plugin's code asks of the core and will not get → sentences. */
export function contractProblems(core, id) {
  if (id === CONNECTOR) return [];
  const contract = readJson(path.join(core, 'server/src/plugins/sdk/coreModules.json'));
  const serverDir = path.join(core, 'server/src/plugins', id);
  const manifest = readJson(path.join(serverDir, 'manifest.json'));
  const problems = coreRangeViolations({ [id]: manifest }, {
    coreVersion: readJson(path.join(core, 'package.json')).version,
    sdkVersion: sdkVersionOf(fs.readFileSync(path.join(core, 'server/src/plugins/sdk/version.js'), 'utf8')),
  });
  const own = (dir) => walk(dir).filter((file) => SOURCE.test(file) && !TEST.test(file) && !/\/(tests|__tests__|apps)\//.test(file.slice(dir.length)));

  const named = (file, message) => problems.push(`${path.relative(core, file)}: ${message}`);
  // The package build refuses what leaves the plugin's folder and the SDK: its own two judges say it here, before a publication does.
  const outside = (file, error) => named(file, error.replace(/^.*? (?=(?:requires|imports) )/, ''));

  const dependencies = Object.keys(readJson(path.join(core, 'server/package.json')).dependencies || {});
  for (const file of own(serverDir)) {
    const source = fs.readFileSync(file, 'utf8');
    rewriteServerRequires(source, { file, pluginDir: serverDir, sdkDir: path.join(core, 'server/src/plugins/sdk'), dependencies }).errors.forEach((error) => outside(file, error));
    for (const module of modulesOf(source)) if (!contract[module]) named(file, `coreModule('${module}') is not in the contract`);
    for (const [, module, name] of readsOf(file, source)) if (contract[module] && !contract[module].includes(name)) named(file, `${module}#${name} is not in the contract`);
  }

  const clientDir = path.join(core, 'client/src/plugins', id);
  const sdkDir = path.join(core, 'client/src/plugins/sdk');
  const sdkNames = (entry) => exportedNames(fs.readFileSync(path.join(sdkDir, `${entry}.js`), 'utf8'));
  for (const file of own(clientDir)) {
    const source = fs.readFileSync(file, 'utf8');
    for (const m of source.matchAll(/^(?:import|export)\s+(?:([^'";]*?)\s+from\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)) {
      const verdict = classifyClientImport(m[2] || m[3], file, { pluginDir: clientDir, sdkDir });
      if (verdict.error) outside(file, verdict.error);
      if (!m[1] || !verdict.external?.startsWith('guestflow/sdk')) continue;
      const names = sdkNames(verdict.external.endsWith('/ui') ? 'ui' : 'index');
      for (const name of clauseNames(m[1])) {
        if (name !== '*' && name !== 'default' && !names.has(name)) named(file, `the client SDK exports no ${name}`);
      }
    }
  }
  return [...new Set(problems)];
}

/** The relative paths a test file loads: import, require, `vi.mock` and its like, `require(path.join(__dirname, '..', 'x'))`. */
function loadedPaths(source) {
  const literal = [...source.matchAll(/(?:\brequire(?:\.resolve)?\(|\bimport\(|\bvi\.\w+\(|\bfrom|^import)\s*['"](\.\.?\/[^'"]+)['"]/gm)].map((m) => m[1]);
  const joined = [...source.matchAll(/\brequire\(\s*path\.(?:join|resolve)\(\s*__dirname\s*,([^()]*)\)/g)].map((m) => m[1].split(',').map((part) => part.trim().replace(/^['"]|['"]$/g, '')).join('/'));
  return [...literal, ...joined];
}

/** Rule 8 — the test files of the plugin loading a file that is neither theirs nor the SDK's. */
export function reachingFiles(core, dirs) {
  const within = (file, dir) => file === dir || file.startsWith(`${dir}${path.sep}`);
  const allowed = [...dirs, path.join(core, 'server/src/plugins/sdk'), ...['', '/index', '/ui', '/testing'].map((end) => path.join(core, `client/src/plugins/sdk${end}`))];
  return dirs.flatMap(walk).filter((file) => TEST.test(file)).filter((file) => {
    return loadedPaths(fs.readFileSync(file, 'utf8')).some((request) => {
      const target = path.resolve(path.dirname(file), request).replace(SOURCE, '');
      const sdkOnly = (dir) => (dir.includes(`client${path.sep}src${path.sep}plugins${path.sep}sdk`) ? target === dir : within(target, dir));
      return !allowed.some(sdkOnly);
    });
  }).map((file) => path.relative(core, file));
}

/** Rule 8 — the verdict on the count against `coreReach` of the clone's package.json. */
export function reachVerdict(count, recorded) {
  if (recorded === undefined) return { ok: true, line: `tests reaching past the contract: ${count} (no "coreReach" in package.json)` };
  if (count > recorded) return { ok: false, line: `tests reaching past the contract: ${count}, "coreReach" says ${recorded}: the new ones must stay inside it` };
  if (count < recorded) return { ok: true, line: `tests reaching past the contract: ${count}: lower "coreReach" from ${recorded} to ${count} in package.json` };
  return { ok: true, line: `tests reaching past the contract: ${count}` };
}

/** `node --test --test-reporter=tap` → counts, and the tests skipped for want of another plugin (rule 7). */
export function tapCounts(tap) {
  const total = (key) => Number(new RegExp(`^# ${key} (\\d+)`, 'm').exec(tap)?.[1] || 0);
  return {
    passed: total('pass'), failed: total('fail') + total('cancelled'), skipped: total('skipped'),
    wanting: [...tap.matchAll(/^\s*ok \d+ - (.*?) # SKIP (requires .+)$/gm)].map((m) => (m[1].startsWith('skipped: ') ? m[1] : `${m[1]} (${m[2]})`)),
  };
}

/** Vitest's JSON report → the same; `lacksPlugins` gives no reason, so its files' skips are the ones for want of a plugin. */
export function vitestCounts(report, sourceOf = (file) => fs.readFileSync(file, 'utf8')) {
  const out = { passed: report.numPassedTests, failed: report.numFailedTests, skipped: report.numPendingTests, wanting: [] };
  for (const suite of report.testResults) {
    // A file that does not load has no test to count.
    if (suite.status === 'failed' && !suite.assertionResults.some((t) => t.status === 'failed')) out.failed += 1;
    const skipped = suite.assertionResults.filter((t) => t.status !== 'passed' && t.status !== 'failed');
    if (skipped.length && /\blacksPlugins\(/.test(sourceOf(suite.name))) out.wanting.push(...skipped.map((t) => t.fullName));
  }
  return out;
}

const run = (command, args, cwd) => spawnSync(command, args, { cwd, stdio: 'inherit' }).status;

function serverSuite(core, dirs) {
  const server = path.join(core, 'server');
  const files = dirs.filter((dir) => dir.startsWith(server))
    .flatMap((dir) => walk(dir).filter((file) => TEST.test(file) && !path.relative(dir, file).startsWith(`apps${path.sep}`)));
  if (!files.length) return null;
  const tap = path.join(core, 'server.tap');
  const status = run(process.execPath, ['--test', '--test-concurrency=3', '--test-timeout=60000',
    '--require', './src/tests/setup/isolateDefaultDb.js', '--require', '../scripts/test-runner/test-exit-watchdog.cjs',
    '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=tap', `--test-reporter-destination=${tap}`,
    '--test-reporter=../scripts/test-runner/test-completeness-reporter.mjs', '--test-reporter-destination=stderr', ...files], server);
  return { status, counts: tapCounts(fs.existsSync(tap) ? fs.readFileSync(tap, 'utf8') : '') };
}

function vitestSuite(command, args, cwd, report) {
  const status = run(command, [...args, '--maxWorkers=3', '--reporter=default', '--reporter=json', `--outputFile.json=${report}`], cwd);
  return { status, counts: fs.existsSync(report) ? vitestCounts(readJson(report)) : { passed: 0, failed: 0, skipped: 0, wanting: [] } };
}

function clientSuite(core, dirs) {
  const client = path.join(core, 'client');
  const folders = dirs.filter((dir) => dir.startsWith(client) && walk(dir).some((file) => TEST.test(file)));
  if (!folders.length) return null;
  return vitestSuite(process.execPath, [path.join(client, 'node_modules/vitest/vitest.mjs'), 'run', ...folders.map((dir) => `${path.relative(client, dir)}/`)], client, path.join(core, 'client.json'));
}

/** The web apps a plugin serves itself (guest-app): each has its own dependencies and suite (rule 5). */
function appSuites(core, clone, id) {
  const apps = path.join(core, 'server/src/plugins', id, 'apps');
  return (fs.existsSync(apps) ? fs.readdirSync(apps) : []).filter((name) => fs.existsSync(path.join(apps, name, 'package.json'))).map((name) => {
    const app = path.join(apps, name);
    const installed = path.join(clone, 'server/apps', name, 'node_modules');
    if (fs.existsSync(installed)) fs.symlinkSync(installed, path.join(app, 'node_modules'), 'dir');
    else if (run('npm', ['ci', '--no-audit', '--no-fund'], app) !== 0) return { status: 1, counts: { passed: 0, failed: 1, skipped: 0, wanting: [] } };
    return vitestSuite('npm', ['test', '--'], app, path.join(core, `app-${name}.json`));
  });
}

/** → the exit code. `deps`: where the server's and the client's dependencies are. */
export function runKit({ kit, clone, deps }) {
  const { version } = readJson(path.join(kit, 'package.json'));
  const node = fs.readFileSync(path.join(kit, '.nvmrc'), 'utf8').trim();
  if (node.split('.')[0] !== process.versions.node.split('.')[0]) console.warn(`core kit: GuestFlow runs on Node ${node}, this is ${process.versions.node}`);
  const { core, id, dirs } = layPlugin({ kit, clone, deps });

  const problems = contractProblems(core, id);
  if (problems.length) {
    console.error(`${problems.join('\n')}\n\n${id} · core ${version} · the contract is broken, no suite run`);
    return 1;
  }

  const suites = [serverSuite(core, dirs), clientSuite(core, dirs), ...appSuites(core, clone, id)].filter(Boolean);
  const sum = (key) => suites.reduce((total, suite) => total + suite.counts[key], 0);
  const wanting = suites.flatMap((suite) => suite.counts.wanting);
  const own = fs.existsSync(path.join(clone, 'package.json')) ? readJson(path.join(clone, 'package.json')) : {};
  const reach = reachVerdict(reachingFiles(core, dirs).length, own.coreReach);
  // specs/plugins/plugin-specs-in-their-repositories.md rule 12
  const rules = cloneGate(clone);
  const ok = reach.ok && suites.every((suite) => suite.status === 0) && !rules.failures?.length;
  if (wanting.length) console.log(`\nskipped for want of another plugin:\n  ${wanting.join('\n  ')}`);
  console.log(`\n${id} · core ${version} · ${ok ? 'green' : 'RED'}`);
  console.log(`tests: ${sum('passed')} passed, ${sum('failed')} failed, ${sum('skipped')} skipped (${wanting.length} for want of another plugin)`);
  console.log(reach.line);
  console.log(rules.skipped ? `spec rule gate skipped: ${rules.skipped}` : [`spec rule gate: ${rules.failures.length ? 'RED' : 'green'}${rules.uncommitted ? ' (specs/ has uncommitted changes, not judged)' : ''}`, ...rules.failures].join('\n  '));
  if (!ok) return 1;
  // Rule 2: a red run leaves the folder to look into; a green one leaves nothing (guest-app installs 600 MB there).
  fs.rmSync(core, { recursive: true, force: true });
  return 0;
}

/** Where npm put the dependencies: inside the package (shrinkwrap) or beside it. */
const kitModules = () => path.dirname(path.dirname(createRequire(path.join(KIT, 'package.json')).resolve('vitest/package.json')));

function main(argv) {
  const modules = kitModules();
  return runKit({ kit: KIT, clone: path.resolve(argv[0] || '.'), deps: { server: modules, client: modules } });
}

const invoked = () => { try { return fs.realpathSync(process.argv[1]); } catch { return null; } };
if (process.argv[1] && invoked() === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`core kit: ${error.message}`);
    process.exit(1);
  }
}
