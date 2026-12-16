/**
 * Where the audit finds its helpers: the repository's own installs, nothing new in any `package.json`.
 * The parsers and the V8 → Istanbul converter come from `client/node_modules` (@babel/parser, vite, ast-v8-to-istanbul);
 * the Vitest coverage provider is installed on demand under the work dir (see `ensureVitestProvider`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WORK = path.join(ROOT, '.test-audit-work');
export const REPORT_DIR = path.join(ROOT, 'docs', 'rapports', '2026-12-test-redundancy-audit');

const clientRequire = createRequire(path.join(ROOT, 'client', 'package.json'));

export const babelParser = () => clientRequire('@babel/parser');

/**
 * The V8 → Istanbul converter comes with `@vitest/coverage-v8`, installed in the client's provider prefix (rule 2), never from
 * the client's own `node_modules`, which does not ship it.
 */
export async function loadConverter() {
  ensureVitestProvider(path.join(ROOT, 'client'));
  const entry = path.join(providerPrefix(path.join(ROOT, 'client')), 'node_modules', 'ast-v8-to-istanbul', 'dist', 'index.mjs');
  const mod = await import(pathToFileURL(entry).href);
  const vite = clientRequire('vite');
  return { convert: mod.convert, parseAst: vite.parseAst };
}

/** Where `@vitest/coverage-v8` for the Vitest of `pkgDir` lives: a prefix under the gitignored work dir, never the package's own `node_modules`. */
export const providerPrefix = (pkgDir) => path.join(WORK, 'vitest-provider', path.relative(ROOT, pkgDir).split(path.sep).join('-'));

/**
 * `@vitest/coverage-v8` at the package's own Vitest version, installed into `providerPrefix(pkgDir)` with `--ignore-scripts`
 * (specs/tech/test-redundancy-audit.md rule 2): the package's `node_modules` and lockfile are not touched. Vitest finds it through
 * the environment that `providerEnv` returns. → that environment.
 */
export function ensureVitestProvider(pkgDir) {
  const prefix = providerPrefix(pkgDir);
  const version = JSON.parse(fs.readFileSync(path.join(pkgDir, 'node_modules', 'vitest', 'package.json'), 'utf8')).version;
  const installed = path.join(prefix, 'node_modules', '@vitest', 'coverage-v8', 'package.json');
  if (!fs.existsSync(installed) || JSON.parse(fs.readFileSync(installed, 'utf8')).version !== version) {
    fs.rmSync(prefix, { recursive: true, force: true });
    fs.mkdirSync(prefix, { recursive: true });
    // Private and UNLICENSED like every package.json of the tree: the licence check walks the folders, work dir included.
    fs.writeFileSync(path.join(prefix, 'package.json'), '{"private":true,"license":"UNLICENSED"}\n');
    const r = spawnSync('npm', ['install', '--no-save', '--no-package-lock', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund', `@vitest/coverage-v8@${version}`], { cwd: prefix, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`Cannot install @vitest/coverage-v8@${version} in ${prefix}: ${r.stderr.slice(-400)}`);
  }
  // The provider's own `vitest` import must be the package's Vitest, not a second copy.
  const link = path.join(prefix, 'node_modules', 'vitest');
  if (!fs.existsSync(link)) fs.symlinkSync(fs.realpathSync(path.join(pkgDir, 'node_modules', 'vitest')), link);
  return providerEnv(prefix);
}

/** → the environment under which the package's Vitest resolves `@vitest/coverage-v8` from `prefix` (register hook + no install prompt). */
export const providerEnv = (prefix) => ({
  VITEST_SKIP_INSTALL_CHECKS: '1',
  TEST_AUDIT_PROVIDER_PREFIX: prefix,
  NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'provider-register.mjs')).href}`].filter(Boolean).join(' '),
});
