// specs/planning/dashboard-on-site-list-and-phone-scroll.md rule 5 — from the home, « Sur place » opens the fiche of the only
// stay on site, and the fiche comes back to the home.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

const { navigateSpy } = vi.hoisted(() => ({ navigateSpy: vi.fn() }));
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigateSpy }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));
vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(), getAttention: vi.fn(), getKeyFigures: vi.fn(() => new Promise(() => {})) } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [] } }) }));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

// date-literal-ok: the day is the mocked server `today`, not the clock
const TODAY = '2026-12-27';

test('the only stay on site opens from the home, with the way back', async () => {
  dashboardApi.getToday.mockResolvedValue({ today: TODAY });
  dashboardApi.getAttention.mockResolvedValue({ pinned: [], items: [], total: 0 });
  calendarApi.getPlanningToday.mockResolvedValue({
    ...dayLists({ today: TODAY }),
    daySummary: [{ key: 'guests', label: 'Sur place', count: 5, caption: 'personnes ce soir', stays: [{ reservationId: 12, clientName: 'Dupont Jean', propertyName: 'Granja', guests: 5 }] }],
  });
  render(<MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Sur place : ouvrir la réservation' }));
  expect(navigateSpy).toHaveBeenCalledWith('/reservations/12?from=%2F');
});
