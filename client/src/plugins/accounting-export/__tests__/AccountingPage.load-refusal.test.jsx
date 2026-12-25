// specs/accounting/accountant-accounting-export.md rule 42 — the Écritures tab shows why the month is refused, like the Synthèse tab and the CSV toast do.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';
import { synthesisPayload } from './synthesisFixtures';

vi.mock('../../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(() => Promise.resolve({ today: '2099-11-05' })) } }));
vi.mock('../../../services/financeApi', () => ({
  __esModule: true, financeApi: {
    getAccountingPlatforms: vi.fn(),
    getAccountingSales: vi.fn(),
    getAccountingSynthesis: vi.fn(),
    getPlatformAccounts: vi.fn(),
    savePlatformAccounts: vi.fn(),
    refreshPlatformAccounts: vi.fn(),
    downloadAccountingSalesCsv: vi.fn(),
  },
}));
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn() }));

import { financeApi } from '../../../services/financeApi';
import { useAuth } from '../../../hooks/useAuth';
import AccountingPage from '../AccountingPage';

const ACCOUNTS = { defaultAccount: '622600', vatRateCommission: 20, cancellationCompensationAccount: '75880000', vatRateCancellationCompensation: 0, regimes: [], plan: [], platforms: [] };

let location;
function Spy() { location = useLocation(); return null; }
const renderPage = (entry) => render(
  <MemoryRouter initialEntries={[entry]}>
    <ThemeProvider theme={theme}><DialogProvider>
      <Routes><Route path="/comptabilite" element={<><AccountingPage /><Spy /></>} /></Routes>
    </DialogProvider></ThemeProvider>
  </MemoryRouter>,
);

beforeEach(() => {
  useAuth.mockReturnValue({ user: { id: 1, roles: ['admin'] } });
  financeApi.getAccountingSynthesis.mockReset().mockResolvedValue(synthesisPayload());
  financeApi.getPlatformAccounts.mockReset().mockResolvedValue(ACCOUNTS);
});

test('the Écritures tab shows the server\'s refusal and leads to the Plan comptable tab, with no useless « Réessayer »', async () => {
  const refusal = Object.assign(new Error("Compte des boissons à renseigner avant l'export."), { status: 409, setting: 'drinksRevenueAccount', page: 'Plan comptable' });
  financeApi.getAccountingSales.mockReset().mockRejectedValue(refusal);
  financeApi.getAccountingPlatforms.mockReset().mockRejectedValue(refusal);
  renderPage('/comptabilite?tab=ecritures');
  expect(await screen.findByText("Compte des boissons à renseigner avant l'export.")).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Plan comptable' }));
  await waitFor(() => expect(location.search).toContain('tab=plan'));
});

test('a failure with no refusal keeps « Réessayer »', async () => {
  financeApi.getAccountingSales.mockReset().mockRejectedValue(new Error(''));
  financeApi.getAccountingPlatforms.mockReset().mockRejectedValue(new Error(''));
  renderPage('/comptabilite?tab=ecritures');
  expect(await screen.findByText("Impossible de charger l'aperçu comptable.")).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
});
