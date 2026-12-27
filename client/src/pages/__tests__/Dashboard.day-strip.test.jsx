// specs/planning/dashboard-day-strip-and-key-figures.md rules 8, 12, 13 — the strip sits under the page bar, above the key figures and the
// pinned subjects; reception sees the strip and no figure, and makes no request for them.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(), getAttention: vi.fn(), getKeyFigures: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
const { mockAuth } = vi.hoisted(() => ({ mockAuth: { user: { roles: ['admin'], enabledPlugins: [] } } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));
vi.mock('../../components/attentionSubjects', () => ({
  CORE_ATTENTION_SUBJECTS: { 'payment-deadlines': () => <div>PINNED_PAYMENTS</div> },
}));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

// date-literal-ok: the day is the mocked server `today`, not the clock
const TODAY = '2026-12-27';
const SUMMARY = [
  { key: 'arrivals', label: 'Arrivées', count: 0, caption: 'aucune' },
  { key: 'departures', label: 'Départs', count: 0, caption: 'aucun' },
  { key: 'inHouse', label: 'Séjours en cours', count: 2, caption: 'sur 3 logements' },
  { key: 'guests', label: 'Sur place', count: 5, caption: 'personnes ce soir' },
];
const FIGURES = { month: '2026-12', figures: [
  { key: 'collectedMonth', label: 'Encaissé ce mois', value: 1200, format: 'amount', caption: '', comparison: null, href: '/finance?periode=month&mois=2026-12' },
  { key: 'occupancyMonth', label: 'Occupation du mois', value: 50, format: 'percent', caption: '10 nuits sur 20', comparison: null, href: '/finance?periode=month&mois=2026-12' },
] };
const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.user = { roles: ['admin'], enabledPlugins: [] };
  dashboardApi.getToday.mockResolvedValue({ today: TODAY });
  calendarApi.getPlanningToday.mockResolvedValue({ ...dayLists({ today: TODAY }), daySummary: SUMMARY });
  dashboardApi.getAttention.mockResolvedValue({ pinned: [{ key: 'payment-deadlines', severity: 'urgent', count: 1, title: 'Échéances', detail: '1' }], items: [], total: 0 });
  dashboardApi.getKeyFigures.mockResolvedValue(FIGURES);
});

test('the strip, then the key figures, then the pinned subjects, then the day', async () => {
  renderPage();
  const strip = await screen.findByTestId('day-summary-strip');
  const figures = await screen.findByTestId('key-figures');
  const pinned = await screen.findByText('PINNED_PAYMENTS');
  const events = await screen.findByText('Événements à venir');
  expect(follows(strip, figures)).toBe(true);
  expect(follows(figures, pinned)).toBe(true);
  expect(follows(pinned, events)).toBe(true);
  expect(screen.getByText('sur 3 logements')).toBeInTheDocument();
});

test('rule 12 — reception: the strip is drawn, no key figures and no request for them', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: [] };
  renderPage();
  expect(await screen.findByTestId('day-summary-strip')).toBeInTheDocument();
  expect(screen.queryByTestId('key-figures')).not.toBeInTheDocument();
  expect(screen.queryByTestId('key-figures-loading')).not.toBeInTheDocument();
  expect(dashboardApi.getKeyFigures).not.toHaveBeenCalled();
});

test('rule 13 — a failing key-figures call does not hold the day back', async () => {
  dashboardApi.getKeyFigures.mockRejectedValue(new Error('boom'));
  renderPage();
  expect(await screen.findByText('Événements à venir')).toBeInTheDocument();
  expect(await screen.findByText('Impossible de charger les chiffres du mois.')).toBeInTheDocument();
});
