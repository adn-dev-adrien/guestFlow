// specs/accounting/finance-dashboard-redesign.md rule 51, readings of 2026-11-02 (review of PR #937, R3) — a link to a
// custom window the server refuses (wider than 750 days, past the date horizon) sends nothing: the page shows
// the period selector with the message, so the operator fixes the window in place instead of a dead end.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getFinanceDashboard: vi.fn(), getFinanceDashboardDetail: vi.fn(), getVatFranchise: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import FinancePage from '../FinancePage';
import { DASHBOARD } from './financePageFixtures';
import { PERIOD_MESSAGES, customWindowError } from '../../components/PeriodSelector';
import { horizonEnd, horizonStart } from '../../utils/dateHorizon';
import { addIsoDays, localIsoToday } from '../../utils/isoDay';

const renderAt = (entry) => render(
  <MemoryRouter initialEntries={[entry]}>
    <Routes><Route path="/finance" element={<FinancePage />} /></Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  financeApi.getFinanceDashboard.mockReset().mockResolvedValue(DASHBOARD);
  financeApi.getFinanceDashboardDetail.mockReset();
  financeApi.getVatFranchise.mockReset().mockResolvedValue({ applies: false });
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});

const TODAY = localIsoToday();
const H = horizonEnd();

test.each([
  ['wider than 750 days', addIsoDays(TODAY, -800), TODAY, PERIOD_MESSAGES.tooWide, { field: 'Du', value: addIsoDays(TODAY, -30) }],
  ['past the horizon', addIsoDays(H, -30), addIsoDays(H, 1), PERIOD_MESSAGES.tooFar, { field: 'Au', value: H }],
  ['starting before today − 5 years', addIsoDays(horizonStart(), -1), addIsoDays(horizonStart(), 30), PERIOD_MESSAGES.tooOld, { field: 'Du', value: horizonStart() }],
])('a link to a window %s keeps the period selector, sends nothing, and loads once fixed', async (_name, from, to, message, fix) => {
  renderAt(`/finance?periode=custom&du=${from}&au=${to}`);
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.getByLabelText('Au')).toHaveValue(to);
  expect(financeApi.getFinanceDashboard).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(fix.field), { target: { value: fix.value } });
  await waitFor(() => expect(financeApi.getFinanceDashboard).toHaveBeenCalledTimes(1));
  expect(financeApi.getFinanceDashboard.mock.calls[0][0]).toMatchObject({ period: 'custom', ...(fix.field === 'Du' ? { from: fix.value, to } : { from, to: fix.value }) });
});

// specs/tech/reservations-backend-mvc.md rule 13 (past side), reading of 2026-11-02 — a custom window starting before today − 5 years is refused with the server's message, and « du » on today − 5 years passes.
test('finance-dashboard-redesign rule 51 (past reading of 2026-11-02) — « du » on today − 5 years passes, one day earlier is refused', () => {
  const S = horizonStart();
  expect(PERIOD_MESSAGES.tooOld).toBe('Date trop ancienne : 5 ans au plus.');
  expect(customWindowError(S, addIsoDays(S, 30))).toBe('');
  expect(customWindowError(addIsoDays(S, -1), addIsoDays(S, 30))).toBe(PERIOD_MESSAGES.tooOld);
});
