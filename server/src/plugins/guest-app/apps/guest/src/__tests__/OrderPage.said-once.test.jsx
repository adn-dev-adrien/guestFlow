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
  it('rule 119: a cancelled note order (no onSiteLabel from the server) says « Annulée » once, never as a payment step', async () => {
    const { onSiteLabel, ...rest } = ORDER;
    useOrderStatus.mockReturnValue({ order: { ...rest, status: 'cancelled', statusLabel: 'Annulée' }, error: null, polling: false, stalled: false, recheck: vi.fn() });
    stubApi(baseRoutes());
    renderApp('/commandes/3');
    await screen.findByText('Annulée');
    expect(screen.getAllByText('Annulée')).toHaveLength(1);
    expect(screen.queryByText('Sur votre note')).toBeNull();
  });
});

describe('the order page, the arrival and the delivery', () => {
  it('rule 119: an arrival-collected stay order says « À régler à l\'arrivée » in its timeline (the server\'s onSiteLabel), once', async () => {
    useOrderStatus.mockReturnValue({ order: { ...ORDER, collectAt: 'arrival', statusLabel: 'À régler à l\'arrivée', onSiteLabel: 'À régler à l\'arrivée' }, error: null, polling: false, stalled: false, recheck: vi.fn() });
    stubApi(baseRoutes());
    renderApp('/commandes/3');
    await screen.findByText('Reçue');
    expect(screen.getAllByText('À régler à l\'arrivée')).toHaveLength(1);
    expect(screen.queryByText('Sur votre note')).toBeNull();
  });
  it('rule 119: the delivery time is the timeline\'s « En préparation » step on the detail, the chip in a list row', async () => {
    const delivered = { ...ORDER, deliverAt: '2099-07-04T20:00:00.000Z', deliveryLabel: 'Prévue sam. 4 juil., 20 h' };
    useOrderStatus.mockReturnValue({ order: delivered, error: null, polling: false, stalled: false, recheck: vi.fn() });
    stubApi(baseRoutes());
    renderApp('/commandes/3');
    await screen.findByText('Reçue');
    expect(screen.getAllByText('Prévue sam. 4 juil., 20 h')).toHaveLength(1);
    const { container } = render(<OrderCard order={delivered} compact />);
    expect(within(container).getByText('Prévue sam. 4 juil., 20 h')).toBeInTheDocument();
  });
});

describe('the order page, promise and card payment (round 3, guest-app-stay-d1)', () => {
  it('rule 119: a standing order with a promise says the delivery time once, in the promise, never again in the timeline', async () => {
    const standing = {
      ...ORDER, deliverAt: '2099-07-04T18:00:00.000Z', deliveryLabel: 'Prévue sam. 4 juil., 18 h', promise: 'Livrée à La Granja aujourd’hui vers 18 h',
    };
    useOrderStatus.mockReturnValue({ order: standing, error: null, polling: false, stalled: false, recheck: vi.fn() });
    stubApi(baseRoutes());
    renderApp('/commandes/3');
    await screen.findByText('Reçue');
    expect(screen.getByText('Livrée à La Granja aujourd’hui vers 18 h')).toBeInTheDocument();
    expect(screen.queryByText('Prévue sam. 4 juil., 18 h')).toBeNull();
    expect(screen.getByText('En préparation')).toBeInTheDocument();
  });
  it('rule 119: an order awaiting its card says « Paiement par carte en attente » once', async () => {
    const waiting = { ...ORDER, status: 'awaiting_payment', payment: 'card', statusLabel: 'En attente de paiement', notices: [] };
    useOrderStatus.mockReturnValue({ order: waiting, error: null, polling: false, stalled: false, recheck: vi.fn() });
    stubApi(baseRoutes());
    renderApp('/commandes/3');
    await screen.findByText('Reçue');
    expect(screen.getAllByText('Paiement par carte en attente')).toHaveLength(1);
  });
});

describe('the orders list', () => {
  it('rule 119: a list row keeps its title and its status chip', () => {
    const { container } = render(<OrderCard order={ORDER} compact />);
    expect(within(container).getByText('Commande n° 3')).toBeInTheDocument();
    expect(within(container).getByText('À régler sur place')).toBeInTheDocument();
  });
});
