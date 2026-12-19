// specs/pricing/establishment-closures.md rule 20 (review of PR #937, R1) — the occupied-dates `to` is exclusive: the
// calendar asks for one month grid up to the day after its last cell, so a closure on the grid's last Sunday
// still stops the drag-select.
import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true, calendarApi: {
    getCalendar: vi.fn(async ({ from, to }) => ({ from, to, stays: [], closures: [] })),
    getCalendarNotes: vi.fn(() => Promise.resolve([])),
    getEstablishmentClosures: vi.fn(() => Promise.resolve([])),
    getPublicHolidays: vi.fn(() => Promise.resolve([])),
    upsertCalendarNote: vi.fn(),
    deleteCalendarNote: vi.fn(),
  },
}));
vi.mock('../../services/catalogueApi', () => ({
  __esModule: true, catalogueApi: {
    getProperties: vi.fn(() => Promise.resolve([{ id: 2, name: 'Lodge' }])),
    getProperty: vi.fn(() => Promise.resolve({ id: 2, name: 'Lodge' })),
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
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));

import { reservationsApi } from '../../services/reservationsApi';
import CalendarPage from '../CalendarPage';
import { monthGridRange } from '../../utils/calendarLayout';
import { addIsoDays, localIsoToday } from '../../utils/isoDay';

// The next month, a year or more ahead, whose last day is a Sunday: its grid ends on that day.
function monthEndingOnSunday() {
  const today = localIsoToday();
  for (let m = 12; m < 48; m += 1) {
    const last = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + m + 1, 0));
    if (last.getUTCDay() === 0) return { year: last.getUTCFullYear(), month: last.getUTCMonth(), last: last.toISOString().slice(0, 10) };
  }
  throw new Error('no month ending on a Sunday');
}

test('rule 20 — the month grid asks the occupied dates up to the day after its last Sunday', async () => {
  const { year, month, last } = monthEndingOnSunday();
  const { from, to } = monthGridRange(year, month);
  expect(to).toBe(last);
  render(
    <MemoryRouter initialEntries={[`/planning?vue=occupation&logement=2&year=${year}&month=${month}`]}>
      <ThemeProvider theme={theme}><CalendarPage bar={{ tabs: null, filter: null }} propertyId={2} /></ThemeProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(reservationsApi.getOccupiedDates).toHaveBeenCalledWith(2, from, addIsoDays(last, 1)));
});
