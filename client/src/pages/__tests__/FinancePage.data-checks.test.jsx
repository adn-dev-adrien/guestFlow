// specs/accounting/finance-data-checks.md §3 rules 16 and 17 — « À vérifier » sits at the bottom of the Suivi financier, reads the
// exercise the page shows and its logement, and a refusal of the checks leaves the rest of the page as it is.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/financeApi', () => ({
  __esModule: true, financeApi: {
    getFinanceDashboard: vi.fn(),
    getFinanceDashboardDetail: vi.fn(),
    getVatFranchise: vi.fn(),
    getFinancePace: vi.fn(),
    getFinanceDataChecks: vi.fn(),
  },
}));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import FinancePage from '../FinancePage';
import { DASHBOARD } from './financePageFixtures';
import { PAYLOAD } from '../../components/__tests__/dataChecksFixtures';

const renderAt = (entry) => render(
  <MemoryRouter initialEntries={[entry]}>
    <Routes><Route path="/finance" element={<FinancePage />} /></Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  financeApi.getFinanceDashboard.mockReset().mockResolvedValue(DASHBOARD);
  financeApi.getVatFranchise.mockReset().mockResolvedValue({ applies: false });
  financeApi.getFinancePace.mockReset().mockReturnValue(new Promise(() => {}));
  financeApi.getFinanceDataChecks.mockReset().mockResolvedValue(PAYLOAD);
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});

test('rule 16: the panel reads the exercise of the dashboard and the logement of the URL', async () => {
  renderAt('/finance?logement=2');
  expect(await screen.findByText('Exercice 2026')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'À vérifier' })).toBeInTheDocument();
  await waitFor(() => expect(financeApi.getFinanceDataChecks).toHaveBeenCalledWith({ fiscalYear: DASHBOARD.fiscalYear.key, propertyId: '2' }));
});

test('rule 17: a refusal of the checks keeps the dashboard and says why inside the panel', async () => {
  financeApi.getFinanceDataChecks.mockReset().mockRejectedValue({ error: 'Logement inconnu.' });
  renderAt('/finance');
  expect(await screen.findByText('Logement inconnu.')).toBeInTheDocument();
  expect(screen.getByText('Suivi financier')).toBeInTheDocument();
  expect(screen.getByLabelText('Exercice')).toBeInTheDocument();
});
