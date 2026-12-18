import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { renderFinance as renderLedger, dueRow, editable, ledgerOf } from './ledgerFixtures';

// specs/sas/arrival-complement-gap-lines.md rule 6 — the « Détail » of the arrival complement lists the gap lines of a rise after the solde with the
// arithmetic the server shaped (`detail`); the fiche sums nothing and a line without detail reads as before.

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

const LEDGER = ledgerOf([dueRow('complement', "Complément d'arrivée", 60.4, {
  amountEdit: editable('complement'), detail: { slot: 'complement' },
})]);
const GAP_LINES = [
  { kind: 'gapAccommodation', label: 'Voyageur supplémentaire', detail: '1 × 25 € × 2 nuits', qty: 1, unitPrice: 50, amount: 50 },
  { kind: 'gapOption', label: 'Linge de toilette', detail: '1 × 8 €', qty: 1, unitPrice: 8, amount: 8 },
  { kind: 'gapTax', label: 'Complément de taxe de séjour', detail: '1,20 € × 1 adulte × 2 nuits', qty: 1, unitPrice: 2.4, amount: 2.4 },
  { kind: 'remainder', label: "Complément d'arrivée", qty: 1, unitPrice: 5, amount: 5 },
];

async function open(overrides) {
  renderLedger({ ledger: LEDGER, editingReservationId: 7, reservationId: 7, ...overrides });
  await userEvent.click(screen.getByRole('button', { name: 'Détail' }));
}

test('the live quote\'s gap lines show their label, their arithmetic and their amount', async () => {
  await open({
    pricingQuote: { complementAmountAuto: 65.4, complementDetailLines: GAP_LINES },
    form: { startDate: '2099-06-01', endDate: '2099-06-03', arrivalComplementLines: [] },
  });
  expect(screen.getByText('Voyageur supplémentaire · 1 × 25 € × 2 nuits').parentElement).toHaveTextContent('50,00 €');
  expect(screen.getByText('Linge de toilette · 1 × 8 €').parentElement).toHaveTextContent('8,00 €');
  expect(screen.getByText('Complément de taxe de séjour · 1,20 € × 1 adulte × 2 nuits').parentElement).toHaveTextContent('2,40 €');
  expect(screen.getAllByText("Complément d'arrivée").some((el) => /5,00 €/.test(el.parentElement.textContent))).toBe(true);
});

test('the stored payload\'s gap lines read the same', async () => {
  await open({ form: { startDate: '2099-06-01', endDate: '2099-06-03', arrivalComplementLines: GAP_LINES } });
  expect(screen.getByText('Voyageur supplémentaire · 1 × 25 € × 2 nuits').parentElement).toHaveTextContent('50,00 €');
});
