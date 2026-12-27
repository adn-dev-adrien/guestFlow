// specs/guest-app/guest-app.md rules 37quater, 131, 132 (loop dec3 guest-shop-11) — a line sold out at order time names the article in the banner, reads gone in the cart and closes the pay button; a line
// that still has units comes down to them. And the equipment of a bath session is named by the quote's own label, so it survives an abandoned order restored.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';

const QUOTE = { lines: [{ kind: 'option', id: 11, title: 'Cidre', quantity: 1, total: 4, totalLabel: '4 €' }], total: 4, totalLabel: '4 €', needsDelivery: false };

function seedCart(lines, meta = { 'option:11': { title: 'Cidre', max: 10 } }) {
  window.localStorage.setItem('gf-guest', JSON.stringify({ 'cart:1:2099-07-06T16:00:00+02:00': { lines, meta } }));
}

describe('cart — sold out at order time', () => {
  it('names the article in the banner and removes the line when none is left', async () => {
    seedCart([{ kind: 'option', id: 11, quantity: 1 }]);
    stubApi(baseRoutes({
      'POST /orders/quote': (body, calls) => (calls.filter((c) => c.path === '/orders/quote').length > 1
        ? { ...QUOTE, lines: [{ ...QUOTE.lines[0], unavailable: true, unavailableReason: 'Épuisé', outOfStock: { left: 0, label: 'Épuisé' } }], total: 0, totalLabel: '0 €' } : QUOTE),
      'POST /orders': { status: 409, error: { code: 'OUT_OF_STOCK', message: 'Cidre — Épuisé', details: { itemKey: 'option:11', left: 0 } } },
    }));
    renderApp('/panier');
    fireEvent.click(await screen.findByRole('button', { name: 'Payer 4 €' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cidre — Épuisé');
    await waitFor(() => expect(document.querySelector('.cline.gone')).not.toBeNull());
    expect(document.querySelector('.cline.gone')).toHaveTextContent('Cidre');
    expect(screen.queryByRole('button', { name: 'Payer 4 €' })).toBeNull();
  });
});

describe('cart — bath equipment label', () => {
  it('reads the equipment label the quote gives, whatever the cart remembers of the article', async () => {
    window.localStorage.setItem('gf-guest', JSON.stringify({
      'cart:1:2099-07-06T16:00:00+02:00': { lines: [{ kind: 'resource', id: 5, sessions: [{ date: '2099-07-07', start: '10:00', end: '11:00', equipment: 2 }] }], meta: { 'resource:5': { title: 'Bain nordique' } } },
    }));
    stubApi(baseRoutes({
      'POST /orders/quote': {
        lines: [{ kind: 'resource', id: 5, title: 'Bain nordique', total: 40, totalLabel: '40 €', sessions: [{ date: '2099-07-07', start: '10:00', end: '11:00', label: 'mar. 7 juil., 10 h', equipment: 2, equipmentLabel: 'Bathrobe' }] }],
        total: 40, totalLabel: '40 €', needsDelivery: false,
      },
    }));
    renderApp('/panier');
    expect(await screen.findByText(/Bathrobe 2/)).toBeInTheDocument();
  });
});
