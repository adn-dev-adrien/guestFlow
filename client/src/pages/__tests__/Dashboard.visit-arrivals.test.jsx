// specs/resources/outside-booking-fiche-page.md rules 19-21 — the day's outside visits sit among « Arrivées du jour »: the server's items of
// `kind: 'visit'` are drawn by the plugin's `dashboard.arrivals` slot; a click is the role's (administrator → the visit's fiche back to `/`,
// reception → the mini SAS on top of the Accueil, unless locked).
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../api', () => ({
  __esModule: true,
  default: {
    getToday: vi.fn(),
    getPlanningToday: vi.fn(),
    getAttention: vi.fn(),
    markPayment: vi.fn(),
  },
}));
const { mockAuth, navigateSpy, arrival } = vi.hoisted(() => ({
  mockAuth: { user: { roles: ['admin'], enabledPlugins: ['hourly-resources'] } },
  navigateSpy: vi.fn(),
  arrival: { props: null },
}));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => mockAuth }));
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigateSpy }));
vi.mock('../../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));
vi.mock('../../plugins/hourly-resources/ResourceArrivalDialog', () => ({
  default: (props) => { arrival.props = props; return <div data-testid="arrival-dialog">{props.bookingId}</div>; },
}));

import api from '../../api';
import Dashboard from '../Dashboard';

const VISIT = {
  kind: 'visit', pluginId: 'hourly-resources', cardKey: 'visit-12', id: 12, time: '18:00', endTime: '19:00', resourceName: 'Bain nordique', displayName: 'Claire Martin', party: '2 pers. · Hors séjour',
  arrivalSasDone: false, cardState: { state: 'toCollect', label: 'À encaisser', remainingCents: 6000 },
};
const STAY = {
  // date-literal-ok: the day is the mocked server `today`, not the clock
  // A reservation row carries its own `kind` (the reservation/devis discriminator), as the server sends it.
  id: 5, kind: 'reservation', startDate: '2026-11-06', endDate: '2026-11-09', checkInTime: '16:00', propertyName: 'La Granja', firstName: 'Camille', lastName: 'Durand',
  doubleBeds: 1, singleBeds: 0, babyBeds: 0, options: [], resources: [],
};
// date-literal-ok: the day is the mocked server `today`, not the clock
const lists = (arrivals) => ({ today: '2026-10-28', departures: [], arrivals, nextArrival: null });

const renderPage = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><Dashboard /></DialogProvider></ThemeProvider></MemoryRouter>,
);

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.user = { roles: ['admin'], enabledPlugins: ['hourly-resources'] };
  // date-literal-ok: the day is the mocked server `today`, not the clock
  api.getToday.mockResolvedValue({ today: '2026-10-28' });
  api.getAttention.mockResolvedValue({ pinned: [], items: [], total: 0 });
});

test('rule 19 — a visit row reads time, resource, client, party, payment state, among the stays', async () => {
  api.getPlanningToday.mockResolvedValue(lists([STAY, VISIT]));
  renderPage();
  const row = (await screen.findByText('Claire Martin')).closest('tr');
  expect(row).toHaveTextContent('18:00');
  expect(row).toHaveTextContent('Bain nordique');
  expect(row).toHaveTextContent('2 pers. · Hors séjour');
  expect(row).toHaveTextContent('À encaisser');
  expect(row.querySelector('input[type="checkbox"]')).toBeNull();
  expect(screen.getByText('Durand', { exact: false })).toBeInTheDocument();
});

test('rule 19 — an arrived visit carries the « Arrivé » badge', async () => {
  api.getPlanningToday.mockResolvedValue(lists([{ ...VISIT, arrivalSasDone: true }]));
  renderPage();
  const row = (await screen.findByText('Claire Martin')).closest('tr');
  expect(row).toHaveTextContent('Arrivé');
});

test('rule 20 — the administrator\'s click opens the visit\'s fiche, back to the Accueil', async () => {
  api.getPlanningToday.mockResolvedValue(lists([VISIT]));
  renderPage();
  fireEvent.click((await screen.findByText('Claire Martin')).closest('tr'));
  expect(navigateSpy).toHaveBeenCalledWith('/passages/12?from=%2F');
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
});

test('rule 20 — the reception\'s click opens the mini SAS on top of the Accueil, and a completed arrival reads the day again', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['hourly-resources'] };
  api.getPlanningToday.mockResolvedValue(lists([{ ...VISIT, cardState: undefined, arrivalSasLock: null }]));
  renderPage();
  fireEvent.click((await screen.findByText('Claire Martin')).closest('tr'));
  expect(screen.getByTestId('arrival-dialog')).toHaveTextContent('12');
  expect(navigateSpy).not.toHaveBeenCalled();
  expect(screen.queryByText('À encaisser')).toBeNull();
  act(() => arrival.props.onDone());
  await waitFor(() => expect(api.getPlanningToday).toHaveBeenCalledTimes(2));
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
});

test('rule 17 — a visit the server locks for the reception opens nothing', async () => {
  mockAuth.user = { roles: ['reception'], enabledPlugins: ['hourly-resources'] };
  api.getPlanningToday.mockResolvedValue(lists([{ ...VISIT, arrivalSasDone: true, arrivalSasLock: 'done' }]));
  renderPage();
  fireEvent.click((await screen.findByText('Claire Martin')).closest('tr'));
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
});

test('rule 21 — with the plugin off, a visit item is not drawn (nothing else changes)', async () => {
  mockAuth.user = { roles: ['admin'], enabledPlugins: [] };
  api.getPlanningToday.mockResolvedValue(lists([STAY, VISIT]));
  renderPage();
  expect(await screen.findByText(/Durand/)).toBeInTheDocument();
  expect(screen.queryByText('Claire Martin')).toBeNull();
});

test('rule 21 — a stay arrival is drawn as a stay although its row carries `kind: \'reservation\'`', async () => {
  api.getPlanningToday.mockResolvedValue(lists([STAY]));
  renderPage();
  fireEvent.click((await screen.findByText(/Durand/)).closest('tr'));
  expect(navigateSpy).toHaveBeenCalledWith(expect.stringContaining('/reservations/5'));
});
