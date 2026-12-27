// specs/planning/dashboard-upcoming-events.md rules 6, 9-10 — the bath's tiles come from the hourly-resources plugin's `dashboard.events` slot:
// an arrival and a departure per outside booking, a « Séance » per stay session; a tap is the role's (administrator → the fiche, reception → the SAS
// unless the server locks it); with the plugin off nothing is drawn.
import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getKeyFigures: vi.fn(() => new Promise(() => {})), getToday: vi.fn(), getAttention: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
const { mockAuth, navigateSpy, dialogs } = vi.hoisted(() => ({
  mockAuth: { user: { roles: ['admin'], enabledPlugins: ['hourly-resources'] } },
  navigateSpy: vi.fn(),
  dialogs: { arrival: null, departure: null },
}));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigateSpy }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));
vi.mock('../../plugins/hourly-resources/ResourceArrivalDialog', () => ({
  default: (props) => { dialogs.arrival = props; return <div data-testid="arrival-dialog">{props.bookingId}</div>; },
}));
vi.mock('../../plugins/hourly-resources/ResourceDepartureDialog', () => ({
  default: (props) => { dialogs.departure = props; return <div data-testid="departure-dialog">{props.bookingId}</div>; },
}));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

// date-literal-ok: the day is the mocked server `today`, not the clock
const TODAY = '2026-10-28';
const BOOKING = {
  id: 12, resourceName: 'Bain nordique', displayName: 'Claire Martin', startTime: '18:00', endTime: '19:00', party: '2 pers.',
  arrivalSasDone: false, departureSasDone: false, departureDue: false, cardState: { state: 'toCollect', label: 'À encaisser', remainingCents: 6000 },
};
const bathEvent = (kind, item = BOOKING, extra = {}) => ({
  key: `booking-${item.id}-${kind}`, kind, date: TODAY, time: kind === 'arrival' ? item.startTime : item.endTime, done: false,
  place: item.resourceName, pluginId: 'hourly-resources', slotKey: 'bath', item,
  sas: { side: kind, done: Boolean(kind === 'arrival' ? item.arrivalSasDone : item.departureSasDone), lock: (kind === 'arrival' ? item.arrivalSasLock : item.departureSasLock) || null },
  ...extra,
});
const SESSION = {
  key: 'session-5-0-x', kind: 'session', date: TODAY, time: '17:00', done: false, place: 'La Granja', pluginId: 'hourly-resources', slotKey: 'bath',
  item: {
    reservationId: 5, resourceName: 'Bain nordique', displayName: 'Camille Durand', propertyName: 'La Granja', start: '17:00', end: '18:30',
  },
};
const stay = {
  id: 5, startDate: TODAY, endDate: TODAY, checkInTime: '16:00', propertyName: 'La Granja', firstName: 'Camille', lastName: 'Durand',
  doubleBeds: 1, singleBeds: 0, babyBeds: 0, options: [], resources: [], cautionAmount: 0,
};
const serve = (events) => calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, events }));
const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);
const tileOf = async (name) => (await screen.findByText(name)).closest('[data-testid="day-event-tile"]');

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.user = { roles: ['admin'], enabledPlugins: ['hourly-resources'] };
  dashboardApi.getToday.mockResolvedValue({ today: TODAY });
  dashboardApi.getAttention.mockResolvedValue({ pinned: [], items: [], total: 0 });
});

test('rule 10 — a booking gives an « Arrivée » and a « Départ » tile: resource, hour range, client, payment state', async () => {
  serve([bathEvent('arrival'), bathEvent('departure')]);
  renderPage();
  await screen.findAllByText('Claire Martin');
  const [arrival, departure] = screen.getAllByTestId('day-event-tile');
  expect(arrival).toHaveTextContent('Bain nordique');
  expect(arrival).toHaveTextContent('18:00');
  expect(arrival).toHaveTextContent('Bain nordique · 18:00–19:00 · 2 pers.');
  expect(arrival).toHaveTextContent('À encaisser');
  expect(arrival).not.toHaveTextContent('Hors séjour');
  expect(departure).toHaveTextContent('19:00');
});

