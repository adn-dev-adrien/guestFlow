// specs/accounting/finance-channels-and-stays.md rule 20 — the month in progress reads « en cours », a later month not over reads « à venir ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn() } }));
vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getPlatformsMonthly: vi.fn(), getFinanceStayProfile: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import { financeApi } from '../../services/financeApi';
import ChannelsAndStaysPage from '../ChannelsAndStaysPage';
import { PROFILE } from './stayProfileFixtures';
import { PAYLOAD, setupMatchMedia } from './platformMonthlyFixtures';

const text = (el) => el.textContent.replace(/\s+/g, ' ');

test('rule 20 — the month in progress says « en cours », the following one « à venir »', async () => {
  setupMatchMedia(false);
  dashboardApi.getToday.mockResolvedValue({ today: '2026-12-12' }); // date-literal-ok: a fixture day
  const dec = PAYLOAD.months.find((m) => m.month === '2026-12'); // date-literal-ok: a fixture payload
  const next = { ...dec, month: '2027-01', label: 'Janvier 2027', short: 'janv.', current: false, over: false }; // date-literal-ok: a fixture payload
  financeApi.getPlatformsMonthly.mockResolvedValue({ ...PAYLOAD, months: [...PAYLOAD.months, next] });
  financeApi.getFinanceStayProfile.mockResolvedValue(PROFILE);
  render(
    <MemoryRouter initialEntries={['/finance/canaux']}>
      <Routes><Route path="/finance/canaux" element={<ChannelsAndStaysPage />} /></Routes>
    </MemoryRouter>,
  );
  const current = await screen.findByTestId('month-row-2026-12');
  expect(text(current)).toContain('en cours');
  expect(text(current)).not.toContain('à venir');
  expect(text(screen.getByTestId('month-row-2027-01'))).toContain('à venir');
});
