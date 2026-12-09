// specs/guest-app/guest-app.md rule 41ter (loop December R2, DD6) — an order whose delivery time moved after its payment states the move once, by the card's notice « Livraison décalée au … »:
// the page prints no second sentence of its own.
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { useOrderStatus } from '../hooks/useOrderStatus';

vi.mock('../hooks/useOrderStatus', () => ({ useOrderStatus: vi.fn() }));

const ORDER = {
  id: 44, status: 'paid', statusLabel: 'Payée', payment: 'card', lines: [{ kind: 'option', label: '1 × Bière', totalLabel: '6 €' }], totalLabel: '6 €', fulfilment: 'delivery',
  createdAt: '2099-07-04T10:00:00.000Z', deliverAt: '2099-07-04T18:00:00.000Z', notices: ['Livraison décalée au 4 juil. à 20 h'], promise: null, deliveryLabel: 'Livraison 20 h',
};

beforeEach(() => {
  useOrderStatus.mockReturnValue({
    order: ORDER, error: null, polling: false, stalled: false, recheck: vi.fn(),
  });
});

describe('a late-paid order', () => {
  it('the order page says it moved once', async () => {
    stubApi(baseRoutes());
    renderApp('/commandes/44');
    expect(await screen.findByText('Livraison décalée au 4 juil. à 20 h')).toBeInTheDocument();
    expect(document.body.textContent.includes('un peu plus tard')).toBe(false);
  });
  it('the confirmation says it moved once', async () => {
    stubApi(baseRoutes());
    renderApp('/commandes/44?confirmation=1');
    expect(await screen.findAllByText('Livraison décalée au 4 juil. à 20 h')).toHaveLength(1);
  });
});
