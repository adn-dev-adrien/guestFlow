/**
 * Where the audit finds its helpers: the repository's own installs, nothing new in any `package.json`.
 * The parsers and the V8 → Istanbul converter come from `client/node_modules` (@babel/parser, vite, ast-v8-to-istanbul);
 * the Vitest coverage provider is installed on demand with `--no-save` (see `ensureVitestProvider`).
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

export const importFromClient = (spec, entry) => import(pathToFileURL(path.join(ROOT, 'client', 'node_modules', spec, entry)).href);

export async function loadConverter() {
  const mod = await importFromClient('ast-v8-to-istanbul', 'dist/index.mjs');
  const vite = clientRequire('vite');
  return { convert: mod.convert, parseAst: vite.parseAst };
}

/** `@vitest/coverage-v8` at the package's own Vitest version, installed with `--no-save` when missing. */
export function ensureVitestProvider(pkgDir) {
  const nm = path.join(pkgDir, 'node_modules');
  if (fs.existsSync(path.join(nm, '@vitest', 'coverage-v8', 'package.json'))) return;
  const version = JSON.parse(fs.readFileSync(path.join(nm, 'vitest', 'package.json'), 'utf8')).version;
  const r = spawnSync('npm', ['install', '--no-save', '--no-package-lock', '--no-audit', '--no-fund', `@vitest/coverage-v8@${version}`], { cwd: pkgDir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Cannot install @vitest/coverage-v8@${version} in ${pkgDir}: ${r.stderr.slice(-400)}`);
}
