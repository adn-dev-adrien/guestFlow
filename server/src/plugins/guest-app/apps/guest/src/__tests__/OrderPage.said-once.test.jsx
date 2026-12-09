// specs/guest-app/guest-app.md rule 119 (loop December 2 round 2, guest-app-stay-c2, DD6) — the order page says each thing once: the number lives in the bar
// (not again as the card's title), and the payment is the timeline's step, not also a status chip. Lists keep the chip.
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import OrderCard from '../components/OrderCard';
import { useOrderStatus } from '../hooks/useOrderStatus';

vi.mock('../hooks/useOrderStatus', () => ({ useOrderStatus: vi.fn() }));

const ORDER = {
  id: 3, status: 'confirmed', statusLabel: 'À régler sur place', payment: 'note', onSiteLabel: 'À régler sur place', lines: [{ kind: 'option', label: '1 × Une heure de plus', totalLabel: '30 €' }],
  totalLabel: '30 €', createdAt: '2099-07-04T10:00:00.000Z', notices: [], promise: null,
};

beforeEach(() => {
  useOrderStatus.mockReturnValue({ order: ORDER, error: null, polling: false, stalled: false, recheck: vi.fn() });
});

describe('the order page', () => {
  it('rule 119: the number is said once (the bar), the payment once (the timeline)', async () => {
    stubApi(baseRoutes());
    renderApp('/commandes/3');
    await screen.findByText('Reçue');
    expect(screen.getAllByText('Commande n° 3')).toHaveLength(1);
    expect(screen.getAllByText('À régler sur place')).toHaveLength(1);
  });
  it('rule 119: a cancelled order keeps its status chip', async () => {
    useOrderStatus.mockReturnValue({ order: { ...ORDER, status: 'cancelled', statusLabel: 'Annulée' }, error: null, polling: false, stalled: false, recheck: vi.fn() });
    stubApi(baseRoutes());
    renderApp('/commandes/3');
    expect(await screen.findByText('Annulée')).toBeInTheDocument();
  });
});

describe('the orders list', () => {
  it('rule 119: a list row keeps its title and its status chip', () => {
    const { container } = render(<OrderCard order={ORDER} compact />);
    expect(within(container).getByText('Commande n° 3')).toBeInTheDocument();
    expect(within(container).getByText('À régler sur place')).toBeInTheDocument();
  });
});
