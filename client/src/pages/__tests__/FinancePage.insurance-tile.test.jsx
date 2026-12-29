// specs/accounting/finance-insurance-commission.md rules 2, 4-6 — the tile « Assurance » and its table, drawn as the server wrote them.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/financeApi', () => ({
  __esModule: true, financeApi: { getFinanceDashboard: vi.fn(), getFinanceDashboardDetail: vi.fn(), getIncomingPayments: vi.fn(), getVatFranchise: vi.fn() },
}));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
vi.mock('../../components/BookingPaceCard', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/FinanceDataChecksCard', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/StandaloneSalesTodayCard', () => ({ __esModule: true, default: () => null }));

import { financeApi } from '../../services/financeApi';
import DialogProvider from '../../components/DialogProvider';
import FinancePage from '../FinancePage';
import { DASHBOARD } from './financePageFixtures';

const show = (insurance) => {
  financeApi.getFinanceDashboard.mockResolvedValue({ ...DASHBOARD, tiles: { ...DASHBOARD.tiles, ...(insurance ? { insurance } : {}) } });
  financeApi.getVatFranchise.mockResolvedValue(null);
  render(
    <MemoryRouter initialEntries={['/finance']}>
      <DialogProvider>
        <Routes><Route path="/finance" element={<FinancePage />} /><Route path="/reservations/:id" element={<div>fiche</div>} /></Routes>
      </DialogProvider>
    </MemoryRouter>,
  );
};
const row = (over) => ({ reservationId: 4, ref: 'MT1', date: 'd', dateLabel: '2 juin', refLabel: 'Résa 22400', clientName: 'Jean Dupont', nature: 'Prime 16,50 €', amount: 4.54, ...over });

test('rules 2, 4, 5 — the tile opens a line per policy; a stay opens its fiche, a deleted one nothing', async () => {
  financeApi.getFinanceDashboardDetail.mockResolvedValue({
    rows: [row(), row({ reservationId: null, ref: 'MT2', refLabel: 'Police MT2', clientName: '', amount: 1 })], total: 5.54,
  });
  show({ amount: 5.54, count: 2, lines: 2 });
  const tile = await screen.findByRole('button', { name: /^Assurance/ });
  expect(tile).toHaveTextContent('5,54');
  expect(tile).toHaveTextContent('2 assurances');
  await userEvent.click(tile);
  const panel = await screen.findByRole('region', { name: 'Assurance' });
  expect(financeApi.getFinanceDashboardDetail).toHaveBeenCalledWith('insurance', expect.anything());
  await userEvent.click(await within(panel).findByText('Police MT2'));
  expect(screen.queryByText('fiche')).not.toBeInTheDocument();
  await userEvent.click(within(panel).getByText('Résa 22400 · Jean Dupont'));
  expect(await screen.findByText('fiche')).toBeInTheDocument();
});

test('rules 2, 6 — a window without policy says so; no insurer, no tile', async () => {
  show({ amount: 0, count: 0, lines: 0 });
  expect(await screen.findByRole('button', { name: /^Assurance/ })).toHaveTextContent('aucune assurance');
});

test('rule 2 — a window that only takes back says so', async () => {
  show({ amount: -1.51, count: 0, lines: 1 });
  expect(await screen.findByRole('button', { name: /^Assurance/ })).toHaveTextContent('commission reprise');
});

test('rule 6 — no tile without an insurer', async () => {
  show(null);
  await screen.findByRole('button', { name: /^Encaissé/ });
  expect(screen.queryByRole('button', { name: /^Assurance/ })).not.toBeInTheDocument();
});
