// specs/guest-app/guest-app-bath-session-access.md rule 9bis — « Mon bain » is drawn by the lodgings' home: the same grid on a wide screen, « En cours », the booklet strip only with the
// booklet module on, and the ended screen of the lodgings (EndedHome) with the bath's words and its two actions.
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { BATH_LODGING, CARD, demoBathMe } from './demoBathFixtures';

const BOOKLET = { version: 1, pages: [{ slug: 'venir', title: 'Comment venir', cover: null }] };
const ORDERS = { orders: [{ id: 12, status: 'confirmed', inProgress: true, promise: 'Livré à 15 h 30', statusLabel: 'Confirmée' }] };
const ESTATE = { eyebrow: 'Itinéraire', title: 'Venir au domaine', detail: 'Domaine Solio', action: 'Ouvrir l’itinéraire', links: { google: 'https://www.google.com/maps/dir/?api=1&destination=1,2' } };

const bathMe = (over = {}) => demoBathMe({
  demo: undefined,
  tiles: [{ key: 'shop', label: 'Boutique', order: 0 }, { key: 'booklet', label: 'Infos pratiques', order: 1 }],
  session: { ...CARD, comeToEstate: ESTATE },
  ...over,
});
const lodgingWith = (keys) => ({ ...BATH_LODGING, modules: keys.map((key, order) => ({ key, label: key, order })) });
const routes = (over = {}) => baseRoutes({
  'GET /me': bathMe(), 'GET /lodging': lodgingWith(['session', 'shop', 'booklet', 'orders']), 'GET /me/session': { ...CARD, comeToEstate: ESTATE }, 'GET /orders': ORDERS, 'GET /booklet': BOOKLET, ...over,
});
const wide = (desk) => {
  window.matchMedia = vi.fn((query) => ({
    matches: query.includes('1200') ? desk : query.includes('900'), media: query, addEventListener: () => {}, removeEventListener: () => {},
  }));
};

afterEach(() => { delete window.matchMedia; });

describe('« Mon bain » inside the lodgings’ home (rule 9bis)', () => {
  it('on a wide screen: the card on top, then the shared two-column grid — tiles and « Venir au domaine » left, « Commandes en cours » and the strip right', async () => {
    wide(false);
    stubApi(routes());
    renderApp('/');
    await screen.findByText('Comment venir');
    const grid = document.querySelector('.homegrid');
    expect(grid).not.toBeNull();
    const [left, right] = grid.children;
    expect(within(left).getByText('Venir au domaine')).toBeInTheDocument();
    expect(left.querySelector('.tiles')).not.toBeNull();
    expect(within(right).getByText('Commandes en cours')).toBeInTheDocument();
    expect(within(right).getByText('Comment venir')).toBeInTheDocument();
    expect(grid.previousElementSibling).toHaveClass('stay', 'session');
  });

  it('on a phone there is no grid, and the blocks keep their order', async () => {
    stubApi(routes());
    renderApp('/');
    await screen.findByText('Comment venir');
    expect(document.querySelector('.homegrid')).toBeNull();
  });

  it('« Commandes en cours » shows the latest order in progress and opens it', async () => {
    stubApi(routes());
    renderApp('/');
    expect(await screen.findByText('Commande n° 12')).toBeInTheDocument();
    expect(screen.getByText('Livré à 15 h 30')).toBeInTheDocument();
  });

  it('no order in progress: no « Commandes en cours » block', async () => {
    stubApi(routes({ 'GET /orders': { orders: [{ id: 3, status: 'delivered', inProgress: false }] } }));
    renderApp('/');
    await screen.findByText('Comment venir');
    expect(screen.queryByText('Commande n° 3')).toBeNull();
    expect(screen.queryByText('Commandes en cours')).toBeNull();
  });

  it('the booklet strip follows the space’s booklet module: off, no strip and no request', async () => {
    const { calls } = stubApi(routes({
      'GET /me': bathMe({ tiles: [{ key: 'shop', label: 'Boutique', order: 0 }] }),
      'GET /lodging': lodgingWith(['session', 'shop', 'orders']),
    }));
    renderApp('/');
    await screen.findByText('Commande n° 12');
    expect(screen.queryByText('Comment venir')).toBeNull();
    expect(calls.some((c) => c.path === '/booklet')).toBe(false);
  });

  it('ended: the lodgings’ farewell screen over the still home, the bath’s words, two actions — the first one primary', async () => {
    const ended = {
      thanks: 'Merci pour votre passage au Domaine Solio.',
      actions: [{ key: 'gift', label: 'Offrir un bon cadeau', url: 'https://site.example.test/bons' }, { key: 'book', label: 'Réserver une autre séance', url: 'https://site.example.test/bain' }],
    };
    stubApi(routes({ 'GET /me': bathMe({ mode: 'ended', ended, session: undefined }) }));
    renderApp('/');
    expect(await screen.findByText('Merci pour votre passage au Domaine Solio.')).toBeInTheDocument();
    expect(document.querySelector('.endedhome .still[aria-hidden="true"]')).not.toBeNull();
    const gift = screen.getByRole('link', { name: 'Offrir un bon cadeau' });
    expect(gift).toHaveAttribute('href', 'https://site.example.test/bons');
    expect(gift).toHaveClass('primary');
    expect(screen.getByRole('link', { name: 'Réserver une autre séance' })).not.toHaveClass('primary');
    expect(document.querySelector('.endedhome .hero')).toHaveTextContent('Mon bain');
    expect(screen.queryByText('Venir au domaine')).toBeNull();
  });
});
