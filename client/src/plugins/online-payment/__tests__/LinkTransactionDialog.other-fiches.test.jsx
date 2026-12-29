import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import LinkTransactionDialog from '../LinkTransactionDialog';
import { ficheCreditsPayload, previewPayload } from './reconciliationFixtures';

// specs/accounting/reconciliation-link-any-fiche.md rules 1–4, 6–7, 10–11, 14 — « Autres fiches »: any fiche found by a text search,
// its rows ticked like open receipts, the server's reserve line and refusals drawn where the server puts them. Nothing is summed here.

vi.mock('../../../services/paymentsApi', () => ({
  __esModule: true, paymentsApi: {
    getReconciliationCandidates: vi.fn(),
    getReconciliationFicheCredits: vi.fn(),
    previewReconciliationAllocation: vi.fn(),
  },
}));
import { paymentsApi } from '../../../services/paymentsApi';

const row = (over = {}) => ({
  key: '99293|endOfStayComplement', ledgerKey: 'endOfStayComplement', label: 'Complément de fin de séjour', amountCents: 1400, paid: true,
  stateLabel: 'Perçue le 06/11', detailLabel: 'Perçue le 06/11', linkedCents: 0, linkableCents: 1400, paidDate: '2026-11-06', dueDate: null, ...over, // date-literal-ok: mocked server payload, the dialog never compares it with today
});
const fiche = (over = {}) => ({
  reservation: {
    id: 99293, clientName: 'Milo Vallon', reservationNumber: '202609999', propertyName: 'Granja', platform: 'GreenGo', platformDisplay: 'GreenGo',
    startDate: '2026-10-23', endDate: '2026-10-26', datesLabel: '23/10 → 26/10/2026', outOfPeriod: true, // date-literal-ok: mocked server payload, the dialog never compares it with today
  },
  rows: [row(), row({ key: '99293|cautionReceived', ledgerKey: 'cautionReceived', label: 'Caution reçue', amountCents: 50000, linkableCents: 0, linkedCents: 50000, detailLabel: 'Perçue le 23/10 · Déjà entièrement rattachée' })],
  ...over,
});
const payload = (over = {}) => ({
  likely: [], others: { total: 0, offset: 0, items: [] }, query: { tokens: [] },
  otherFiches: { total: 1, offset: 0, nextOffset: null, items: [fiche()] }, ...over,
});
const CREDIT = { transactionId: 'm1', remainingCents: 1120, dateLabel: '10/11', counterparty: 'Stichting Mollie Payments' };
const renderDialog = (props = {}) => render(<LinkTransactionDialog open onClose={vi.fn()} onSubmit={vi.fn()} credit={CREDIT} {...props} />);
const search = async (value) => {
  await screen.findByLabelText(/Client, logement/);
  fireEvent.change(screen.getByLabelText(/Client, logement/), { target: { value } });
};

beforeEach(() => {
  vi.clearAllMocks();
  window.innerWidth = 1280;
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload({ otherFiches: null }));
  paymentsApi.previewReconciliationAllocation.mockResolvedValue(previewPayload({
    pairs: [{ transactionId: 'm1', reservationId: 99293, ledgerKey: 'endOfStayComplement#immediat', amountCents: 1120 }],
    receipts: [{ key: '99293|endOfStayComplement#immediat', label: 'Complément de fin de séjour · versement immédiat', expectedCents: 1120, coveredCents: 1120, after: 'covered', statusLabel: 'couvert' }],
    reserves: [{ reservationId: 99293, ledgerKey: 'endOfStayComplement#immediat', reserveCents: 280, expectedDate: '2027-02-08', message: 'Retenue Mollie 2,80 € attendue sur cette ligne vers le 08/02/2027' }], // date-literal-ok: mocked server payload, the dialog never compares it with today
    totalCents: 1120, summaryLabel: '1 virement · 11,20 €',
  }));
});

test('rules 1, 16 — without a text token and no exact fiche the group is absent, and the dialog says what to type', async () => {
  renderDialog();
  await search('14');
  await waitFor(() => expect(paymentsApi.getReconciliationCandidates).toHaveBeenCalledWith({ transactionId: 'm1', q: '14' }));
  expect(await screen.findByText(/Pas trouvé \? Tapez le nom du client/)).toBeTruthy();
  expect(screen.queryByText(/Autres fiches/)).toBeNull();
});

test('rules 1–3 — the fiches found are drawn with their heading, « Hors période » and the server\'s words for each row', async () => {
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload());
  renderDialog();
  await search('vallon');
  expect(await screen.findByText('Autres fiches (1)')).toBeTruthy();
  expect(screen.getByText(/Milo Vallon · 202609999/)).toBeTruthy();
  expect(screen.getByText('Hors période')).toBeTruthy();
  expect(screen.getByText(/Granja · 23\/10 → 26\/10\/2026/)).toBeTruthy();
  expect(screen.getAllByText('Perçue le 06/11').length).toBeGreaterThan(0);
  expect(screen.getByText(/Déjà entièrement rattachée/)).toBeTruthy();
  const boxes = screen.getAllByRole('checkbox');
  expect(boxes[0].disabled).toBe(false);
  expect(boxes[1].disabled).toBe(true);
});

