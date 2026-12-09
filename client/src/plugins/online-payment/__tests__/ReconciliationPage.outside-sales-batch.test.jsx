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
vi.mock('../../../api', () => ({
  __esModule: true,
  default: {
    getReconciliation: vi.fn(), readReconciliation: vi.fn(), confirmAllReconciliation: vi.fn(), setReconciliationOutside: vi.fn(), getReconciliationCandidates: vi.fn(),
  },
}));
import api from '../../../api';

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
  api.getReconciliation.mockResolvedValue(payload());
  api.confirmAllReconciliation.mockResolvedValue({ confirmed: [{ proposalId: 'b1:' }], skipped: [], totalCents: 4000 });
  render(<MemoryRouter><DialogProvider><ReconciliationPage /></DialogProvider></MemoryRouter>);
  expect(await screen.findByText(/dont 1 vente hors séjour/)).toBeTruthy();
  expect(screen.queryByText('Non rattaché')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
  await waitFor(() => expect(api.confirmAllReconciliation).toHaveBeenCalledWith({ proposalIds: ['b1:'], amounts: { 'b1:': 4000 } }));
});
