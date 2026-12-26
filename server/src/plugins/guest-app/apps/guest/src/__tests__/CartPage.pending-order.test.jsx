// specs/guest-app/guest-app.md rule 121 (loop December 3, guest-shop-4, -7) — the card order still waiting for its payment is found again on the basket and the shop:
// « Paiement en attente — Reprendre le paiement / Revenir au panier »; the pay button sticks to the bottom of the basket.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';

const PENDING = { id: 41, status: 'awaiting_payment', paymentUrl: 'https://pay.example.test/41', lines: [{ kind: 'option', label: 'Cidre' }], payment: 'card', totalLabel: '9 €' };
const ARRIVAL = { ...PENDING, id: 42, lines: [{ kind: 'arrivalTime', label: 'Arrivée à 16 h' }] };

describe('pending card order (guest-shop-4)', () => {
  it('the empty basket names the order that waits; « Revenir au panier » gives its lines back', async () => {
    let abandoned = false;
    const { calls } = stubApi(baseRoutes({
      'GET /orders': () => ({ orders: abandoned ? [ARRIVAL] : [ARRIVAL, PENDING] }),
      'POST /orders/41/abandon': () => { abandoned = true; return { orderId: 41, status: 'abandoned', cartLines: [{ kind: 'option', id: 11, quantity: 2 }] }; },
      'POST /orders/quote': { lines: [{ kind: 'option', id: 11, title: 'Cidre', quantity: 2, total: 9, totalLabel: '9 €' }], total: 9, totalLabel: '9 €' },
    }));
    renderApp('/panier');
    expect(await screen.findByText('Paiement en attente')).toBeInTheDocument();
    expect(screen.getByText('Votre panier est vide')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revenir au panier' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/orders/41/abandon')).toBe(true));
    expect(await screen.findByRole('button', { name: 'Payer 9 €' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Paiement en attente')).toBeNull());
  });

  it('« Reprendre le paiement » goes back to the bank page', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    stubApi(baseRoutes({ 'GET /orders': { orders: [PENDING] } }));
    renderApp('/boutique');
    fireEvent.click(await screen.findByRole('button', { name: 'Reprendre le paiement' }));
    expect(assign).toHaveBeenCalledWith('https://pay.example.test/41');
    vi.unstubAllGlobals();
  });

  it('nothing is said without a waiting card order (an arrival-hour order is the home’s)', async () => {
    stubApi(baseRoutes({ 'GET /orders': { orders: [ARRIVAL, { ...PENDING, id: 43, status: 'confirmed' }] } }));
    renderApp('/panier');
    await screen.findByText('Votre panier est vide');
    expect(screen.queryByText('Paiement en attente')).toBeNull();
  });
});

describe('the pay button sticks (guest-shop-7)', () => {
  it('sits in the sticky block with its hint, so it never scrolls two screens away', async () => {
    window.localStorage.setItem('gf-guest', JSON.stringify({ 'cart:1:2099-07-06T16:00:00+02:00': { lines: [{ kind: 'option', id: 11, quantity: 2 }], meta: { 'option:11': { title: 'Cidre', max: 10 } } } }));
    stubApi(baseRoutes({ 'POST /orders/quote': { lines: [{ kind: 'option', id: 11, title: 'Cidre', quantity: 2, total: 9, totalLabel: '9 €' }], total: 9, totalLabel: '9 €' } }));
    renderApp('/panier');
    const pay = await screen.findByRole('button', { name: 'Payer 9 €' });
    expect(pay.closest('.cart-pay')).not.toBeNull();
  });
});
