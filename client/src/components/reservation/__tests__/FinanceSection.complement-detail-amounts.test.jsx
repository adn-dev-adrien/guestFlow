import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { renderFinance as renderLedger, dueRow, editable, ledgerOf } from './ledgerFixtures';

// specs/sas/arrival-complement-gap-lines.md rule 14 — each line of the complement's « Détail » is label (with its detail) on the left and the
// amount in its own element on the right, so the amounts line up.

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

const LEDGER = ledgerOf([dueRow('complement', "Complément d'arrivée", 60.4, {
  amountEdit: editable('complement'), detail: { slot: 'complement' },
})]);
const LINES = [
  { kind: 'gapAccommodation', label: 'Voyageur supplémentaire', detail: '1 × 25 € × 2 nuits', amount: 50 },
  { kind: 'gapOption', label: 'Linge de toilette', detail: '1 × 8 €', amount: 8 },
  { kind: 'gapTax', label: 'Complément de taxe de séjour', detail: '1,20 € × 1 adulte × 2 nuits', amount: 2.4 },
];

test('the label and the amount are two elements of one row, the amount last', async () => {
  renderLedger({
    ledger: LEDGER, editingReservationId: 7, reservationId: 7,
    pricingQuote: { complementAmountAuto: 60.4, complementDetailLines: LINES },
    form: { startDate: '2099-06-01', endDate: '2099-06-03', arrivalComplementLines: [] },
  });
  await userEvent.click(screen.getByRole('button', { name: 'Détail' }));
  for (const [label, amount] of [['Voyageur supplémentaire · 1 × 25 € × 2 nuits', /50,00\s€/], ['Linge de toilette · 1 × 8 €', /8,00\s€/], ['Complément de taxe de séjour · 1,20 € × 1 adulte × 2 nuits', /2,40\s€/]]) {
    const row = screen.getByText(label).parentElement;
    expect(row.children).toHaveLength(2);
    expect(row.lastElementChild).toHaveTextContent(amount);
    expect(row.lastElementChild).toHaveStyle({ whiteSpace: 'nowrap' });
  }
});
