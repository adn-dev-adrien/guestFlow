// specs/guest-app/guest-app.md rules 21 and 117 (loop December 3, guest-stay-1) — the home hands the booklet to the service worker:
// every page is read once per lang:version as soon as the home knows the index, without the guest opening « Livret »;
// « Pratique » reads its list at idle too. Nothing is read without the module or without network.
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LODGING, ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';
import { placesRoutes } from './placesFixtures';

const INDEX = { version: 7, pages: [{ slug: 'arrivee', title: 'Votre arrivée' }, { slug: 'cheminee', title: 'La cheminée' }] };
const PAGE = { slug: 'x', title: 'x', blocks: [] };
const pageReads = (calls) => calls.filter((c) => c.path.startsWith('/booklet/pages/')).map((c) => c.path).sort();

afterEach(() => { vi.unstubAllGlobals(); });

describe('home — the booklet is kept for the weak coverage', () => {
  it('rule 21: every page is read once from the home, never reopened', async () => {
    const { calls } = stubApi(baseRoutes({ 'GET /booklet': INDEX, 'GET /booklet/pages/*': PAGE }));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    await waitFor(() => expect(pageReads(calls)).toEqual(['/booklet/pages/arrivee', '/booklet/pages/cheminee']), { timeout: 6000 });
  });

  it('rule 21: without the booklet module nothing is read', async () => {
    const lodging = { ...LODGING, modules: LODGING.modules.filter((m) => m.key !== 'booklet') };
    const me = { ...ME_STAY, tiles: ME_STAY.tiles.filter((t) => t.key !== 'booklet') };
    const { calls } = stubApi(baseRoutes({ 'GET /me': me, 'GET /lodging': lodging, 'GET /booklet': INDEX, 'GET /booklet/pages/*': PAGE }));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    await new Promise((r) => setTimeout(r, 2500));
    expect(pageReads(calls)).toEqual([]);
  });

  it('rule 117: « Pratique » is handed to the worker at idle once the module is shown, and only then', async () => {
    const postMessage = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller: { postMessage } } });
    try {
      stubApi(placesRoutes());
      renderApp('/');
      await screen.findByRole('heading', { name: 'Bonjour Marie' });
      await waitFor(() => expect(postMessage).toHaveBeenCalledWith({ type: 'warm', urls: [`${window.location.origin}/public/v1/guest/places`] }), { timeout: 4000 });
      postMessage.mockClear();
      cleanup();
      stubApi(baseRoutes());
      renderApp('/');
      await screen.findByRole('heading', { name: 'Bonjour Marie' });
      await new Promise((r) => setTimeout(r, 2000));
      expect(postMessage).not.toHaveBeenCalled();
    } finally {
      delete navigator.serviceWorker;
    }
  });
});
