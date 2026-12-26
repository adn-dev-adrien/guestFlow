import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { renderFinance as renderLedger, dueRow, editable, ledgerOf } from './ledgerFixtures';

// specs/sas/offer-whole-complement.md rules 6, 12, 13, 14 — the fiche's complement cards: the end-of-stay lines are offerable too, the toggles follow the lock of
// « Montant ajusté », its helper says which gesture holds, a tourist tax with no toggle says why.

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

const LEDGER = ledgerOf([dueRow('checkoutComplement', 'Complément de fin de séjour', 79, {
  amountEdit: editable('complement'), detail: { slot: 'checkoutComplement' },
})]);
const LINES = [
  { label: 'Linge de toilette', detail: '2 × 8 €', qty: 2, unitPrice: 8, amount: 16, key: 'gap:opt:60', offerable: true, offered: false, origin: 'arrival' },
  { label: 'Complément de taxe de séjour', qty: 1, unitPrice: 3.6, amount: 3.6, reason: 'Taxe de séjour due : non offrable', origin: 'arrival' },
  { label: 'Ménage de fin de séjour', qty: 1, unitPrice: 30, amount: 30, key: 'stored:0:aaaaaaaa', offerable: true, offered: false, origin: 'endOfStay' },
  { label: 'Serviette manquante', qty: 1, unitPrice: 4, amount: 0, originalAmount: 4, key: 'stored:1:bbbbbbbb', offerable: true, offered: true, origin: 'endOfStay' },
];
const FORM = { startDate: '2099-06-01', endDate: '2099-06-05' };

async function open(checkoutOver = {}, over = {}) {
  const { ctx } = renderLedger({
    ledger: LEDGER, editingReservationId: 7, reservationId: 7, form: { ...FORM, ...(over.form || {}) },
    pricingQuote: { checkoutComplement: { lines: LINES, amount: 79, ...checkoutOver } }, ...over,
  });
  await userEvent.click(screen.getByRole('button', { name: 'Détail' }));
  return ctx;
}

test('rule 13: an end-of-stay line toggles its own key, the offered one is kept in the set', async () => {
  const ctx = await open();
  await userEvent.click(screen.getAllByRole('button', { name: 'Offrir' })[1]);
  expect(ctx.updateForm).toHaveBeenCalledWith({ endOfStayOfferedLines: ['stored:1:bbbbbbbb', 'stored:0:aaaaaaaa'] });
});

test('rule 13: « Tout offrir » offers the arrival and the end-of-stay lines at once', async () => {
  const ctx = await open();
  await userEvent.click(screen.getByRole('button', { name: 'Tout offrir' }));
  expect(ctx.updateForm).toHaveBeenCalledWith({
    complementOfferedGaps: ['gap:opt:60'], removeAddedGuests: false, complementAmountOverride: '', complementTypedAmount: null,
    endOfStayOfferedLines: ['stored:0:aaaaaaaa', 'stored:1:bbbbbbbb'],
  });
});

test('rule 14: the arrival toggles follow the lock of « Montant ajusté », the end-of-stay ones do not', async () => {
  const reason = 'Ce complément ne contient que de l\'hébergement.';
  await open({ adjustDisabledReason: reason });
  const buttons = screen.getAllByRole('button', { name: /Offrir|Offert/ });
  const [arrival, , endOfStay] = buttons;
  expect(arrival).toBeDisabled();
  expect(endOfStay).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Tout offrir' })).toBeDisabled();
});

test('rule 12: the helper says which gesture holds', async () => {
  await open({ lines: [{ ...LINES[0], offered: true, amount: 0, originalAmount: 16 }, ...LINES.slice(1)] });
  expect(screen.getByText('Lignes offertes : taper un montant les efface.')).toBeInTheDocument();
});

test('rule 12: a typed amount says it clears the offered lines', async () => {
  await open({ overrideTotal: 60 });
  expect(screen.getByText(/Montant tapé : les lignes offertes sont effacées\./)).toBeInTheDocument();
});

test('rule 6: the tourist tax with no toggle carries its reason as tooltip', async () => {
  await open();
  await userEvent.hover(screen.getByText('Complément de taxe de séjour'));
  expect(await screen.findByText('Taxe de séjour due : non offrable')).toBeInTheDocument();
});
