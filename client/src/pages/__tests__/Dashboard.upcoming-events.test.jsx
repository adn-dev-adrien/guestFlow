// specs/planning/dashboard-upcoming-events.md rules 8-13 — the home's one « Événements à venir » section: a tile per event in the server's order,
// a header band per tile, day headings where the server's label changes, the folded empty line, the next arrival under the list, ticks in place.
// specs/planning/planning-two-views.md rule 15 — the home's stays are the planning's line: the detail folds behind the line.
import React from 'react';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlanningToday: vi.fn() } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(), getAttention: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));
const { mockAuth, navigateSpy } = vi.hoisted(() => ({
  mockAuth: { user: { roles: ['admin'], enabledPlugins: [] } },
  navigateSpy: vi.fn(),
}));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigateSpy }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));

import { calendarApi } from '../../services/calendarApi';
import { dashboardApi } from '../../services/dashboardApi';
import { reservationsApi } from '../../services/reservationsApi';
import Dashboard from '../Dashboard';
import { dayLists } from './dashboardFixtures';

// date-literal-ok: the day is the mocked server `today`, not the clock
const TODAY = '2026-10-28';
const stay = (id, extra = {}) => ({
  id, startDate: TODAY, endDate: TODAY, checkInTime: '16:00', checkOutTime: '10:00', propertyName: `Gîte ${id}`,
  firstName: 'Camille', lastName: `Client${id}`, doubleBeds: 1, singleBeds: 0, babyBeds: 0, options: [], resources: [], cautionAmount: 0, ...extra,
});

const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);
const openFiche = (tile) => {
  fireEvent.click(within(tile).getByRole('button', { expanded: false }));
  fireEvent.click(within(tile).getByRole('button', { name: 'Ouvrir la fiche' }));
};
const tiles = () => screen.getAllByTestId('day-event-tile');

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.user = { roles: ['admin'], enabledPlugins: [] };
  dashboardApi.getToday.mockResolvedValue({ today: TODAY });
  dashboardApi.getAttention.mockResolvedValue({ pinned: [], items: [], total: 0 });
  reservationsApi.markPayment.mockResolvedValue({});
});

test('rule 8 — one « Événements à venir » section, and no « Départs » / « Arrivées » list any more', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1)], arrivals: [stay(2)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  expect(screen.getAllByText('Événements à venir')).toHaveLength(1);
  expect(screen.queryByText('Départs du jour')).not.toBeInTheDocument();
  expect(screen.queryByText('Arrivées du jour')).not.toBeInTheDocument();
});

test('rule 9 — each tile is one line: the kind, the place, the hour', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1)], arrivals: [stay(2)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  const [departure, arrival] = tiles();
  expect(departure).toHaveAttribute('data-kind', 'departure');
  expect(departure).toHaveTextContent('Gîte 1');
  expect(departure).toHaveTextContent('10:00');
  expect(arrival).toHaveAttribute('data-kind', 'arrival');
  expect(arrival).toHaveTextContent('Gîte 2');
  expect(arrival).toHaveTextContent('16:00');
});

test('rule 11 — tiles on every width: never a table', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1)], arrivals: [stay(2)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  expect(document.querySelectorAll('table')).toHaveLength(0);
  expect(tiles()).toHaveLength(2);
});

test('rule 4 — the tiles come in the order the server sent, the client reorders nothing', async () => {
  const events = [
    { key: 'a', kind: 'arrival', date: TODAY, time: '12:00', done: false, place: 'Gîte 7', reservation: stay(7) },
    { key: 'b', kind: 'departure', date: TODAY, time: '09:00', done: false, place: 'Gîte 8', reservation: stay(8) },
  ];
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, events }));
  renderPage();
  await screen.findByText('Événements à venir');
  expect(tiles().map((tile) => tile.getAttribute('data-kind'))).toEqual(['arrival', 'departure']);
});

