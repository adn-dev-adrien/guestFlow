// specs/options/non-card-option-served-persons.md rule 29 — the arrival tile prints the figure the server sends,
// not `quantity`, which stays 1 on a typed line.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getAttention: vi.fn(), getToday: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'] } }) }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { localIsoToday } from '../../utils/isoDay';
import { dayLists } from './dashboardFixtures';

test('rule 29 — a typed line reads the people served, a line without a figure keeps its quantity', async () => {
  const today = localIsoToday();
  dashboardApi.getAttention.mockResolvedValue({ pinned: [], total: 0, items: [] });
  dashboardApi.getToday.mockResolvedValue({ today });
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({
    today,
    arrivals: [{
      id: 1, startDate: today, endDate: today, propertyName: 'Gite', firstName: 'Camille', lastName: 'Martin', resources: [],
      options: [
        { title: 'Linge', quantity: 1, displayCount: 3 },
        { title: 'Ménage', quantity: 2 },
      ],
    }],
  }));
  render(<MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>);
  await screen.findAllByText('Camille Martin');
  screen.getAllByRole('button', { expanded: false }).forEach((b) => fireEvent.click(b));
  expect((await screen.findAllByText(/Linge x3, Ménage x2/)).length).toBeGreaterThan(0);
  expect(screen.queryByText(/Linge x1/)).not.toBeInTheDocument();
});
