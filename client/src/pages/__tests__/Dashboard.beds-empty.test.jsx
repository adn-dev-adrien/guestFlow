// specs/linen/bed-config-in-linen-card.md rule 11 (audit 2026-10-27) — a stay without any bed count (no
// bed-linen option: the server zeroes them, rule 7) shows no « Lits : D:0 / S:0 / B:0 ».
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getKeyFigures: vi.fn(() => new Promise(() => {})), getAttention: vi.fn(), getToday: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
const { mockAuth } = vi.hoisted(() => ({ mockAuth: { user: { roles: ['admin'] } } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('../../components/IcalDateDriftAlert', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/IcalCancellationAlert', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/NewReservationsAlert', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/EmailPendingAlert', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/EmailReadinessAlert', () => ({ __esModule: true, default: () => <div>EMAIL_READINESS</div> }));
vi.mock('../../components/TwoFactorNudgeCard', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/CancellationCompensationsPendingAlert', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/PaymentDeadlinesAlert', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/UpdateAvailableAlert', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

// The stay's detail is folded behind a summary row (specs/planning/dashboard-day-strip-and-key-figures.md rule 1).
const openFolds = () => screen.getAllByRole('button', { name: /^(Lits|Options|Note)/i }).forEach((b) => fireEvent.click(b));

const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);

const STAY = { id: 1, startDate: '2026-10-25', endDate: '2026-10-27', propertyName: 'Gite', firstName: 'Camille', lastName: 'Martin', options: [], resources: [] };

// date-literal-ok: the day is the mocked server `today`, not the clock
const day = (arrival) => dayLists({ today: '2026-10-25', arrivals: [arrival] });

beforeEach(() => {
  mockAuth.user = { roles: ['admin'] };
  dashboardApi.getAttention.mockReset().mockResolvedValue({ pinned: [], total: 0, items: [] });
  dashboardApi.getToday.mockReset().mockResolvedValue({ today: '2026-10-25' });
});

test('rule 11: no bed count → « — » on the arrival tile, no « Lits » line', async () => {
  calendarApi.getPlanningToday.mockReset().mockResolvedValue(day({ ...STAY, doubleBeds: 0, singleBeds: 0, babyBeds: 0 }));
  renderPage();
  await waitFor(() => expect(screen.getAllByText('Camille Martin').length).toBeGreaterThan(0));
  expect(screen.queryByText(/D:0 \/ S:0/)).not.toBeInTheDocument();
});

test('rule 11: a stay with beds still shows them', async () => {
  calendarApi.getPlanningToday.mockReset().mockResolvedValue(day({ ...STAY, doubleBeds: 1, singleBeds: 2, babyBeds: 0 }));
  renderPage();
  await screen.findAllByText('Camille Martin');
  openFolds();
  expect((await screen.findAllByText(/1 double, 2 simples/)).length).toBeGreaterThan(0);
});
