// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, loop 2 finance-devis-c1) — a tax the platform remits has no « Taxe de séjour en complément » switch:
// the only tax of ours there (the added guests') already rides the complement.
import { screen } from '@testing-library/react';
import { vi } from 'vitest';
import { renderFinance, paidRow, ledgerOf } from './ledgerFixtures';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

const LEDGER = ledgerOf([paidRow('balance', 'Solde', 650)]);
const open = (pricingQuote) => renderFinance({ form: { platform: 'Canal', touristTaxInComplement: 0 }, ledger: LEDGER, pricingQuote });

test('tax offered by the platform, added guests taxed: no switch', () => {
  open({ touristTaxTotal: 4.8, touristTaxOfferedByPlatform: true });
  expect(screen.queryByRole('switch', { name: /Taxe de séjour en complément/ })).toBeNull();
});

test('tax of ours (not offered): the switch is there', () => {
  open({ touristTaxTotal: 4.8, touristTaxOfferedByPlatform: false });
  expect(screen.getByRole('switch', { name: /Taxe de séjour en complément/ })).toBeInTheDocument();
});
