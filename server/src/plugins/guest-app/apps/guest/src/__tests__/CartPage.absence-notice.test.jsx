// specs/pricing/hourly-absences.md rule 12bis — the cart carries the server's notice, including when its articles ask no delivery time.
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LODGING, SHOP, baseRoutes, renderApp, stubApi } from './guestFixtures';

const ME = {
  kind: 'session', mode: 'session', lodging: { id: -5, name: 'Bain nordique', slug: '' }, language: 'fr', tiles: [{ key: 'shop', label: 'Boutique', order: 0 }], guest: { firstName: 'Marie' },
  session: { startsAt: '2099-07-07T19:00:00+02:00', resourceName: 'Bain nordique', dayLabel: 'mar. 7 juil.', timeLabel: '19 h–21 h', state: 'running', stateLabel: 'En cours', extend: { offered: false } },
};
const NOTICE = 'Vos articles seront disponibles à partir du mar. 7 juil. à 20 h. Vous pouvez commander dès maintenant.';
const QUOTE = { lines: [{ kind: 'option', id: 10, title: 'Bière locale', quantity: 2, total: 12, totalLabel: '12 €' }], total: 12, totalLabel: '12 €', needsDelivery: false, deliverAt: null };

describe('cart — the reopening notice', () => {
  it('rule 12bis: shows it and still lets the guest order', async () => {
    window.localStorage.setItem('gf-guest', JSON.stringify({ 'cart:-5:2099-07-07T19:00:00+02:00': { lines: [{ kind: 'option', id: 10, quantity: 2 }], meta: { 'option:10': { title: 'Bière locale', max: 6 } } } }));
    stubApi(baseRoutes({
      'GET /me': ME,
      'GET /lodging': { ...LODGING, modules: [{ key: 'shop', label: 'Boutique', order: 0 }, { key: 'orders', label: 'Commandes', order: 1 }] },
      'GET /shop': { ...SHOP, orderCollection: 'session', noteLabel: 'Régler sur place', service: { openNow: false, away: true, nextOpening: '2099-07-07T20:00:00+02:00', bannerLabel: NOTICE } },
      'POST /orders/quote': QUOTE,
      'POST /shop/delivery-slots': { needed: false, days: [], asap: null },
    }));
    renderApp('/panier');
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Payer 12 €' })).toBeEnabled();
  });
});
