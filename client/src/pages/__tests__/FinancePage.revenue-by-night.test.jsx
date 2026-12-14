// specs/accounting/finance-revenue-by-stay-night.md rules 6 and 12 — the « Revenu par mois » switch « Date de paiement » /
// « Date de séjour » rides in the URL (`revenu=sejour`, absent = date de paiement), picks the month list and the caption,
// and never reloads the dashboard.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/financeApi', () => ({
  __esModule: true, financeApi: {
    getFinanceDashboard: vi.fn(),
    getFinanceDashboardDetail: vi.fn(),
    getIncomingPayments: vi.fn(),
    getVatFranchise: vi.fn(),
  },
}));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
vi.mock('../../components/MonthlyRevenueChart', () => ({
  __esModule: true,
  default: ({ months, mode }) => <output data-testid="chart">{mode}:{months.map((m) => m.revenue).join(',')}</output>,
}));
vi.mock('../../components/BookingPaceCard', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/FinanceDataChecksCard', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/StandaloneSalesTodayCard', () => ({ __esModule: true, default: () => null }));

import { financeApi } from '../../services/financeApi';
import DialogProvider from '../../components/DialogProvider';
import FinancePage from '../FinancePage';
import { DASHBOARD } from './financePageFixtures';

const Where = () => <output data-testid="where">{useLocation().search}</output>;

function renderPage(path) {
  return render(
    <DialogProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/finance" element={<><FinancePage /><Where /></>} /></Routes>
      </MemoryRouter>
    </DialogProvider>,
  );
}

beforeEach(() => {
  financeApi.getVatFranchise.mockReset().mockResolvedValue(null);
  financeApi.getFinanceDashboard.mockReset().mockResolvedValue(DASHBOARD);
  financeApi.getFinanceDashboardDetail.mockReset().mockResolvedValue({ rows: [], total: 0 });
});

test('rule 12 — « Date de paiement » by default: the cash months and their caption', async () => {
  renderPage('/finance');
  expect(await screen.findByTestId('chart')).toHaveTextContent('cash:1200,2400');
  expect(screen.getByRole('button', { name: 'Date de paiement' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText(/chaque séjour dans le mois de son paiement/)).toBeInTheDocument();
});

test('rule 12 — `revenu=sejour` in the URL selects « Date de séjour »: the nights months and their caption', async () => {
  renderPage('/finance?revenu=sejour');
  expect(await screen.findByTestId('chart')).toHaveTextContent('nights:800,2800');
  expect(screen.getByRole('button', { name: 'Date de séjour' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText(/chaque séjour réparti sur ses nuits, au prix de chaque nuit/)).toBeInTheDocument();
});

test('rule 12 — the switch writes the URL and removes it for the default, without reloading the dashboard', async () => {
  const user = userEvent.setup();
  renderPage('/finance?logement=2');
  await screen.findByTestId('chart');
  const loads = financeApi.getFinanceDashboard.mock.calls.length;
  await user.click(screen.getByRole('button', { name: 'Date de séjour' }));
  expect(screen.getByTestId('where')).toHaveTextContent('logement=2&revenu=sejour');
  expect(screen.getByTestId('chart')).toHaveTextContent('nights:800,2800');
  await user.click(screen.getByRole('button', { name: 'Date de paiement' }));
  expect(screen.getByTestId('where')).toHaveTextContent(/^\?logement=2$/);
  expect(financeApi.getFinanceDashboard.mock.calls.length).toBe(loads);
});
