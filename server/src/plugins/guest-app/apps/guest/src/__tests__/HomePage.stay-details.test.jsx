// specs/guest-app/guest-app.md rule 120 (loop December 3, guest-stay-4, -5, -7, genericity-2) — the hero is read at the screen's size; booklet cards
// carry no lodging name; a highlight whose page has no cover has no thumbnail; the farewell and the brand carry the establishment the server names.
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LODGING, ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

afterEach(() => { window.localStorage.clear(); vi.unstubAllGlobals(); });

const SIZES = { 400: '/uploads/guest-app/h-400.webp', 800: '/uploads/guest-app/h-800.webp', 1600: '/uploads/guest-app/h.webp' };
const INDEX = { version: 1, pages: [{ slug: 'arrivee', title: 'Votre arrivée', cover: null }, { slug: 'depart', title: 'Votre départ', cover: null }] };

describe('home — what the guest sees of the lodging', () => {
  it('rule 120: the hero asks for the 400 / 800 / 1600 px copies', async () => {
    stubApi(baseRoutes({ 'GET /lodging': { ...LODGING, heroUrl: SIZES[1600], heroSizes: SIZES } }));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    const img = document.querySelector('.hero img');
    expect(img.getAttribute('srcset')).toBe(Object.entries(SIZES).map(([w, u]) => `${u} ${w}w`).join(', '));
  });

  it('rule 120: the booklet strip and the booklet index print no lodging name on their cards', async () => {
    stubApi(baseRoutes({ 'GET /booklet': INDEX }));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    const strip = await waitStrip();
    expect(within(strip).getAllByText(/Votre/).length).toBe(2);
    expect(strip.querySelectorAll('small').length).toBe(0);
  });

  it('rule 120: a highlight whose page has no cover has no thumbnail', async () => {
    stubApi(baseRoutes({ 'GET /me': { ...ME_STAY, highlight: { key: 'departure', text: 'Départ demain : les consignes', module: 'booklet', page: 'depart' } } }));
    renderApp('/');
    const card = (await screen.findByText('Départ demain : les consignes')).closest('.moment');
    expect(card.querySelector('.ph')).toBeNull();
    expect(card).toHaveClass('bare');
  });

  it('rule 120: the farewell and the brand carry the establishment the server names', async () => {
    window.localStorage.setItem('gf-guest', JSON.stringify({ ended: true }));
    stubApi(baseRoutes({
      'GET /me': { mode: 'visitor', appName: 'Riverside Cabins', lodging: { id: 1, name: 'La Granja', slug: 'la-granja' }, language: 'fr', tiles: [], welcome: 'Bienvenue' },
      'GET /lodging': { ...LODGING, modules: [{ key: 'booklet', label: 'Livret', order: 0 }] },
    }));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Merci pour votre séjour au Riverside Cabins.' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Solio/);
  });
});

async function waitStrip() {
  return screen.findByText('Votre arrivée').then((el) => el.closest('.strip'));
}
