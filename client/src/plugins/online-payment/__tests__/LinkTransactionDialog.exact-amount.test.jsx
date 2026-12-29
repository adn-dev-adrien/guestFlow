import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import LinkTransactionDialog from '../LinkTransactionDialog';
import { previewPayload } from './reconciliationFixtures';

// specs/accounting/reconciliation-link-any-fiche.md rules 15–16 — « Fiches au montant exact »: proposed by the server without a text
// token, drawn right under « Échéances probables » and before the folded « Toutes les échéances ouvertes »; the search is announced.
// Nothing is computed here: the group, its rows and its order are the server's.

vi.mock('../../../services/paymentsApi', () => ({
  __esModule: true, paymentsApi: {
    getReconciliationCandidates: vi.fn(),
    getReconciliationFicheCredits: vi.fn(),
    previewReconciliationAllocation: vi.fn(),
  },
}));
import { paymentsApi } from '../../../services/paymentsApi';

const exactRow = {
  key: '99293|endOfStayComplement', ledgerKey: 'endOfStayComplement', label: 'Versement GreenGo', amountCents: 73066, paid: true,
  stateLabel: 'Perçue le 06/11', detailLabel: 'Perçue le 06/11', linkedCents: 0, linkableCents: 73066, paidDate: '2026-11-06', dueDate: null, // date-literal-ok: mocked server payload, the dialog never compares it with today
};
const exactFiche = {
  reservation: {
    id: 99293, clientName: 'Milo Vallon', reservationNumber: '202609999', propertyName: 'Granja', platform: 'GreenGo', platformDisplay: 'GreenGo',
    startDate: '2026-10-23', endDate: '2026-10-26', datesLabel: '23/10 → 26/10/2026', outOfPeriod: true, // date-literal-ok: mocked server payload, the dialog never compares it with today
  },
  rows: [exactRow],
};
const receipt = {
  key: '9|balance', reservationId: 9, ledgerKey: 'balance', label: 'Solde', openCents: 12000, expectedCents: 12000, anchorDateLabel: 'due 01/12', unbounded: false,
  reservation: { id: 9, clientName: 'Luca Rossi', propertyName: 'Estiva', platform: 'direct' },
};
const payload = (over = {}) => ({
  likely: [], others: { total: 0, offset: 0, items: [] }, query: { tokens: [] },
  otherFiches: { total: 1, offset: 0, nextOffset: null, exactAmount: true, items: [exactFiche] }, ...over,
});
const CREDIT = { transactionId: 'c1', remainingCents: 73066, dateLabel: '30/11', counterparty: 'GREENGO' };
const renderDialog = (props = {}) => render(<LinkTransactionDialog open onClose={vi.fn()} onSubmit={vi.fn()} credit={CREDIT} {...props} />);

beforeEach(() => {
  vi.clearAllMocks();
  window.innerWidth = 1280;
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload());
  paymentsApi.previewReconciliationAllocation.mockResolvedValue(previewPayload({
    pairs: [{ transactionId: 'c1', reservationId: 99293, ledgerKey: 'endOfStayComplement', amountCents: 73066 }], totalCents: 73066, summaryLabel: '1 virement · 730,66 €',
  }));
});

test('rule 15 — the group « Fiches au montant exact » is drawn without any typing, with the fiche heading and « Hors période »', async () => {
  renderDialog();
  expect(await screen.findByText('Fiches au montant exact')).toBeTruthy();
  expect(screen.getByText(/Milo Vallon · 202609999/)).toBeTruthy();
  expect(screen.getByText('Hors période')).toBeTruthy();
  expect(screen.getByText(/Versement GreenGo/)).toBeTruthy();
  expect(screen.queryByText(/Aucune échéance proche du montant/)).toBeNull();
  expect(screen.queryByText(/Autres fiches/)).toBeNull();
});

test('rule 15 — it comes right under « Échéances probables » and before « Toutes les échéances ouvertes », which stays folded', async () => {
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload({
    likely: [{ ...receipt, key: '9|deposit', ledgerKey: 'deposit', label: 'Acompte' }],
    others: { total: 1, offset: 0, items: [receipt] },
  }));
  renderDialog();
  const exact = await screen.findByText('Fiches au montant exact');
  const likely = screen.getByText('Échéances probables');
  const folded = screen.getByText(/Toutes les échéances ouvertes \(1\)/);
  expect(likely.compareDocumentPosition(exact) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(exact.compareDocumentPosition(folded) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(folded.closest('details').open).toBe(false);
});

test('rule 15 — « Aucune échéance proche du montant du virement. » only when likely and the exact group are both empty', async () => {
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload({ otherFiches: null, others: { total: 1, offset: 0, items: [receipt] } }));
  renderDialog();
  expect(await screen.findByText('Aucune échéance proche du montant du virement.')).toBeTruthy();
  expect(screen.queryByText('Fiches au montant exact')).toBeNull();
  expect(screen.getByText(/Toutes les échéances ouvertes \(1\)/).closest('details').open).toBe(true);
});

test('rule 15 — ticking a row of the group sends its key to the preview like an « Autres fiches » row', async () => {
  const onSubmit = vi.fn();
  renderDialog({ onSubmit });
  fireEvent.click((await screen.findAllByRole('checkbox'))[0]);
  await waitFor(() => expect(paymentsApi.previewReconciliationAllocation).toHaveBeenLastCalledWith({ transactionIds: ['c1'], receiptKeys: ['99293|endOfStayComplement'] }));
  await screen.findByText('1 virement · 730,66 €');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Rattacher' }).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Rattacher' }));
  expect(onSubmit).toHaveBeenCalledWith([{ transactionId: 'c1', reservationId: 99293, ledgerKey: 'endOfStayComplement', amountCents: 73066 }]);
});

test('rule 16 — the hint closes the list without a text token, and goes away once a text search answers', async () => {
  renderDialog();
  expect(await screen.findByText('Pas trouvé ? Tapez le nom du client : les fiches de toutes dates apparaissent.')).toBeTruthy();
  paymentsApi.getReconciliationCandidates.mockResolvedValue(payload({ otherFiches: { total: 1, offset: 0, nextOffset: null, exactAmount: false, items: [exactFiche] } }));
  fireEvent.change(screen.getByLabelText(/Client, logement/), { target: { value: 'vallon' } });
  expect(await screen.findByText('Autres fiches (1)')).toBeTruthy();
  expect(screen.queryByText(/Pas trouvé/)).toBeNull();
  expect(screen.queryByText('Fiches au montant exact')).toBeNull();
});
