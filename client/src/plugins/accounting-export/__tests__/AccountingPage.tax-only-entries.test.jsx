// server-test-isolation.md rule 11 — a « nothing shown » check first waits for the answer that could show it.
import { vi } from 'vitest';
import React from 'react';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';
// specs/payments/reservation-payment-ledger.md rule 43 — an entry whose credits are all on the tourist-tax
// account (no revenue, no VAT) is announced above the journal; the export itself is unchanged.

vi.mock('../../../services/financeApi', () => ({
  __esModule: true, financeApi: {
    getAccountingPlatforms: vi.fn(() => Promise.resolve({ rows: [], totalCommission: 0 })),
    getAccountingSales: vi.fn(),
    downloadAccountingSalesCsv: vi.fn(),
    getCancellationCompensations: vi.fn(() => Promise.resolve({ pending: [], received: [], totals: { pendingExpected: 0, receivedInMonth: 0 } })),
  },
}));
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn(() => ({ user: { id: 1, roles: ['admin'] } })) }));

import { financeApi } from '../../../services/financeApi';
import AccountingPage from '../AccountingPage';

const sales = (taxOnlyEntries) => ({
  totals: { entriesCount: 0, allBalanced: true, totalDebits: 0, taxOnlyEntries },
  entries: [],
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/comptabilite?month=6&year=2026']}>
      <ThemeProvider theme={theme}><DialogProvider><AccountingPage /></DialogProvider></ThemeProvider>
    </MemoryRouter>,
  );
}

test('rule 43 — a tax-only entry is announced with its client and amount', async () => {
  financeApi.getAccountingSales.mockResolvedValue(sales([{ reservationId: 22224, kind: 'balance', libelle: 'PSI BRAVO', paidDate: '2026-06-19', amount: 67.13 }]));
  renderPage();
  expect(await screen.findByText(/Une écriture porte tout leur montant sur la taxe de séjour/)).toHaveTextContent('PSI BRAVO (67,13 €)');
});

test('rule 43 — nothing is announced when every entry carries revenue', async () => {
  financeApi.getAccountingSales.mockResolvedValue(sales([]));
  renderPage();
  await act(() => Promise.all([
    financeApi.getAccountingPlatforms.mock.results.at(-1).value,
    financeApi.getAccountingSales.mock.results.at(-1).value,
  ]));
  expect(screen.queryByText(/sur la taxe de séjour/)).toBeNull();
});
