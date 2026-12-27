// specs/reservations/reservation-fiche-declutter.md rules 11, 12 — « Encaisser » of the summary opens the form of the row to collect: its mark form, or the reste
// of a row paid in part, whose button is then the filled one.
import React from 'react';
import { screen } from '@testing-library/react';
import { vi } from 'vitest';
import { renderFinance, dueRow, paidRow, ledgerOf } from './ledgerFixtures';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn(), collectSettlementRemainder: vi.fn() } }));

const METHODS = [{ value: 'card', label: 'CB' }, { value: 'cash', label: 'Espèces' }];
const partly = () => paidRow('balance', 'Solde', 907.2, {
  stateLabel: 'Perçu en partie',
  split: {
    methods: METHODS, overpaid: [],
    settlements: [{ id: 41, paidDate: '2026-11-08', label: 'Moyens de paiement', lines: [{ label: 'CB 900,00 €', internal: false }], shortfall: null, edit: null }], // date-literal-ok: a recorded settlement date shown as is, never compared with today
    remainders: [{ dueCents: 720, targetKind: 'bucket', targetKey: 'balance', label: 'Reste à percevoir 7,20 €' }],
  },
});
const show = (rows, collectRequest = null) => {
  const clearCollectRequest = vi.fn();
  renderFinance({ editingReservationId: 7, reservationId: 7, ledger: { ...ledgerOf(rows), nextDueKey: 'balance' }, collectRequest, clearCollectRequest });
  return clearCollectRequest;
};

test('the reste of the next row carries the filled button', () => {
  show([partly()]);
  expect(screen.getByRole('button', { name: 'Encaisser' })).toHaveClass('MuiButton-contained');
});

test('a request on a row paid in part opens the form of its reste, prefilled', () => {
  const clear = show([partly()], { key: 'balance', remainder: 'bucket:balance', nonce: 1 });
  expect(document.querySelector('[data-tender-amount="0"]')).toHaveValue('7,20');
  expect(clear).toHaveBeenCalled();
});

test('a request on an unpaid row opens its mark form', () => {
  show([dueRow('balance', 'Solde', 907.2)], { key: 'balance', remainder: null, nonce: 1 });
  expect(screen.getByRole('button', { name: 'Valider' })).toBeInTheDocument();
});
