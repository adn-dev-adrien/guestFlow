// specs/guest-app/guest-app-local-amenities.md rule 9 (R3, 2026-11-28) — offline, the page's or the map's chunk may not have loaded:
// the app keeps its frame with « Connexion nécessaire » and « Réessayer » (never a blank app), a retry loads the chunk afresh, and
// both chunks are warmed at idle once the lodging shows « Pratique ».
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { placesPageChunk } from '../chunks';
import { placesMapChunk } from '../pages/placesMapChunk';
import { renderApp, stubApi } from './guestFixtures';
import { placesRoutes } from './placesFixtures';

const chunk = vi.hoisted(() => ({ mapError: 'Failed to fetch dynamically imported module', pageFails: false, mapFails: false, pageLoads: 0, mapLoads: 0 }));

// The chunks' factories stand for the network: they reject while `Fails` says the device is offline, and count each fetch.
vi.mock('../chunks', async () => {
  const { lazyChunk } = await import('../utils/lazyChunk');
  const fetchOf = (key, load) => () => {
    chunk[`${key}Loads`] += 1;
    return chunk[`${key}Fails`] ? Promise.reject(new Error('Failed to fetch dynamically imported module')) : load();
  };
  return {
    ...(await vi.importActual('../chunks')),
    placesPageChunk: lazyChunk(fetchOf('page', () => import('../pages/PlacesPage'))),
  };
});
vi.mock('../pages/placesMapChunk', async () => {
  const { lazyChunk } = await import('../utils/lazyChunk');
  return {
    placesMapChunk: lazyChunk(() => {
      chunk.mapLoads += 1;
      return chunk.mapFails ? Promise.reject(new Error(chunk.mapError)) : Promise.resolve({ default: () => <div data-testid="map" /> });
    }),
  };
});

beforeEach(() => {
  placesPageChunk.retry();
  placesMapChunk.retry();
  chunk.mapError = 'Failed to fetch dynamically imported module'; chunk.pageFails = false; chunk.mapFails = false; chunk.pageLoads = 0; chunk.mapLoads = 0;
});

describe('« Pratique » — a chunk that cannot load', () => {
  it('the page chunk missing: the bar, « Connexion nécessaire » and « Réessayer » stay; a retry opens the page', async () => {
    chunk.pageFails = true;
    const user = userEvent.setup();
    stubApi(placesRoutes());
    renderApp('/pratique');
    expect(await screen.findByText('Connexion nécessaire')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pratique' })).toBeInTheDocument();
    chunk.pageFails = false;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByTestId('map')).toBeInTheDocument();
  });

  it('the map chunk missing: the page and its chips stay, the map slot says it, a retry draws the map', async () => {
    chunk.mapFails = true;
    const user = userEvent.setup();
    stubApi(placesRoutes());
    renderApp('/pratique');
    const retry = await screen.findByRole('button', { name: 'Réessayer' });
    expect(screen.getByRole('button', { name: /Boulangeries/ })).toBeInTheDocument();
    expect(screen.queryByTestId('map')).toBeNull();
    chunk.mapFails = false;
    await user.click(retry);
    expect(await screen.findByTestId('map')).toBeInTheDocument();
  });

  it('a retry that fails again reloads the page (a failed module fetch can stick for the life of the document)', async () => {
    chunk.pageFails = true;
    const user = userEvent.setup();
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    stubApi(placesRoutes());
    renderApp('/pratique');
    await user.click(await screen.findByRole('button', { name: 'Réessayer' }));
    expect(reload).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Réessayer' }));
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('both chunks are fetched at idle from the home, before « Pratique » is opened', async () => {
    stubApi(placesRoutes());
    renderApp('/');
    await waitFor(() => { expect(chunk.pageLoads).toBeGreaterThan(0); expect(chunk.mapLoads).toBeGreaterThan(0); }, { timeout: 4000 });
  });

  // RR2-1 (loop r2) — a map chunk with a stylesheet fails as « Unable to preload CSS »; that is a missing network too.
  it('a CSS preload failure of the map chunk shows « Réessayer », like any module fetch failure', async () => {
    chunk.mapFails = true;
    chunk.mapError = 'Unable to preload CSS for /assets/PlacesMap-x.css';
    stubApi(placesRoutes());
    renderApp('/pratique');
    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });

  it('a non-chunk error is rethrown, never dressed up as « Réessayer » / « Connexion nécessaire »', async () => {
    chunk.mapFails = true;
    chunk.mapError = 'boom';
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    stubApi(placesRoutes());
    const seen = [];
    const onError = (e) => { e.preventDefault(); seen.push(e.message || String(e.error)); };
    window.addEventListener('error', onError);
    renderApp('/pratique');
    await waitFor(() => expect(seen.join(' ')).toMatch(/boom/));
    window.removeEventListener('error', onError);
    expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
    expect(screen.queryByText('Connexion nécessaire')).toBeNull();
    quiet.mockRestore();
  });

  it('the map module carries no stylesheet: Leaflet\'s CSS rides the entry', () => {
    const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
    expect(read('../components/PlacesMap.jsx')).not.toMatch(/import\s+['"][^'"]+\.css['"]/);
    expect(read('../main.jsx')).toMatch(/import 'leaflet\/dist\/leaflet\.css'/);
    // RL3-15 (loop r3) — Leaflet's sheet comes before the app's own, so `.leaflet-container` / `.pl-map` font rules win the cascade.
    const main = read('../main.jsx');
    expect(main.indexOf("import 'leaflet/dist/leaflet.css'")).toBeLessThan(main.indexOf("import './styles.css'"));
  });
});
