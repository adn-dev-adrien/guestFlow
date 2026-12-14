// specs/guest-app/guest-app.md rules 71, 87 (audit of the J-7 branch, items 3-5) — the « Commandes Mon séjour » page of the arrival SAS, hosted
// by the real dialog: the recap recalls the orders' line the server words, a cancellation (specs/sas/arrival-sas-rework.md rule 11) makes the dialog read the SAS data again
// (the page and the recap never keep the old payload), and a page whose last order was cancelled hands over to the recap.
//
// One file per subject (CLAUDE.md §9). Fixtures used by more than one subject live in ./sasFixtures.
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';

import { reservationsApi } from '../../../services/reservationsApi';
import guestAppApi from '../../guest-app/guestAppApi';
import { sasPayload, renderDialog, clickBtn } from './sasFixtures';
import { previewLikeTheServer } from './sasPreviewFake';

const api = { ...reservationsApi };

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    commitArrivalSas: vi.fn(() => Promise.resolve({ ok: true })),
    commitDepartureSas: vi.fn(() => Promise.resolve({ ok: true })),
    getReservationWeatherAlerts: vi.fn(() => Promise.resolve({ configured: false, resolved: false, department: null, alerts: [] })),
  },
}));
vi.mock('../../guest-app/guestAppApi', () => ({ default: { cancelOrder: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  api.previewArrivalSas.mockImplementation(previewLikeTheServer(api));
});

const order = {
  id: 7, deliveryLabel: 'ven. 13 nov., 18 h', itemsLabel: '2 × Cidre fermier', statusLabel: 'À régler', paid: false, totalLabel: '12 €', cancellable: true, cancelWarning: null,
};
const ORDERS = {
  orders: [order], summaryLabel: '1 commande · 12 € à percevoir', toCollect: 12, toCollectLabel: '12 €', paid: 0, paidLabel: null, recapNote: 'Commandes Mon séjour : 12 € (dans le complément d’arrivée)', changed: false,
};
const payload = (ordersAtArrival) => sasPayload({
  cleaning: { included: true, price: null },
  reservation: { cautionAmount: 0 },
  pluginData: { 'guest-app': { available: false, ...(ordersAtArrival ? { ordersAtArrival } : {}) } },
});

async function openOrdersPage() {
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  return screen.findByText('2 × Cidre fermier');
}

test('rule 71 (item 4): the recap recalls « Commandes Mon séjour : 12 € (dans le complément d\'arrivée) » in the server\'s words', async () => {
  api.getReservationSas.mockResolvedValue(payload(ORDERS));
  renderDialog({ mode: 'arrival' });
  await openOrdersPage();
  clickBtn('Suivant');
  await screen.findByText(/Récapitulatif —/);
  expect(await screen.findByText('Commandes Mon séjour : 12 € (dans le complément d’arrivée)')).toBeTruthy();
});

test('rule 9 — the list is always open, with no fold to tap', async () => {
  api.getReservationSas.mockResolvedValue(payload(ORDERS));
  renderDialog({ mode: 'arrival' });
  await openOrdersPage();
  expect(screen.queryByRole('button', { name: /1 commande/ })).toBeNull();
});

test('rule 11 — the last order cancelled: no stale page, the dialog hands over to the recap, which recalls nothing', async () => {
  api.getReservationSas.mockResolvedValueOnce(payload(ORDERS)).mockResolvedValue(payload(null));
  guestAppApi.cancelOrder.mockResolvedValue({ ordersAtArrival: null });
  renderDialog({ mode: 'arrival' });
  await openOrdersPage();
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annuler' }));
  await screen.findByText(/Récapitulatif —/);
  expect(screen.queryByText(/Commandes Mon séjour :/)).toBeNull();
});

test('rule 11 — a failed reload after a cancellation says so and keeps the step usable', async () => {
  const other = { ...ORDERS, orders: [order, { ...order, id: 9, itemsLabel: '1 × Pain' }] };
  api.getReservationSas.mockResolvedValueOnce(payload(other)).mockRejectedValue(new Error('réseau'));
  guestAppApi.cancelOrder.mockResolvedValue({ ordersAtArrival: ORDERS });
  renderDialog({ mode: 'arrival' });
  await openOrdersPage();
  fireEvent.click(screen.getAllByRole('button', { name: 'Annuler' })[1]);
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annuler' }));
  expect(await screen.findByText(/Données du sas non rechargées/)).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Suivant' })).toBeTruthy());
});
