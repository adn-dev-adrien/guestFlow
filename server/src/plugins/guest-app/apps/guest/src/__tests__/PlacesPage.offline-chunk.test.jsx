// specs/guest-app/guest-app-local-amenities.md rule 9 (R3, 2026-11-28) — offline, the page's or the map's chunk may not have loaded:
// the app keeps its frame with « Connexion nécessaire » and « Réessayer » (never a blank app), a retry loads the chunk afresh, and
// both chunks are warmed at idle once the lodging shows « Pratique ».
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { placesMapChunk, placesPageChunk } from '../chunks';
import { renderApp, stubApi } from './guestFixtures';
import { placesRoutes } from './placesFixtures';

const chunk = vi.hoisted(() => ({ pageFails: false, mapFails: false, pageLoads: 0, mapLoads: 0 }));

// The chunks' factories stand for the network: they reject while `Fails` says the device is offline, and count each fetch.
vi.mock('../chunks', async () => {
  const { lazyChunk } = await import('../utils/lazyChunk');
  const fetchOf = (key, load) => () => {
    chunk[`${key}Loads`] += 1;
    return chunk[`${key}Fails`] ? Promise.reject(new Error('Failed to fetch dynamically imported module')) : load();
  };
  return {
    placesPageChunk: lazyChunk(fetchOf('page', () => import('../pages/PlacesPage'))),
    placesMapChunk: lazyChunk(fetchOf('map', () => Promise.resolve({ default: () => <div data-testid="map" /> }))),
  };
});

beforeEach(() => {
  placesPageChunk.retry();
  placesMapChunk.retry();
  chunk.pageFails = false; chunk.mapFails = false; chunk.pageLoads = 0; chunk.mapLoads = 0;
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

  it('both chunks are fetched at idle from the home, before « Pratique » is opened', async () => {
    stubApi(placesRoutes());
    renderApp('/');
    await waitFor(() => { expect(chunk.pageLoads).toBeGreaterThan(0); expect(chunk.mapLoads).toBeGreaterThan(0); }, { timeout: 4000 });
  });
});
