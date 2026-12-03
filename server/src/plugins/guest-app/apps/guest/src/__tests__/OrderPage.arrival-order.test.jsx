// specs/guest-app/guest-app-arrival-time.md rule 15 — an arrival hour paid by card is an order of the shop (one `arrivalTime` line): the order page reads « Arrivée à 14 h »,
// the paid one says the hour is saved, and giving the payment up puts nothing in the cart and goes home.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';
import { useOrderStatus } from '../hooks/useOrderStatus';

vi.mock('../hooks/useOrderStatus', () => ({ useOrderStatus: vi.fn() }));

const CART_KEY = `cart:1:${ME_STAY.stay.arrival}`;
const ORDER = {
  id: 43,
  status: 'awaiting_payment',
  statusLabel: 'Paiement en attente',
  payment: 'card',
  lines: [{ kind: 'arrivalTime', label: 'Arrivée à 14 h', totalLabel: '48,33 €' }],
  totalLabel: '48,33 €',
  fulfilment: 'delivery',
  createdAt: '2099-07-04T10:00:00.000Z',
};
const device = () => JSON.parse(window.localStorage.getItem('gf-guest') || '{}');

beforeEach(() => {
  useOrderStatus.mockReturnValue({
    order: ORDER, error: null, polling: false, stalled: false, recheck: vi.fn(),
  });
});

describe('an arrival hour awaiting its card payment', () => {
  it('reads as its own line, not as a basket', async () => {
    stubApi(baseRoutes());
    renderApp('/commandes/43');
    expect(await screen.findByText('Arrivée à 14 h')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abandonner ce paiement' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Abandonner et revenir au panier' })).toBeNull();
  });

  it('giving it up puts nothing in the cart and goes home', async () => {
    stubApi(baseRoutes({ 'POST /orders/43/abandon': { status: 'abandoned', lines: ORDER.lines } }));
    renderApp('/commandes/43');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Abandonner ce paiement' }));
    expect(await screen.findByText('Bonjour Marie')).toBeInTheDocument();
    expect(device()[CART_KEY]).toBeUndefined();
  });

  it('paid, the confirmation says the hour is saved', async () => {
    useOrderStatus.mockReturnValue({
      order: { ...ORDER, status: 'paid', statusLabel: 'Payée' }, error: null, polling: false, stalled: false, recheck: vi.fn(),
    });
    stubApi(baseRoutes());
    renderApp('/commandes/43?confirmation=1');
    expect(await screen.findByRole('heading', { name: 'Heure d’arrivée enregistrée' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Commande envoyée')).toBeNull());
  });

  it('a bath moved alone by card is worded as a bath move, not as an arrival hour', async () => {
    useOrderStatus.mockReturnValue({
      order: { ...ORDER, status: 'paid', statusLabel: 'Payée', lines: [{ kind: 'arrivalTime', bathOnly: true, label: 'Bain 17 h → 18 h', totalLabel: '10 €' }] },
      error: null, polling: false, stalled: false, recheck: vi.fn(),
    });
    stubApi(baseRoutes());
    renderApp('/commandes/43?confirmation=1');
    expect(await screen.findByRole('heading', { name: 'Séance déplacée' })).toBeInTheDocument();
    expect(screen.getByText('Bain 17 h → 18 h')).toBeInTheDocument();
  });
});
