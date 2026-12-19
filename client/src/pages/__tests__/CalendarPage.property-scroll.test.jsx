// specs/planning/calendar-property-parity.md rules 14-15 — the logement calendar has no month arrows (« Aujourd'hui »
// is the only navigation), and switching logement empties the cache but opens on the month that was in view.
// specs/planning/planning-two-views.md rule 5 — « Occupation » is the calendar, unchanged in what it does: the logement's months, scroll, no month buttons.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true, calendarApi: {
    getCalendar: vi.fn(() => Promise.resolve({ from: '2026-03-01', to: '2026-03-31', today: '2026-03-15', stays: [], closures: [] })),
    getCalendarNotes: vi.fn(() => Promise.resolve([])),
    getPublicHolidays: vi.fn(() => Promise.resolve([])),
    upsertCalendarNote: vi.fn(),
    deleteCalendarNote: vi.fn(),
  },
}));
vi.mock('../../services/catalogueApi', () => ({
  __esModule: true, catalogueApi: {
    getProperties: vi.fn(() => Promise.resolve([{ id: 1, name: 'Gite' }, { id: 2, name: 'Aventura lodge' }])),
    getProperty: vi.fn(() => Promise.resolve({ id: 1, name: 'Gite', cleaningHours: 3 })),
  },
}));
vi.mock('../../services/devisApi', () => ({ __esModule: true, devisApi: { getDevis: vi.fn(() => Promise.resolve([])) } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { getOccupiedDates: vi.fn(() => Promise.resolve([])) } }));
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({ alert: vi.fn(), confirm: vi.fn() }),
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useDayMarkers', () => ({ default: () => ({ markersFor: () => [], legend: [] }) }));
vi.mock('../../hooks/useServerToday', () => ({ default: () => '2026-03-15' }));

import { calendarApi } from '../../services/calendarApi';
import CalendarPage from '../CalendarPage';

const bar = { tabs: null, filter: null };
const page = (propertyId) => (
  <MemoryRouter initialEntries={['/planning?vue=occupation&logement=1&year=2026&month=2']}>
    <ThemeProvider theme={theme}><CalendarPage bar={bar} propertyId={propertyId} /></ThemeProvider>
  </MemoryRouter>
);
const renderPage = (propertyId = 1) => render(page(propertyId));

test('rule 14 — no « Mois précédent / Mois suivant » on a logement, only « Aujourd\'hui »', async () => {
  renderPage();
  expect(await screen.findByRole('button', { name: /Aujourd'hui/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Mois (précédent|suivant)/ })).toBeNull();
});

test('rule 15 — each month of the logement is read once from the shared calendar endpoint', async () => {
  renderPage();
  await waitFor(() => expect(calendarApi.getCalendar).toHaveBeenCalled());
  const calls = calendarApi.getCalendar.mock.calls.map(([q]) => `${q.propertyId}:${q.from}`);
  expect(new Set(calls).size).toBe(calls.length);
  expect(calendarApi.getCalendar.mock.calls[0][0]).toMatchObject({ propertyId: 1 });
});

test('rule 15 — switching logement reads the same months for the other logement', async () => {
  const view = renderPage();
  await waitFor(() => expect(calendarApi.getCalendar).toHaveBeenCalled());
  const fromsBefore = new Set(calendarApi.getCalendar.mock.calls.map(([q]) => q.from));
  calendarApi.getCalendar.mockClear();
  view.rerender(page(2));
  await waitFor(() => expect(calendarApi.getCalendar.mock.calls.some(([q]) => q.propertyId === 2)).toBe(true));
  const march = calendarApi.getCalendar.mock.calls.find(([q]) => q.propertyId === 2 && fromsBefore.has(q.from));
  expect(march).toBeTruthy();
});
