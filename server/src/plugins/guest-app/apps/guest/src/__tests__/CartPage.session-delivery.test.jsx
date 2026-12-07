// specs/guest-app/guest-app-bath-session-access.md rules 16, 18 — the cart of « Mon bain »: the second way to pay is « Régler sur place » (never « note » or « séjour »), and a delivery time
// outside the session is refused by the server in its own words, which the cart shows.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LODGING, SHOP, baseRoutes, renderApp, stubApi } from './guestFixtures';

const ME = {
  kind: 'session', mode: 'session', lodging: { id: -5, name: 'Bain nordique', slug: '' }, language: 'fr', tiles: [{ key: 'shop', label: 'Boutique', order: 0 }], guest: { firstName: 'Marie' },
  session: { startsAt: '2099-07-07T19:00:00+02:00', resourceName: 'Bain nordique', dayLabel: 'mar. 7 juil.', timeLabel: '19 h–21 h', state: 'running', stateLabel: 'En cours', extend: { offered: false } },
};
const QUOTE = { lines: [{ kind: 'option', id: 10, title: 'Bière locale', quantity: 2, total: 12, totalLabel: '12 €' }], total: 12, totalLabel: '12 €', needsDelivery: true, deliverAt: null };
const DELIVERY = {
  needed: true, mode: 'delivery', question: 'Pour quand ?', asap: null,
  days: [{ date: '2099-07-07', label: 'Aujourd’hui', available: true, times: [{ at: '2099-07-07T18:00:00.000Z', label: '20 h' }] }],
};
const SESSION_SHOP = { ...SHOP, orderCollection: 'session', noteLabel: 'Régler sur place' };

function seedCart() {
  window.localStorage.setItem('gf-guest', JSON.stringify({ 'cart:-5:2099-07-07T19:00:00+02:00': { lines: [{ kind: 'option', id: 10, quantity: 2 }], meta: { 'option:10': { title: 'Bière locale', max: 6 } } } }));
}

describe('cart — « Mon bain »', () => {
  it('rule 18: the choice is « Payer par carte » or « Régler sur place », with words that never say « note » nor « séjour »', async () => {
    seedCart();
    stubApi(baseRoutes({ 'GET /me': ME, 'GET /lodging': { ...LODGING, modules: [{ key: 'shop', label: 'Boutique', order: 0 }, { key: 'orders', label: 'Commandes', order: 1 }] }, 'GET /shop': SESSION_SHOP, 'POST /orders/quote': { ...QUOTE, needsDelivery: false }, 'POST /shop/delivery-slots': { needed: false, days: [], asap: null } }));
    renderApp('/panier');
    await screen.findByRole('button', { name: 'Payer 12 €' });
    fireEvent.click(screen.getByRole('radio', { name: /Régler sur place/ }));
    expect(await screen.findByRole('button', { name: 'Régler sur place · 12 €' })).toBeEnabled();
    const page = document.body.textContent.toLowerCase();
    expect(page.includes('note')).toBe(false);
    expect(page.includes('séjour')).toBe(false);
  });

  it('rule 16: a time outside the session is refused by the server (DELIVERY_OUTSIDE_SESSION) and the cart shows its sentence', async () => {
    seedCart();
    stubApi(baseRoutes({
      'GET /me': ME,
      'GET /lodging': { ...LODGING, modules: [{ key: 'shop', label: 'Boutique', order: 0 }, { key: 'orders', label: 'Commandes', order: 1 }] },
      'GET /shop': SESSION_SHOP,
      'POST /orders/quote': () => ({ ...QUOTE, deliverAt: '2099-07-07T18:00:00.000Z' }),
      'POST /shop/delivery-slots': DELIVERY,
      'POST /orders': { status: 409, error: { code: 'DELIVERY_OUTSIDE_SESSION', message: 'Hors de votre séance (19 h–21 h).' } },
    }));
    renderApp('/panier');
    fireEvent.click(await screen.findByRole('button', { name: '20 h' }));
    fireEvent.click(await screen.findByRole('radio', { name: /Régler sur place/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Régler sur place · 12 €' }));
    expect(await screen.findByText('Hors de votre séance (19 h–21 h).')).toBeInTheDocument();
  });
});
