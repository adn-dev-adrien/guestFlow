// specs/payments/mixed-method-payments.md rule 51 — « Annuler » on a row of a payment over several rows takes the whole payment back.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { reservationsApi } from '../../../services/reservationsApi';
import { renderFinance, ledgerOf } from './ledgerFixtures';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn(), settleArrivalPayment: vi.fn() } }));

const paid = (action) => ({
  key: 'balance', label: 'Solde', amount: 200, state: 'paid', tone: 'done', stateLabel: 'Chèque reçu', amountEdit: { editable: false, mode: 'none' },
  action: { kind: 'undo', label: 'Annuler', confirm: 'Annuler le paiement unique, 230,00 € en tout ?', confirmLabel: 'Annuler le paiement', ...action },
});

async function undo(action) {
  vi.clearAllMocks();
  const user = userEvent.setup();
  renderFinance({ editingReservationId: 7, ledger: ledgerOf([paid(action)]) });
  await user.click(screen.getByRole('button', { name: /^Annuler/ }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annuler le paiement' }));
}

test('a payment over several rows is undone whole', async () => {
  await undo({ wholePayment: true });
  expect(reservationsApi.settleArrivalPayment).toHaveBeenCalledWith(7, 'undo');
  expect(reservationsApi.markPayment).not.toHaveBeenCalled();
});

test('a payment of one row is undone alone', async () => {
  await undo({});
  expect(reservationsApi.markPayment).toHaveBeenCalledWith(7, expect.objectContaining({ balancePaid: false }));
  expect(reservationsApi.settleArrivalPayment).not.toHaveBeenCalled();
});

test('one cheque over the acompte and the solde clears the flags the server names', async () => {
  await undo({ unpay: { depositPaid: false, balancePaid: false } });
  expect(reservationsApi.markPayment).toHaveBeenCalledWith(7, { depositPaid: false, balancePaid: false });
  expect(reservationsApi.settleArrivalPayment).not.toHaveBeenCalled();
});