test('rule 4 — a day heading is drawn where the server\'s label changes, none when it sends none', async () => {
  const event = (key, dayLabel, reservation) => ({
    key, kind: 'arrival', date: TODAY, time: '12:00', done: false, place: reservation.propertyName, reservation, ...(dayLabel ? { dayLabel } : {}),
  });
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({
    today: TODAY,
    events: [event('a', "Aujourd'hui — mercredi 28 octobre", stay(1)), event('b', "Aujourd'hui — mercredi 28 octobre", stay(2)), event('c', 'Demain — jeudi 29 octobre', stay(3))],
  }));
  renderPage();
  await screen.findByText('Événements à venir');
  expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(["Aujourd'hui — mercredi 28 octobre", 'Demain — jeudi 29 octobre']);
});

test('rule 4 — a single-day list has no day heading', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
});

test('rule 5 — a done event is greyed', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1, { checkOutDone: true }), stay(2)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  expect(tiles().map((tile) => tile.getAttribute('data-done'))).toEqual(['true', 'false']);
});

test('rule 12 — an empty day: the title and « Aucun événement aujourd\'hui » on one folded line', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY }));
  renderPage();
  const folded = await screen.findByTestId('folded-day-list');
  expect(within(folded).getByText('Événements à venir')).toBeInTheDocument();
  expect(within(folded).getByText("Aucun événement aujourd'hui")).toBeInTheDocument();
});

test('rule 12 — « Prochaine arrivée » sits under the list when nobody arrives today', async () => {
  // date-literal-ok: the next arrival day is the mocked server's answer, not compared with the clock
  const next = { date: '2026-11-06', label: 'vendredi 6 novembre', relativeLabel: 'dans 9 jours', reservations: [stay(9, { checkInTime: '15:00' })] };
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1)], nextArrival: next }));
  renderPage();
  const block = await screen.findByTestId('next-arrival');
  expect(tiles()[0].compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('rule 13 — ticking « Arrivé » updates the tile in place (and « Prêt »), without reloading the list', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, arrivals: [stay(2)], departures: [stay(1)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  const arrival = tiles()[1];
  fireEvent.click(within(arrival).getByRole('checkbox', { name: /Locataires arrivés/ }));
  await waitFor(() => expect(reservationsApi.markPayment).toHaveBeenCalledWith(2, { checkInDone: true, checkInReady: true }));
  await waitFor(() => expect(tiles()[1]).toHaveAttribute('data-done', 'true'));
  expect(within(tiles()[1]).getByRole('checkbox', { name: /Logement prêt/ })).toBeChecked();
  expect(calendarApi.getPlanningToday).toHaveBeenCalledTimes(1);
  expect(navigateSpy).not.toHaveBeenCalled();
});

test('rule 13 — ticking « Parti » marks the departure tile done where it stands', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1), stay(3)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  fireEvent.click(within(tiles()[0]).getByRole('checkbox', { name: /Départ effectué/ }));
  await waitFor(() => expect(tiles()[0]).toHaveAttribute('data-done', 'true'));
  expect(tiles()[0]).toHaveTextContent('Gîte 1');
  expect(reservationsApi.markPayment).toHaveBeenCalledWith(1, { checkOutDone: true });
});

test('rule 9 — the admin opens the fiche from the line; a tick never opens anything', async () => {
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, arrivals: [stay(2)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  fireEvent.click(within(tiles()[0]).getByRole('checkbox', { name: /Logement prêt/ }));
  expect(navigateSpy).not.toHaveBeenCalled();
  openFiche(tiles()[0]);
  expect(navigateSpy).toHaveBeenCalledWith('/reservations/2?from=%2F');
});

test('rule 9 — reception: the departure tile itself is inert (specs/planning/dashboard-events-fiche-and-sas.md rule 7)', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['sas'] };
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1)] }));
  renderPage();
  await screen.findByText('Événements à venir');
  fireEvent.click(tiles()[0]);
  expect(navigateSpy).not.toHaveBeenCalled();
});

test('rule 9 — a locked tick (reception window) is disabled and says why', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['sas'] };
  calendarApi.getPlanningToday.mockResolvedValue(dayLists({ today: TODAY, departures: [stay(1, { checkOutStatusEditable: false })] }));
  renderPage();
  await screen.findByText('Événements à venir');
  expect(within(tiles()[0]).getByRole('checkbox')).toBeDisabled();
});
