// specs/guest-app/guest-app-bath-session-access.md rule 18 (loop December R1, guest-app-bath-demo-3) — the cart of « Mon bain » never speaks of a stay: no delivery time left « pendant votre séance »,
// a 0 € cart « Tout est offert : rien à payer. ».
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LODGING, SHOP, baseRoutes, renderApp, stubApi } from './guestFixtures';

afterEach(() => vi.unstubAllGlobals());

const ME = {
  kind: 'session', mode: 'session', lodging: { id: -5, name: 'Bain nordique', slug: '' }, language: 'fr', tiles: [{ key: 'shop', label: 'Boutique', order: 0 }], guest: { firstName: 'Marie' },
  session: { startsAt: '2099-07-07T19:00:00+02:00', resourceName: 'Bain nordique', dayLabel: 'mar. 7 juil.', timeLabel: '19 h–21 h', state: 'running', stateLabel: 'En cours', extend: { offered: false } },
};
const QUOTE = { lines: [{ kind: 'option', id: 10, title: 'Bière locale', quantity: 2, total: 12, totalLabel: '12 €' }], total: 12, totalLabel: '12 €', needsDelivery: true, deliverAt: null };
const SESSION_SHOP = { ...SHOP, orderCollection: 'session', noteLabel: 'Régler sur place' };
const modules = [{ key: 'shop', label: 'Boutique', order: 0 }, { key: 'orders', label: 'Commandes', order: 1 }];

function seedCart() {
  window.localStorage.setItem('gf-guest', JSON.stringify({ 'cart:-5:2099-07-07T19:00:00+02:00': { lines: [{ kind: 'option', id: 10, quantity: 2 }], meta: { 'option:10': { title: 'Bière locale', max: 6 } } } }));
}

describe('cart — « Mon bain » wording', () => {
  it('rule 18: no delivery time left speaks of the session, never of a departure', async () => {
    seedCart();
    stubApi(baseRoutes({
      'GET /me': ME,
      'GET /lodging': { ...LODGING, modules },
      'GET /shop': SESSION_SHOP,
      'POST /orders/quote': QUOTE,
      'POST /shop/delivery-slots': { needed: true, mode: 'delivery', question: 'Pour quand ?', asap: null, days: [{ date: '2099-07-07', label: 'Aujourd’hui', available: false, reasonLabel: 'Complet', times: [] }] },
    }));
    renderApp('/panier');
    expect((await screen.findAllByText('Plus aucune heure de livraison pendant votre séance.')).length).toBeGreaterThan(0);
    expect(document.body.textContent.includes('départ')).toBe(false);
  });

  it('rule 18: a 0 € cart is « Tout est offert : rien à payer. », not offered « avec votre séjour »', async () => {
    seedCart();
    stubApi(baseRoutes({
      'GET /me': ME,
      'GET /lodging': { ...LODGING, modules },
      'GET /shop': SESSION_SHOP,
      'POST /orders/quote': { ...QUOTE, total: 0, totalLabel: 'Offert', needsDelivery: false },
      'POST /shop/delivery-slots': { needed: false, days: [], asap: null },
    }));
    renderApp('/panier');
    expect(await screen.findByText('Tout est offert : rien à payer.')).toBeInTheDocument();
    expect(document.body.textContent.includes('séjour')).toBe(false);
  });
});
