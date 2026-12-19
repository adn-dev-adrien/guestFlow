// specs/planning/dashboard-events-fiche-and-sas.md rules 3-7 — on the home the tile opens the fiche (administrator), a separate button opens the SAS over the
// home (no navigation), a click on that button never reaches the tile, the reception's tile is inert and its button obeys the server's lock, and no `sas` means no button.
import React from 'react';
import { render, screen, within, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(), getAttention: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
const { mockAuth, navigateSpy, dialog } = vi.hoisted(() => ({
  mockAuth: { user: { roles: ['admin'], enabledPlugins: ['sas'] } },
  navigateSpy: vi.fn(),
  dialog: { props: null },
}));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigateSpy }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));
vi.mock('../../plugins/sas/ReservationSasDialog', () => ({
  __esModule: true,
  default: (props) => { dialog.props = props; return props.open ? <div data-testid="sas-dialog">{`${props.mode}:${props.reservationId}`}</div> : null; },
}));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

// date-literal-ok: the day is the mocked server `today`, not the clock
const TODAY = '2026-10-28';
const stay = (id, extra = {}) => ({
  id, startDate: TODAY, endDate: TODAY, checkInTime: '16:00', checkOutTime: '10:00', propertyName: `Gîte ${id}`,
  firstName: 'Camille', lastName: `Client${id}`, doubleBeds: 1, singleBeds: 0, babyBeds: 0, options: [], resources: [], cautionAmount: 0, ...extra,
});
const withSas = (event, sas) => ({ ...event, sas });
const serve = (...events) => calendarApi.getPlanningToday.mockResolvedValue({ today: TODAY, events, nextArrival: null });
const [arrival2] = dayLists({ today: TODAY, arrivals: [stay(2)] }).events;
const [departure1] = dayLists({ today: TODAY, departures: [stay(1, { checkInDone: 1 })] }).events;
const openFiche = (tile) => {
  fireEvent.click(within(tile).getByRole('button', { expanded: false }));
  fireEvent.click(within(tile).getByRole('button', { name: 'Ouvrir la fiche' }));
};
const tiles = () => screen.getAllByTestId('day-event-tile');
const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);

beforeEach(() => {
  vi.clearAllMocks();
  dialog.props = null;
  mockAuth.user = { roles: ['admin'], enabledPlugins: ['sas'] };
  dashboardApi.getToday.mockResolvedValue({ today: TODAY });
  dashboardApi.getAttention.mockResolvedValue({ pinned: [], items: [], total: 0 });
});

test('rule 3 — the administrator opens the stay\'s fiche from the line', async () => {
  serve(withSas(arrival2, { side: 'arrival', done: false, lock: null }));
  renderPage();
  await screen.findByText('Événements à venir');
  openFiche(tiles()[0]);
  expect(navigateSpy).toHaveBeenCalledWith('/reservations/2?from=%2F');
});

test('rules 4, 6 — the SAS button opens the SAS over the home, never the fiche, and finishing it reads the day again', async () => {
  serve(withSas(arrival2, { side: 'arrival', done: false, lock: null }));
  renderPage();
  await screen.findByText('Événements à venir');
  fireEvent.click(within(tiles()[0]).getByRole('button', { name: 'Accueil' }));
  expect(screen.getByTestId('sas-dialog')).toHaveTextContent('arrival:2');
  expect(navigateSpy).not.toHaveBeenCalled();
  act(() => dialog.props.onDone());
  await waitFor(() => expect(calendarApi.getPlanningToday).toHaveBeenCalledTimes(2));
  expect(screen.queryByTestId('sas-dialog')).toBeNull();
});

test('rule 6 — a departure\'s button opens the departure SAS; closing leaves the home as it was', async () => {
  serve(withSas(departure1, { side: 'departure', done: false, lock: null }));
  renderPage();
  await screen.findByText('Événements à venir');
  fireEvent.click(within(tiles()[0]).getByRole('button', { name: 'Départ' }));
  expect(screen.getByTestId('sas-dialog')).toHaveTextContent('departure:1');
  act(() => dialog.props.onClose());
  expect(screen.queryByTestId('sas-dialog')).toBeNull();
  expect(calendarApi.getPlanningToday).toHaveBeenCalledTimes(1);
});

test('rule 4 — a done SAS shows the green check and stays openable to review', async () => {
  serve(withSas(arrival2, { side: 'arrival', done: true, lock: null }));
  renderPage();
  await screen.findByText('Événements à venir');
  const button = within(tiles()[0]).getByRole('button', { name: 'Revoir l’accueil' });
  expect(within(button).getByTestId('CheckCircleIcon')).toBeInTheDocument();
  fireEvent.click(button);
  expect(screen.getByTestId('sas-dialog')).toBeInTheDocument();
});

test('rule 5 — no `sas` on the event, no button', async () => {
  serve(arrival2);
  renderPage();
  await screen.findByText('Événements à venir');
  expect(within(tiles()[0]).queryByRole('button', { name: /Accueil|Départ/ })).toBeNull();
});

test('rule 7 — reception: the tile is inert (no button role, no navigation), the button opens the SAS', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['sas'] };
  serve(withSas(arrival2, { side: 'arrival', done: false, lock: null }));
  renderPage();
  await screen.findByText('Événements à venir');
  expect(tiles()[0]).not.toHaveAttribute('role', 'button');
  fireEvent.click(tiles()[0]);
  expect(navigateSpy).not.toHaveBeenCalled();
  expect(screen.queryByTestId('sas-dialog')).toBeNull();
  fireEvent.click(within(tiles()[0]).getByRole('button', { name: 'Accueil' }));
  expect(screen.getByTestId('sas-dialog')).toBeInTheDocument();
  expect(dialog.props.canOpenReservation).toBe(false);
});

test('rule 5 — reception: a locked button is disabled and says why', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['sas'] };
  serve(withSas(arrival2, { side: 'arrival', done: false, lock: 'future' }));
  renderPage();
  await screen.findByText('Événements à venir');
  const button = within(tiles()[0]).getByRole('button', { name: "Check-in à venir — modifiable le jour de l'arrivée" });
  expect(button).toBeDisabled();
});

test('rule 4 — a tick or the button never opens the fiche behind them', async () => {
  serve(withSas(arrival2, { side: 'arrival', done: false, lock: null }));
  renderPage();
  await screen.findByText('Événements à venir');
  fireEvent.click(within(tiles()[0]).getByRole('checkbox', { name: /Logement prêt/ }));
  fireEvent.click(within(tiles()[0]).getByRole('button', { name: 'Accueil' }));
  expect(navigateSpy).not.toHaveBeenCalled();
});