test('rule 10 — a done arrival tile is greyed and carries no « Arrivé » badge (the green check says it)', async () => {
  serve([bathEvent('arrival', { ...BOOKING, arrivalSasDone: true }, { done: true })]);
  renderPage();
  const tile = await tileOf('Claire Martin');
  expect(tile).toHaveAttribute('data-done', 'true');
  expect(within(tile).queryByText('Arrivé')).toBeNull();
});

test('rule 10 — a « Séance » tile names the stay\'s property, the resource and the hours', async () => {
  serve([{ ...SESSION }]);
  renderPage();
  const tile = await tileOf('Camille Durand');
  expect(tile).toHaveAttribute('data-kind', 'session');
  expect(tile).toHaveTextContent('La Granja');
  expect(tile).toHaveTextContent('Bain nordique · 17:00–18:30');
});

test('rule 10 — the administrator\'s tap opens the booking\'s fiche, back to the home, and a session opens its stay', async () => {
  serve([bathEvent('arrival'), SESSION]);
  renderPage();
  fireEvent.click(within(await tileOf('Claire Martin')).getByRole('button', { name: /Claire Martin/ }));
  expect(navigateSpy).toHaveBeenCalledWith('/passages/12?from=%2F');
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
  fireEvent.click(within(await tileOf('Camille Durand')).getByRole('button', { name: /Camille Durand/ }));
  expect(navigateSpy).toHaveBeenLastCalledWith('/reservations/5?from=%2F');
});

test('rule 10 — reception: the arrival button opens the arrival SAS, finance-free, and a completed arrival reads the day again', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['hourly-resources'] };
  serve([bathEvent('arrival', { ...BOOKING, cardState: undefined, arrivalSasLock: null, departureSasLock: null })]);
  renderPage();
  fireEvent.click(within(await tileOf('Claire Martin')).getByRole('button', { name: 'Accueil' }));
  expect(screen.getByTestId('arrival-dialog')).toHaveTextContent('12');
  expect(navigateSpy).not.toHaveBeenCalled();
  expect(screen.queryByText('À encaisser')).toBeNull();
  act(() => dialogs.arrival.onDone());
  await waitFor(() => expect(calendarApi.getPlanningToday).toHaveBeenCalledTimes(2));
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
});

test('rule 10 — reception: the departure button opens the departure SAS', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['hourly-resources'] };
  serve([bathEvent('departure', { ...BOOKING, cardState: undefined, arrivalSasDone: true, arrivalSasLock: 'done', departureSasLock: null })]);
  renderPage();
  fireEvent.click(within(await tileOf('Claire Martin')).getByRole('button', { name: 'Départ' }));
  expect(screen.getByTestId('departure-dialog')).toHaveTextContent('12');
});

test('rule 10 — reception: a SAS the server locks opens nothing, and the tile and a session are inert', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['hourly-resources'] };
  serve([bathEvent('arrival', { ...BOOKING, arrivalSasDone: true, arrivalSasLock: 'done' }, { done: true }), SESSION]);
  renderPage();
  fireEvent.click(await tileOf('Claire Martin'));
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
  fireEvent.click(await tileOf('Camille Durand'));
  expect(navigateSpy).not.toHaveBeenCalled();
});

test('rule 6 — the bath tiles sit among the stays\' tiles in the order the server gave', async () => {
  serve([bathEvent('arrival'), { key: 'arrival-5', kind: 'arrival', date: TODAY, time: '19:30', done: false, place: 'La Granja', reservation: stay }]);
  renderPage();
  await screen.findByText('Camille Durand');
  expect(screen.getAllByTestId('day-event-tile').map((tile) => tile.getAttribute('data-kind'))).toEqual(['arrival', 'arrival']);
  expect(screen.getAllByTestId('day-event-tile')[0]).toHaveTextContent('Bain nordique');
});

test('rule 6 — with the plugin off, a bath event is not drawn and nothing else changes', async () => {
  mockAuth.user = { roles: ['admin'], enabledPlugins: [] };
  serve([bathEvent('arrival'), { key: 'arrival-5', kind: 'arrival', date: TODAY, time: '16:00', done: false, place: 'La Granja', reservation: stay }]);
  renderPage();
  expect(await screen.findByText(/Durand/)).toBeInTheDocument();
  expect(screen.queryByText('Claire Martin')).toBeNull();
});
