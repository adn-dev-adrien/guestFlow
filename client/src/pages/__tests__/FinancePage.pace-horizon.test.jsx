// specs/pricing/booking-pace-readability.md rule 1 — the pace card's horizon rides in the URL (`pace=`): « rolling » is
// read from it, « year » is the absence of it, and changing it never reloads the dashboard.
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
vi.mock('../../components/BookingPaceCard', () => ({
  __esModule: true,
  default: ({ horizon, onHorizonChange }) => (
    <button type="button" data-testid="booking-pace" onClick={() => onHorizonChange(horizon === 'year' ? 'rolling' : 'year')}>{horizon}</button>
  ),
}));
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

test('rule 1 — « year » by default, « rolling » from the URL', async () => {
  renderPage('/finance?pace=rolling');
  expect(await screen.findByTestId('booking-pace')).toHaveTextContent('rolling');
});

test('rule 1 — the choice is written to the URL and removed for the default, without reloading the dashboard', async () => {
  const user = userEvent.setup();
  renderPage('/finance?logement=2');
  const card = await screen.findByTestId('booking-pace');
  expect(card).toHaveTextContent('year');
  const loads = financeApi.getFinanceDashboard.mock.calls.length;
  await user.click(card);
  expect(screen.getByTestId('where')).toHaveTextContent('logement=2&pace=rolling');
  expect(screen.getByTestId('booking-pace')).toHaveTextContent('rolling');
  await user.click(screen.getByTestId('booking-pace'));
  expect(screen.getByTestId('where')).toHaveTextContent(/^\?logement=2$/);
  expect(financeApi.getFinanceDashboard.mock.calls.length).toBe(loads);
});
