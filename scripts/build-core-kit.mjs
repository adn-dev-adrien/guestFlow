#!/usr/bin/env node
/**
 * The core kit: GuestFlow boxed as an npm package, so a plugin tests itself without a checkout
 * (specs/plugins/plugin-core-kit.md rules 1-4).
 *
 *   node scripts/build-core-kit.mjs [--out <dir>]     # <dir>/guestflow-core-kit.tgz (default core-kit-dist/)
 *   npm run plugin:test -- <clone>                    # the kit of this tree, on this checkout's dependencies
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Rule 1 — of the tracked files: no core test, no plugin, no screen asset, no `.gitignore` (npm would pack by it). */
export function kitFiles(tracked) {
  const plugins = tracked.map((file) => /^server\/src\/plugins\/([^/]+)\/manifest\.json$/.exec(file)?.[1]).filter(Boolean);
  const ofPlugin = new RegExp(`^(server|client)/src/plugins/(${plugins.join('|') || '(?!)'})/`);
  // `e2e/projects.js`: scripts/verify.mjs, which the runner reaches through scripts/plugin-removal.mjs, requires it.
  return tracked.filter((file) => (/^(server|client|scripts)\//.test(file) || file === '.nvmrc' || file === 'e2e/projects.js')
    && !/\.test\.[cm]?[jt]sx?$|(^|\/)\.gitignore$|\.(png|jpe?g|gif|webp|ico|mp4)$/.test(file)
    && !ofPlugin.test(file));
}

/** Rule 2 — `[{ pkg, lock }]` (server, client) → name → the exact version its lockfile holds. */
export function kitDependencies(sides) {
  const out = {};
  for (const { pkg, lock } of sides) {
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
      const { version } = lock.packages[`node_modules/${name}`];
      if (out[name] && out[name] !== version) throw new Error(`${name}: the server locks ${out[name]}, the client ${version}`);
      out[name] = version;
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export const sidesOf = (root) => ['server', 'client'].map((side) => ({
  pkg: readJson(path.join(root, side, 'package.json')), lock: readJson(path.join(root, side, 'package-lock.json')),
}));

/** Lays the kit's content in `dir`; returns its package.json. */
export function stageKit(dir, root = ROOT) {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'server', 'client', 'scripts', '.nvmrc', 'e2e/projects.js'], { cwd: root, encoding: 'utf8' }).split('\0');
  for (const file of kitFiles(tracked.filter(Boolean))) {
    if (!fs.existsSync(path.join(root, file))) continue;
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(dir, file));
  }
  const pkg = {
    name: 'guestflow-core-kit',
    version: readJson(path.join(root, 'package.json')).version,
    license: 'UNLICENSED',
    bin: { 'guestflow-core-kit': 'scripts/core-kit/run.mjs' },
    dependencies: kitDependencies(sidesOf(root)),
  };
  fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  return pkg;
}

/** The transitive versions too: a lock seeded from the two of the tree, completed by npm, then shipped as a shrinkwrap. */
function freeze(dir, pkg) {
  const locks = ['client', 'server'].map((side) => readJson(path.join(ROOT, side, 'package-lock.json')).packages);
  const seed = {
    name: pkg.name, version: pkg.version, lockfileVersion: 3, requires: true,
    packages: { ...locks[0], ...locks[1], '': { name: pkg.name, version: pkg.version, dependencies: pkg.dependencies, bin: pkg.bin } },
  };
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(seed));
  // The one network step, run again once when the registry does not answer: a release builds the kit after its tag.
  execFileSync(path.join(ROOT, 'scripts/ci-retry.sh'), ['npm', 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
  execFileSync('npm', ['shrinkwrap'], { cwd: dir, stdio: 'inherit' });
}

async function main(argv) {
  const test = argv[0] === '--test';
  if (test && !argv[1]) throw new Error('usage: npm run plugin:test -- <clone>');
  const out = path.resolve(argv[0] === '--out' && argv[1] ? argv[1] : path.join(ROOT, 'core-kit-dist'));
  if (!test && argv.length && !(argv[0] === '--out' && argv[1])) throw new Error('usage: build-core-kit.mjs [--out <dir>]');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'guestflow-core-kit-'));
  try {
    const pkg = stageKit(stage);
    if (test) {
      const { runKit } = await import('./core-kit/run.mjs');
      const clone = path.resolve(process.env.INIT_CWD || process.cwd(), argv[1]);
      return runKit({ kit: stage, clone, deps: { server: path.join(ROOT, 'server', 'node_modules'), client: path.join(ROOT, 'client', 'node_modules') } });
    }
    freeze(stage, pkg);
    fs.mkdirSync(out, { recursive: true });
    const name = execFileSync('npm', ['pack', '--pack-destination', out], { cwd: stage, encoding: 'utf8' }).trim().split('\n').pop();
    fs.renameSync(path.join(out, name), path.join(out, 'guestflow-core-kit.tgz'));
    console.log(`core kit ${pkg.version} : ${path.join(out, 'guestflow-core-kit.tgz')}`);
    return 0;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(`build-core-kit: ${error.message}`);
    process.exit(1);
  }
}
