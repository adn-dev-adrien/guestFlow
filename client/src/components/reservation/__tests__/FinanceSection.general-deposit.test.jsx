// specs/payments/quote-full-or-installments.md rule 2 — « Sans acompte » is drawn only while the establishment asks an acompte (the server says so:
// `generalDepositOff`); the fiche's stored `depositDisabled` is left as it is.
import { screen } from '@testing-library/react';
import { vi } from 'vitest';
import { renderFinance, dueRow, ledgerOf } from './ledgerFixtures';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

const LEDGER = ledgerOf([dueRow('balance', 'Solde', 355.36)]);

beforeEach(() => { vi.clearAllMocks(); });

test('general acompte off: no « Sans acompte » switch on a direct fiche', () => {
  renderFinance({ form: { platform: 'direct', depositDisabled: 1 }, ledger: LEDGER, generalDepositOff: true });
  expect(screen.queryByRole('switch', { name: 'Sans acompte' })).not.toBeInTheDocument();
});

test('general acompte on: « Sans acompte » is there, as before', () => {
  renderFinance({ form: { platform: 'direct', depositDisabled: 0 }, ledger: LEDGER, generalDepositOff: false });
  expect(screen.getByRole('switch', { name: 'Sans acompte' })).toBeInTheDocument();
});

test('a context that says nothing keeps the switch', () => {
  renderFinance({ form: { platform: 'direct', depositDisabled: 0 }, ledger: LEDGER });
  expect(screen.getByRole('switch', { name: 'Sans acompte' })).toBeInTheDocument();
});
