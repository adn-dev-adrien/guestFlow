// specs/plugins/plugins-phase-1-sdk.md rule 13 — the `dashboard.status` slot: drawn for the admin and the reception, whatever the day lists do
// (loading, failed).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getKeyFigures: vi.fn(() => new Promise(() => {})), getAttention: vi.fn(() => new Promise(() => {})), getToday: vi.fn(() => Promise.resolve({ today: new Date().toISOString().slice(0, 10) })) } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
const { mockAuth } = vi.hoisted(() => ({ mockAuth: { user: { roles: ['admin'] } } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));
// Built once: a `Component` made anew at each call would remount the line on every render.
const { lines } = vi.hoisted(() => ({ lines: [{ key: 'line', pluginId: 'demo', Component: () => 'STATUS_LINE' }] }));
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: (name) => (name === 'dashboard.status' ? lines : []) }));

import { calendarApi } from '../../services/calendarApi';
import Dashboard from '../Dashboard';

const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);

test.each([
  ['admin', 'the lists are loading', () => new Promise(() => {})],
  ['reception', 'the lists failed', () => Promise.reject(new Error('down'))],
])('%s: the line shows while %s', async (role, _, answer) => {
  mockAuth.user = { roles: [role] };
  calendarApi.getPlanningToday.mockReset().mockImplementation(answer);
  renderPage();
  expect(await screen.findByText('STATUS_LINE')).toBeInTheDocument();
});
