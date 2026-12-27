// server-test-isolation.md rule 11 — a « nothing shown » check first waits for the answer that could show it.
// specs/design-system/ds-sweep-planning.md rule 28 — nothing loads before the server's date is known (the lists
// themselves are the server's, specs/planning/dashboard-planning-scroll.md rule 1); the attention subjects —
// email readiness included — are only loaded for an admin (an accountant would get a 403).
// specs/planning/upcoming-reservations-cards.md rule 7 — never the UTC date, which still read yesterday between
// midnight and 2 a.m. in Paris: when the server cannot be asked the home still loads.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import { addIsoDays, localIsoToday } from '../../utils/isoDay';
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

const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);

beforeEach(() => {
  mockAuth.user = { roles: ['admin'] };
  // date-literal-ok: the day is the mocked server `today`, not the clock
  calendarApi.getPlanningToday.mockReset().mockResolvedValue(dayLists({ today: '2026-10-25' }));
  dashboardApi.getAttention.mockReset().mockResolvedValue({
    pinned: [], total: 2, items: [{ key: 'email-readiness', severity: 'todo', count: 2, title: 'E-mails incomplets', detail: '' }],
  });
  dashboardApi.getToday.mockReset().mockResolvedValue({ today: '2026-10-25' });
});
afterEach(() => { vi.useRealTimers(); });

test('specs/design-system/ds-sweep-planning.md rule 28: the Dashboard loads once the server date is known', async () => {
  renderPage();
  await waitFor(() => expect(calendarApi.getPlanningToday).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("Aucun événement aujourd'hui")).toBeInTheDocument();
  expect(screen.queryByLabelText('Date affichée')).not.toBeInTheDocument();
});

test('specs/design-system/ds-sweep-planning.md rule 28: nothing loads before the server date is known', async () => {
  let answer;
  dashboardApi.getToday.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  renderPage();
  await new Promise((r) => setTimeout(r, 20));
  expect(calendarApi.getPlanningToday).not.toHaveBeenCalled();
  answer({ today: '2026-03-29' });
  await waitFor(() => expect(calendarApi.getPlanningToday).toHaveBeenCalledTimes(1));
});

test('specs/emails/guest-email-texts-made-simple.md rule 7: the email readiness alert is an admin read — not loaded for an accountant', async () => {
  const admin = renderPage();
  expect(await screen.findByText('E-mails incomplets')).toBeInTheDocument();
  admin.unmount();
  dashboardApi.getAttention.mockClear();
  mockAuth.user = { roles: ['accountant'] };
  renderPage();
  await waitFor(() => expect(calendarApi.getPlanningToday).toHaveBeenCalled());
  expect(dashboardApi.getAttention).not.toHaveBeenCalled();
  expect(screen.queryByText('E-mails incomplets')).not.toBeInTheDocument();
});

test('specs/planning/upcoming-reservations-cards.md rule 7: at 01:54 in Paris, when the server cannot answer, the home still loads on the browser\'s day', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2026-10-17T23:54:00Z'));
  dashboardApi.getToday.mockRejectedValue(new Error('offline'));
  renderPage();
  // The browser's calendar day: the 18th wherever the clock reads Paris time (the CI runs both).
  if (process.env.TZ === 'Europe/Paris') expect(localIsoToday()).toBe('2026-10-18');
  await waitFor(() => expect(calendarApi.getPlanningToday).toHaveBeenCalledTimes(1));
});

test('specs/planning/upcoming-reservations-cards.md rule 7: day arithmetic stays on the calendar across the October time change', () => {
  expect(addIsoDays('2026-10-24', 1)).toBe('2026-10-25');
  expect(addIsoDays('2026-10-25', 1)).toBe('2026-10-26');
  expect(addIsoDays('2026-10-18', 30)).toBe('2026-11-17');
  expect(addIsoDays('2026-03-01', -1)).toBe('2026-02-28');
});

test('specs/design-system/ds-sweep-planning.md rule 28: adding days crosses the clock changes and month ends on the calendar', () => {
  expect(addIsoDays('2026-10-25', 1)).toBe('2026-10-26'); // date-literal-ok: pure calendar arithmetic, never compared with today
  expect(addIsoDays('2026-10-25', 13)).toBe('2026-11-07'); // date-literal-ok: pure calendar arithmetic, never compared with today
  expect(addIsoDays('2026-03-29', 1)).toBe('2026-03-30'); // date-literal-ok: pure calendar arithmetic, never compared with today
  expect(addIsoDays('2026-03-01', -1)).toBe('2026-02-28'); // date-literal-ok: pure calendar arithmetic, never compared with today
  expect(addIsoDays('2026-12-31', 1)).toBe('2027-01-01'); // date-literal-ok: pure calendar arithmetic, never compared with today
});

test('specs/design-system/ds-sweep-planning.md rule 28: the local fallback is the browser’s own date, not the UTC one', () => {
  const lateEvening = new Date(2026, 9, 18, 0, 30);
  expect(localIsoToday(lateEvening)).toBe('2026-10-18'); // date-literal-ok: pure calendar arithmetic, never compared with today
});
