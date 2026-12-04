// specs/sas/arrival-sas-rework.md rules 9-11 — the « Commandes Mon séjour » step: always open, one condensed line per order, the operator cancels
// behind a confirmation (a card order says it is not refunded).
import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';

import SasArrivalOrdersStep from '../SasArrivalOrdersStep';
import guestAppApi from '../guestAppApi';

vi.mock('../guestAppApi', () => ({ default: { cancelOrder: vi.fn() } }));

const note = {
  id: 7, deliveryLabel: 'ven. 13 nov., 18 h', itemsLabel: '2 × Petit déjeuner, 1 × Planche apéro', statusLabel: 'À régler', paid: false, totalLabel: '29 €', cancellable: true, cancelWarning: null,
};
const card = {
  id: 8, deliveryLabel: 'sam. 14 nov., 9 h', itemsLabel: '1 × Cidre', statusLabel: 'Payée', paid: true, totalLabel: '6 €', cancellable: true, cancelWarning: 'Payée par carte : pas de remboursement.',
};
const served = (orders) => ({ ordersAtArrival: { orders, toCollectLabel: '29 €', paidLabel: orders.some((o) => o.paid) ? '6 €' : null, changed: false } });

beforeEach(() => vi.clearAllMocks());

test('rules 9-10 — always open: delivery, items on one line, amount and status word; no order number', () => {
  render(<SasArrivalOrdersStep data={served([note, card])} />);
  expect(screen.getByText('ven. 13 nov., 18 h')).toBeTruthy();
  expect(screen.getByText('2 × Petit déjeuner, 1 × Planche apéro')).toBeTruthy();
  expect(screen.getByText('À régler')).toBeTruthy();
  expect(screen.getByText('Payée')).toBeTruthy();
  expect(screen.queryByText(/Commande n°/)).toBeNull();
  expect(screen.getByText('Total à percevoir')).toBeTruthy();
});

test('rule 11 — « Annuler » asks first, then cancels and reads the SAS data again', async () => {
  const onRefresh = vi.fn(() => Promise.resolve());
  guestAppApi.cancelOrder.mockResolvedValue({ ordersAtArrival: served([card]).ordersAtArrival });
  render(<SasArrivalOrdersStep data={served([note, card])} onRefresh={onRefresh} />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Annuler' })[0]);
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByText(/pas de remboursement/)).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(guestAppApi.cancelOrder).toHaveBeenCalledWith(7));
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('2 × Petit déjeuner, 1 × Planche apéro')).toBeNull());
});

test('rule 11 — a card order says it is cancelled without refund', async () => {
  render(<SasArrivalOrdersStep data={served([card])} />);
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(await screen.findByText(/Payée par carte : pas de remboursement\./)).toBeTruthy();
});

test('a refusal is said and the list stays', async () => {
  guestAppApi.cancelOrder.mockRejectedValue(new Error('Commande non modifiable.'));
  render(<SasArrivalOrdersStep data={served([note])} />);
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annuler' }));
  expect(await screen.findByText('Commande non modifiable.')).toBeTruthy();
  expect(screen.getByText('2 × Petit déjeuner, 1 × Planche apéro')).toBeTruthy();
});
