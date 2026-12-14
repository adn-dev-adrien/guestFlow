import { screen } from '@testing-library/react';
import { vi } from 'vitest';
import { renderFinance as renderLedger, dueRow, ledgerOf } from './ledgerFixtures';

// specs/devis/devis-discount-line.md rule 14 — a stay that keeps the legacy accommodation percentage shows both fields: each carries its own words (loop-dec finance-devis-8).
vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

const render = (overrides = {}) => renderLedger({ ledger: ledgerOf([dueRow('deposit', 'Acompte', 90), dueRow('balance', 'Solde', 217.2)]), ...overrides }).ctx;

test('rule 14 — both discounts on screen: the legacy field is « Réduction hébergement (%) », the stay discount keeps « Réduction (%) »', () => {
  render({ form: { platform: 'direct', discountPercent: 10, stayDiscountMode: 'percent', stayDiscountValue: 5 } });
  expect(screen.getByLabelText('Réduction hébergement (%)')).toBeInTheDocument();
  expect(screen.getByLabelText('Réduction (%)')).toBeInTheDocument();
});

test('rule 14 — a stay without the legacy percentage shows the stay discount only, no hébergement field', () => {
  render({ form: { platform: 'direct', discountPercent: 0 } });
  expect(screen.queryByLabelText('Réduction hébergement (%)')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Réduction (%)')).toBeInTheDocument();
});
