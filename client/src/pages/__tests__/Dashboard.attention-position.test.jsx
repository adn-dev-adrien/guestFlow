// specs/planning/dashboard-ical-new-reservations.md rule 21 — the pinned subjects then « À traiter » sit right under the key
// figures: they neither wait for the day's lists nor fail with them.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(), getAttention: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [] } }) }));
vi.mock('../../components/DashboardKeyFigures', () => ({ __esModule: true, default: () => <div>KEY_FIGURES</div> }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => <div>CUMULATIVE_CALENDAR</div> }));
vi.mock('../../components/attentionSubjects', () => ({
  CORE_ATTENTION_SUBJECTS: { 'payment-deadlines': () => <div>PINNED_PAYMENTS</div> },
}));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

const ATTENTION = {
  pinned: [{ key: 'payment-deadlines', severity: 'urgent', count: 1, title: 'Échéances de paiement', detail: '1 en retard' }],
  items: [{ key: 'new-reservations', severity: 'info', count: 1, title: 'Nouvelles réservations', detail: 'Sur les dernières 24 h' }],
  total: 1,
};

const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);
const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const inbox = () => screen.findByRole('heading', { name: 'À traiter' });
const expectUnderKeyFigures = async () => {
  const heading = await inbox();
  const pinned = screen.getByText('PINNED_PAYMENTS');
  expect(follows(screen.getByText('KEY_FIGURES'), pinned)).toBe(true);
  expect(follows(pinned, heading)).toBe(true);
  return heading;
};

beforeEach(() => {
  vi.clearAllMocks();
  dashboardApi.getToday.mockResolvedValue({ today: '2026-10-19' }); // date-literal-ok: the mocked server's day, never the clock's
  // date-literal-ok: the day is the mocked server `today`, not the clock
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: '2026-10-19' }));
  dashboardApi.getAttention.mockResolvedValue(ATTENTION);
});

test('« À traiter » comes above the day\'s events', async () => {
  renderPage();
  const events = await screen.findByText('Événements à venir');
  expect(follows(await expectUnderKeyFigures(), events)).toBe(true);
});

test('« À traiter » does not wait for the day\'s lists', async () => {
  calendarApi.getPlanningToday.mockReturnValue(new Promise(() => {}));
  renderPage();
  await expectUnderKeyFigures();
});

test('« À traiter » stays when the day\'s lists fail', async () => {
  calendarApi.getPlanningToday.mockRejectedValue(new Error('boom'));
  renderPage();
  await screen.findByText('Impossible de charger le tableau de bord.');
  await expectUnderKeyFigures();
});
