import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import DialogProvider from '../../../components/DialogProvider';
import ReservationReconciliationCard from '../ReservationReconciliationCard';
import { item, proposed, gap, done, bankSide } from './reconciliationFixtures';

// specs/accounting/qonto-bank-reconciliation.md rules 25–27, 33, 39 — the fiche's card draws the server's block,
// confirms / discards / undoes on the spot and reloads the fiche after a write; nothing without a block.

vi.mock('../../../services/paymentsApi', () => ({ __esModule: true, paymentsApi: { confirmReconciliation: vi.fn(), discardReconciliation: vi.fn(), undoReconciliation: vi.fn() } }));
import { paymentsApi } from '../../../services/paymentsApi';

const block = (over = {}) => ({
  // date-literal-ok: a stored read stamp, never compared with today
  lastReadAt: '2026-10-23T08:00:00.000Z', lastError: null, reservationId: 7, lines: [item()], unclaimedCount: 0, ...over,
});
const renderCard = (props = {}) => render(
  <DialogProvider>
    <ReservationReconciliationCard reservationId={7} pluginBlocks={{ 'online-payment': block() }} reloadFinance={vi.fn().mockResolvedValue()} {...props} />
  </DialogProvider>,
);

beforeEach(() => { vi.clearAllMocks(); });

test('renders nothing without a block (out of scope, Qonto not connected)', () => {
  const { container } = renderCard({ pluginBlocks: {} });
  expect(container.textContent).toBe('');
});

test('draws one line per receipt with the server wording', () => {
  renderCard({ pluginBlocks: { 'online-payment': block({ lines: [gap(), item({ key: '7|deposit', label: 'Acompte' })] }) } });
  expect(screen.getByText('Rapprochement bancaire')).toBeTruthy();
  expect(screen.getByText('Écart de montant')).toBeTruthy();
  expect(screen.getByText(/Le virement fait 1 103,94 €, la fiche attend 103,94 €/)).toBeTruthy();
  expect(screen.getByText('Acompte')).toBeTruthy();
});

test('Confirmer sends the proposal\'s allocations, then reloads the fiche', async () => {
  paymentsApi.confirmReconciliation.mockResolvedValue({ ok: true, marked: [{ reservationId: 7, ledgerKey: 'balance', date: '2026-11-12' }] });
  const reloadFinance = vi.fn().mockResolvedValue();
  renderCard({ pluginBlocks: { 'online-payment': block({ lines: [proposed()] }) }, reloadFinance });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
  await waitFor(() => expect(paymentsApi.confirmReconciliation).toHaveBeenCalledWith({
    transactionId: 'tx-1', allocations: [{ reservationId: 7, ledgerKey: 'balance', amountCents: 59658 }],
  }));
  await waitFor(() => expect(reloadFinance).toHaveBeenCalled());
});

test('Écarter names the pair; Défaire undoes the credit', async () => {
  paymentsApi.discardReconciliation.mockResolvedValue({ ok: true });
  paymentsApi.undoReconciliation.mockResolvedValue({ ok: true, restored: [], untouched: [] });
  renderCard({ pluginBlocks: { 'online-payment': block({ lines: [proposed(), done({ key: '7|deposit', ledgerKey: 'deposit', label: 'Acompte', bank: [{ ...bankSide({ transactionId: 'tx-2' }), allocatedCents: 30000 }] })] }) } });
  fireEvent.click(screen.getByRole('button', { name: 'Écarter' }));
  await waitFor(() => expect(paymentsApi.discardReconciliation).toHaveBeenCalledWith({ transactionId: 'tx-1', reservationId: 7, ledgerKey: 'balance' }));
  fireEvent.click(screen.getByRole('button', { name: 'Défaire' }));
  await waitFor(() => expect(paymentsApi.undoReconciliation).toHaveBeenCalledWith('tx-2'));
});

test('a refusal of the core is worded and the card stays', async () => {
  paymentsApi.confirmReconciliation.mockRejectedValue(Object.assign(new Error('Le montant a changé entre-temps : relire la fiche.'), { code: 'AMOUNT_CHANGED' }));
  renderCard({ pluginBlocks: { 'online-payment': block({ lines: [proposed()] }) } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
  expect(await screen.findByText('Le montant a changé entre-temps : relire la fiche.')).toBeTruthy();
});

test('payment-row-status rule 13 — the card draws only what the server kept: action lines, no « tout est rapproché » fold', () => {
  renderCard({ pluginBlocks: { 'online-payment': block({ lines: [gap()] }) } });
  expect(screen.queryByText('Tout est rapproché.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Voir le détail' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Rattacher des virements' })).toBeTruthy();
});

test('payment-row-status rule 13 — no block when nothing asks for an action: nothing drawn', () => {
  const { container } = renderCard({ pluginBlocks: { 'online-payment': null } });
  expect(container.textContent).toBe('');
});

test('payment-row-status rule 13 — a block without line (a due awaited, a failed read) draws only the footer and the read error', () => {
  renderCard({ pluginBlocks: { 'online-payment': block({ lines: [], lastError: { message: 'boom', at: '2026-10-23T08:00:00.000Z' } }) } }); // date-literal-ok: a stored stamp
  expect(screen.getByText('Rapprochement bancaire')).toBeTruthy();
  expect(screen.getByText(/Lecture du compte impossible.* · boom/)).toBeTruthy();
  expect(screen.getByText('Un virement manque ou est mal proposé ?')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Rattacher des virements' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull();
});

test('rule 39 — unsaved edits refuse the writes with the reason', () => {
  renderCard({ formDirty: true, pluginBlocks: { 'online-payment': block({ lines: [proposed()] }) } });
  expect(screen.getByRole('button', { name: 'Confirmer' }).disabled).toBe(true);
  expect(screen.getByText('Enregistrer ou annuler les modifications avant de rapprocher.')).toBeTruthy();
});
