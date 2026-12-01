// specs/plugins/plugins-phase-1-sdk.md rule 54 (reading of 2026-12-01) — the SDK's fiche and SAS components (`components/LazyFicheComponents.jsx`)
// are in the browser's cache by the time a plugin page renders, so a suite renders them at once, as it renders the reservation fiche.
// The suspending path has a suite of its own (`components/__tests__/LazyFicheComponents.late.test.jsx`).
import { beforeEach } from 'vitest';

beforeEach(async () => {
  const lazy = await import('./components/LazyFicheComponents');
  // A suite that replaces the module with a factory of its own has no such export: Vitest throws on reading a missing one of those.
  let preload;
  try { preload = lazy.preloadFicheComponents; } catch { preload = undefined; }
  if (typeof preload === 'function') await preload();
});
