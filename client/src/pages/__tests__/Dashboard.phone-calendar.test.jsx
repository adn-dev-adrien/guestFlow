// specs/planning/dashboard-on-site-list-and-phone-scroll.md rules 1-3 — the home's calendar takes part of the phone screen
// only; a calendar given no height keeps the scroller's own.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

const { scroller } = vi.hoisted(() => ({ scroller: vi.fn() }));
vi.mock('../../components/InfiniteMonthScroller', () => ({ __esModule: true, default: (props) => { scroller(props); return <div>SCROLLER</div>; } }));
vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn(), getCalendar: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(), getAttention: vi.fn(), getKeyFigures: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [] } }) }));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import CumulativeMonthCalendar from '../../components/CumulativeMonthCalendar';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

// date-literal-ok: the day is the mocked server `today`, not the clock
const TODAY = '2026-12-27';
const wrap = (node) => <MemoryRouter><ThemeProvider theme={theme}><DialogProvider>{node}</DialogProvider></ThemeProvider></MemoryRouter>;

beforeEach(() => {
  vi.clearAllMocks();
  dashboardApi.getToday.mockResolvedValue({ today: TODAY });
  calendarApi.getPlanningToday.mockResolvedValue({ ...dayLists({ today: TODAY }), daySummary: [] });
  dashboardApi.getAttention.mockResolvedValue({ pinned: [], items: [], total: 0 });
  dashboardApi.getKeyFigures.mockResolvedValue({ month: '2026-12', figures: [] });
});

test('the home gives the scroller 65 % of the height under the page bar, 50vh without dvh', async () => {
  render(wrap(<Dashboard />));
  expect(await screen.findByText('SCROLLER')).toBeInTheDocument();
  await waitFor(() => expect(scroller.mock.lastCall[0].phoneHeight).toEqual({
    height: 'calc((100dvh - var(--gf-page-bar-bottom, 64px)) * 0.65)', withoutDvh: '50vh',
  }));
});

test('a calendar given no height passes none', () => {
  render(wrap(<CumulativeMonthCalendar />));
  expect(scroller.mock.lastCall[0].phoneHeight).toBeUndefined();
});
