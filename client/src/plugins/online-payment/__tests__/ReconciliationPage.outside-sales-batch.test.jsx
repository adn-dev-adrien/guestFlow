import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

import DialogProvider from '../../../components/DialogProvider';
import ReconciliationPage from '../ReconciliationPage';
import { COUNTS, BULK, credit } from './reconciliationFixtures';

// specs/accounting/qonto-bank-reconciliation.md rule 52 — a card batch the day's outside sales account for whole is listed « À confirmer »
// with its reason; « Confirmer » asks the server to confirm that proposal (the payments are recorded, no fiche).

vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => vi.fn() }));
vi.mock('../../../services/paymentsApi', () => ({
  __esModule: true, paymentsApi: {
    getReconciliation: vi.fn(),
    readReconciliation: vi.fn(),
    confirmAllReconciliation: vi.fn(),
    setReconciliationOutside: vi.fn(),
    getReconciliationCandidates: vi.fn(),
    undoReconciliation: vi.fn(),
  },
}));
import { paymentsApi } from '../../../services/paymentsApi';

const batch = credit({
  transactionId: 'b1', status: 'proposed', kind: 'cardBatch', note: null, amountCents: 4000, remainingCents: 4000,
  proposal: { id: 'b1:', confidence: 'probable', confidenceLabel: 'probable', reason: 'Paiements par carte sur place du jour, dont 1 vente hors séjour (40,00 €)', amountCents: 4000 },
});
const payload = () => ({
  // date-literal-ok: stored labels only, nothing compares them with today
  lastReadAt: '2026-12-08T08:00:00.000Z', lastError: null, startDate: '2026-10-01', counts: { ...COUNTS, todo: 1, gaps: 0, proposed: 1, unmatched: 0 }, view: 'todo',
  items: [], credits: [batch], filter: null, bulk: BULK,
});

beforeEach(() => { vi.clearAllMocks(); window.innerWidth = 1280; });

test('rule 52 — the batch is « À confirmer », says why, and « Confirmer » confirms its proposal', async () => {
  paymentsApi.getReconciliation.mockResolvedValue(payload());
  paymentsApi.confirmAllReconciliation.mockResolvedValue({ confirmed: [{ proposalId: 'b1:' }], skipped: [], totalCents: 4000 });
  render(<MemoryRouter><DialogProvider><ReconciliationPage /></DialogProvider></MemoryRouter>);
  expect(await screen.findByText(/dont 1 vente hors séjour/)).toBeTruthy();
  expect(screen.queryByText('Non rattaché')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
  await waitFor(() => expect(paymentsApi.confirmAllReconciliation).toHaveBeenCalledWith({ proposalIds: ['b1:'], amounts: { 'b1:': 4000 } }));
});

// Loop 2 round 2 (reconciliation-c4) — once confirmed, the batch the outside sales alone reconciled is « Rapproché » in the done view,
// with its « Défaire » and nothing else offered on it.
test('c4 — a reconciled sales-only batch shows « Rapproché » and « Défaire », not « Rattacher » / « Hors réservation »', async () => {
  const reconciled = credit({ transactionId: 'b1', status: 'reconciled', kind: 'cardBatch', note: null, amountCents: 4000, remainingCents: 0, canUndo: true });
  paymentsApi.getReconciliation.mockResolvedValue({ ...payload(), view: 'reconciled', counts: { ...COUNTS, todo: 0, proposed: 0, unmatched: 0, reconciled: 1 }, credits: [reconciled], bulk: { ...BULK, count: 0, proposalIds: [] } });
  paymentsApi.undoReconciliation.mockResolvedValue({ ok: true, restored: [], untouched: [] });
  render(<MemoryRouter initialEntries={['/?vue=reconciled']}><DialogProvider><ReconciliationPage /></DialogProvider></MemoryRouter>);
  expect(await screen.findByText('Rapproché')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Rattacher à des fiches' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hors réservation' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Défaire' }));
  await waitFor(() => expect(paymentsApi.undoReconciliation).toHaveBeenCalledWith('b1'));
});