test('rule 7 — a ticked row of another fiche goes to the preview as a receipt key; the reserve line comes from the server', async () => {
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload());
  renderDialog();
  await search('vallon');
  fireEvent.click((await screen.findAllByRole('checkbox'))[0]);
  await waitFor(() => expect(paymentsApi.previewReconciliationAllocation).toHaveBeenLastCalledWith({ transactionIds: ['m1'], receiptKeys: ['99293|endOfStayComplement'] }));
  expect(await screen.findByText('Retenue Mollie 2,80 € attendue sur cette ligne vers le 08/02/2027')).toBeTruthy();
  expect(await screen.findByText('1 virement · 11,20 €')).toBeTruthy();
});

test('rule 7 — « Rattacher » sends the previewed pairs, the Mollie row key the server chose included', async () => {
  const onSubmit = vi.fn();
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload());
  renderDialog({ onSubmit });
  await search('vallon');
  fireEvent.click((await screen.findAllByRole('checkbox'))[0]);
  await screen.findByText('1 virement · 11,20 €');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Rattacher' }).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Rattacher' }));
  expect(onSubmit).toHaveBeenCalledWith([{ transactionId: 'm1', reservationId: 99293, ledgerKey: 'endOfStayComplement#immediat', amountCents: 1120 }]);
});

test('rule 6 — a typed amount above the row is refused under its field with the server\'s words', async () => {
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload());
  renderDialog();
  await search('vallon');
  fireEvent.click((await screen.findAllByRole('checkbox'))[0]);
  await screen.findByText('1 virement · 11,20 €');
  fireEvent.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
  const field = await screen.findByLabelText(/→ Complément de fin de séjour/);
  paymentsApi.previewReconciliationAllocation.mockResolvedValue(previewPayload({
    valid: false, pairs: [{ transactionId: 'm1', reservationId: 99293, ledgerKey: 'endOfStayComplement', amountCents: 1500 }],
    errors: [{ code: 'ROW_AMOUNT_EXCEEDED', field: 'pairs.0', message: 'Dépasse la ligne : 14,00 € dont 11,20 € déjà rattachés.' }],
  }));
  fireEvent.change(field, { target: { value: '15' } });
  expect(await screen.findByText('Dépasse la ligne : 14,00 € dont 11,20 € déjà rattachés.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Rattacher' }).disabled).toBe(true);
});

test('rule 4 — « Afficher plus » asks the next fiches of the same search', async () => {
  paymentsApi.getReconciliationCandidates.mockResolvedValueOnce(payload({ otherFiches: { total: 21, offset: 0, nextOffset: 20, items: [fiche()] } }));
  renderDialog();
  await search('vallon');
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload({ otherFiches: { total: 21, offset: 20, nextOffset: null, items: [fiche({ reservation: { ...fiche().reservation, id: 5, clientName: 'Ana Martin' }, rows: [row({ key: '5|balance' })] })] } }));
  fireEvent.click(await screen.findByRole('button', { name: 'Afficher plus' }));
  await waitFor(() => expect(paymentsApi.getReconciliationCandidates).toHaveBeenCalledWith({ transactionId: 'm1', q: 'vallon', othersOffset: 20 }));
  expect(await screen.findByText(/Ana Martin/)).toBeTruthy();
});

test('rule 4 — the server\'s cursor, not the fiches shown, decides whether there is more: a last page ends the list', async () => {
  paymentsApi.getReconciliationCandidates.mockResolvedValueOnce(payload({ otherFiches: { total: 40, offset: 0, nextOffset: null, items: [fiche()] } }));
  renderDialog();
  await search('vallon');
  expect(await screen.findByText(/Vallon/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Afficher plus' })).toBeNull();
  expect(screen.getByText('Autres fiches (1)')).toBeTruthy();
});

test('rule 14 — from a fiche outside the period, its rows are offered and the ticked row reaches the preview with the credit', async () => {
  paymentsApi.getReconciliationFicheCredits.mockResolvedValue(ficheCreditsPayload({ receipts: [], likely: [], rows: [row()] }));
  render(<LinkTransactionDialog open onClose={vi.fn()} onSubmit={vi.fn()} reservationId={99293} />);
  expect(await screen.findByText('Ligne de la fiche')).toBeTruthy();
  const boxes = await screen.findAllByRole('checkbox');
  fireEvent.click(boxes[0]);
  fireEvent.click(screen.getAllByRole('checkbox').find((b) => !b.checked && !b.disabled && b !== boxes[0]));
  await waitFor(() => expect(paymentsApi.previewReconciliationAllocation).toHaveBeenCalledWith({ reservationId: 99293, transactionIds: ['tx-2'], receiptKeys: ['99293|endOfStayComplement'] }));
});
