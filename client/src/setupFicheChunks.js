// specs/plugins/plugins-phase-1-sdk.md rule 54 (reading of 2026-12-01) — the SDK's fiche and SAS components (`components/LazyFicheComponents.jsx`)
// are in the browser's cache by the time a plugin page renders, so a suite renders them at once, as it renders the reservation fiche.
// The suspending path has a suite of its own (`components/__tests__/LazyFicheComponents.late.test.jsx`).
// A test file whose relative-import closure never reaches `LazyFicheComponents` cannot render one: it skips the ~1 s `ficheBundle` import.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, expect } from 'vitest';

const TARGET = path.resolve(__dirname, 'components/LazyFicheComponents.jsx');
const IMPORT = /(?:from\s*|import\s*\(\s*|import\s+|vi\.(?:mock|importActual)\(\s*)['"](\.[^'"]*)['"]/g;
const SUFFIXES = ['', '.js', '.jsx', '/index.js', '/index.jsx'];

function reachesFiche(file, seen = new Set()) {
  if (file === TARGET) return true;
  if (seen.has(file)) return false;
  seen.add(file);
  let source;
  try { source = fs.readFileSync(file, 'utf8'); } catch { return false; }
  for (const [, spec] of source.matchAll(IMPORT)) {
    const base = path.resolve(path.dirname(file), spec);
    const next = SUFFIXES.map((s) => base + s).find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
    if (next && reachesFiche(next, seen)) return true;
  }
  return false;
}

let needed;

beforeEach(async () => {
  needed ??= reachesFiche(expect.getState().testPath);
  if (!needed) return;
  const lazy = await import('./components/LazyFicheComponents');
  // A suite that replaces the module with a factory of its own has no such export: Vitest throws on reading a missing one of those.
  let preload;
  try { preload = lazy.preloadFicheComponents; } catch { preload = undefined; }
  if (typeof preload === 'function') await preload();
});
