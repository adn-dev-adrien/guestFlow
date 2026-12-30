// specs/planning/shell-and-home-day-first.md rules 1–3, 11, 19 — the home shows the day first: pinned subjects, « À traiter »
// (right under the key figures, dashboard-ical-new-reservations rule 21), then the day's events (the one « Événements à venir »
// list that replaced the two day lists); no KPI tile; counts re-read after a write. (Rule 19, the date cluster, is superseded
// by specs/planning/dashboard-planning-scroll.md rule 6.)
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';
import { DATA_CHANGED_EVENT } from '../../constants/appEvents';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getKeyFigures: vi.fn(() => new Promise(() => {})), getToday: vi.fn(), getAttention: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
const { mockAuth } = vi.hoisted(() => ({ mockAuth: { user: { roles: ['admin'], enabledPlugins: [] } } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => <div>CUMULATIVE_CALENDAR</div> }));
vi.mock('../../components/attentionSubjects', () => ({
  CORE_ATTENTION_SUBJECTS: { 'payment-deadlines': () => <div>PINNED_PAYMENTS</div> },
}));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

const ATTENTION = {
  pinned: [{ key: 'payment-deadlines', severity: 'urgent', count: 2, title: 'Échéances de paiement', detail: '2 en retard' }],
  items: [{ key: 'email-pending', severity: 'info', count: 3, title: 'E-mails à vérifier', detail: '3 messages à envoyer' }],
  total: 3,
};

const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);
const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.user = { roles: ['admin'], enabledPlugins: [] };
  dashboardApi.getToday.mockResolvedValue({ today: '2026-10-19' });
  // date-literal-ok: the day is the mocked server `today`, not the clock
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: '2026-10-19' }));
  dashboardApi.getAttention.mockResolvedValue(ATTENTION);
});

test('rule 1: pinned → « À traiter » → Événements à venir → calendar', async () => {
  renderPage();
  const pinned = await screen.findByText('PINNED_PAYMENTS');
  const events = await screen.findByText('Événements à venir');
  const inbox = await screen.findByRole('heading', { name: 'À traiter' });
  const calendar = screen.getByText('CUMULATIVE_CALENDAR');
  expect(follows(pinned, inbox)).toBe(true);
  expect(follows(inbox, events)).toBe(true);
  expect(follows(events, calendar)).toBe(true);
  expect(screen.getByTestId('attention-total')).toHaveTextContent('3');
});

test('rule 2: no KPI tile, and the home no longer loads the properties nor the 30-day list for them', async () => {
  renderPage();
  await screen.findByText('Événements à venir');
  expect(screen.queryByText('Logements')).not.toBeInTheDocument();
  expect(screen.queryByText('Réservations (30j)')).not.toBeInTheDocument();
  expect(screen.queryByText('Arrivées (date sélectionnée)')).not.toBeInTheDocument();
  expect(catalogueApi.getProperties).not.toHaveBeenCalled();
  expect(calendarApi.getPlanningToday).toHaveBeenCalledTimes(1);
});

test('rule 11: a write anywhere makes the home read its counts again', async () => {
  renderPage();
  await screen.findByRole('heading', { name: 'À traiter' });
  expect(dashboardApi.getAttention).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT));
  await waitFor(() => expect(dashboardApi.getAttention).toHaveBeenCalledTimes(2));
});
