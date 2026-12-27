// specs/tech/reservations-backend-mvc.md rule 12, reading of 2026-11-02 (audit R19-L1) — the fiche and the devis say
// « Séjour trop long. » under the dates as soon as the departure is more than 366 nights after the arrival, ask for
// no quote for such a range (a 9999 departure froze the server), and « Enregistrer » refuses before any request.
// The button is the shared bar's: specs/reservations/reservation-page-action-bar.md rule 6.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import { stayDatesMessage, isQuotableStay } from '../../utils/stayDates';
import { STAY_DATE_INVALID_MESSAGE, STAY_DATES_ORDER_MESSAGE, STAY_TOO_LONG_MESSAGE } from '../../constants/stayDates';
import { horizonStart } from '../../utils/dateHorizon';
import { addIsoDays, localIsoToday } from '../../utils/isoDay';

vi.setConfig({ testTimeout: 30000 });

const dialogs = { alert: vi.fn(async () => {}), confirm: vi.fn(async () => false), prompt: vi.fn() };

const apiDomains = await vi.hoisted(async () => (await import('../../__tests__/apiDomainMocks')).apiDomainMocks(() => {
  const calls = {};
  const handler = {
    get(_t, name) {
      if (name === '__esModule') return false;
      if (!calls[name]) calls[name] = vi.fn(async () => ([]));
      return calls[name];
    },
  };
  return { __esModule: true, default: new Proxy({}, handler) };
}));
vi.mock('../../services/settingsApi', () => apiDomains.settings());
vi.mock('../../services/clientsApi', () => apiDomains.clients());
vi.mock('../../services/catalogueApi', () => apiDomains.catalogue());
vi.mock('../../services/pricingApi', () => apiDomains.pricing());
vi.mock('../../services/reservationsApi', () => apiDomains.reservations());
vi.mock('../../services/paymentsApi', () => apiDomains.payments());
vi.mock('../../services/financeApi', () => apiDomains.finance());
vi.mock('../../services/emailsApi', () => apiDomains.emails());
vi.mock('../../services/devisApi', () => apiDomains.devis());
vi.mock('../../services/calendarApi', () => apiDomains.calendar());
vi.mock('../../services/dashboardApi', () => apiDomains.dashboard());
vi.mock('../../services/pluginsApi', () => apiDomains.plugins());
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => dialogs,
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));

import { settingsApi as api } from '../../services/settingsApi';
import ReservationPage from '../ReservationPage';
import { findFolded } from './ficheFolds';

const TOO_LONG = 'Séjour trop long.';
// Inside the date horizon (rule 13): the arrival a month ahead, 366 nights then 367.
const ARRIVAL = addIsoDays(localIsoToday(), 30);
const STORED_DEPARTURE = addIsoDays(ARRIVAL, 2);
const LAST_SOUND_DEPARTURE = addIsoDays(ARRIVAL, 366);
const ONE_NIGHT_TOO_MANY = addIsoDays(ARRIVAL, 367);
const FICHE = {
  id: 22331, kind: 'reservation', clientId: 1, propertyId: 1, startDate: ARRIVAL, endDate: STORED_DEPARTURE,
  platform: 'direct', adults: 2, reservationNumber: '209922331', options: [], resources: [], customOptions: [],
  depositAmount: 90, depositPaid: 0, balanceAmount: 210, balancePaid: 0, finalPrice: 300, updatedAt: `${localIsoToday()} 10:00:00`,
};
const DEVIS = {
  id: 77, clientId: 1, propertyId: 1, startDate: ARRIVAL, endDate: STORED_DEPARTURE, status: 'sent',
  adults: 2, platform: 'direct', notes: '', updatedAt: `${localIsoToday()} 10:00:00`, options: [], resources: [], customOptions: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Granja', singleBeds: 2, doubleBeds: 2, defaultCheckIn: '16:00', defaultCheckOut: '10:00' }]);
  api.getClients.mockResolvedValue([{ id: 1, firstName: 'Jean', lastName: 'Dupont' }]);
  api.getReservations.mockResolvedValue([]);
  api.getOccupiedDates.mockResolvedValue([]);
  api.calculatePrice.mockResolvedValue({ optionLines: [], resourceLines: [] });
  api.getReservation.mockResolvedValue(FICHE);
  api.getDevisById.mockResolvedValue(DEVIS);
  api.updateReservation.mockResolvedValue(FICHE);
  api.updateDevis.mockResolvedValue(DEVIS);
});

function openAt(entry, path) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <ThemeProvider theme={theme}>
        <Routes><Route path={path} element={<ReservationPage />} /></Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

async function typeDeparture(value) {
  const departure = await findFolded('Date de départ');
  await waitFor(() => expect(departure).toHaveValue(STORED_DEPARTURE));
  await waitFor(() => expect(api.calculatePrice).toHaveBeenCalled());
  fireEvent.change(departure, { target: { value } });
  return departure;
}

const quotedDepartures = () => api.calculatePrice.mock.calls.map(([body]) => body.endDate);

test('the pure hint: 366 nights pass, 367 and a 9999 departure are too long', () => {
  expect(stayDatesMessage(ARRIVAL, LAST_SOUND_DEPARTURE)).toBe('');
  expect(stayDatesMessage(ARRIVAL, ONE_NIGHT_TOO_MANY)).toBe(TOO_LONG);
  expect(stayDatesMessage(ARRIVAL, '9999-12-31')).toBe(TOO_LONG);
  expect(stayDatesMessage(ARRIVAL, '')).toBe('');
});

test.each([
  ['a 367-night stay', ONE_NIGHT_TOO_MANY],
  ['a 9999-12-31 departure', '9999-12-31'],
])('%s shows « Séjour trop long. », asks for no quote, and the save sends nothing', async (_name, endDate) => {
  openAt('/reservations/22331', '/reservations/:reservationId');
  const departure = await typeDeparture(endDate);
  expect(await screen.findByText(TOO_LONG)).toBeInTheDocument();
  expect(departure).toHaveAttribute('aria-invalid', 'true');
  expect(quotedDepartures()).not.toContain(endDate);
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(dialogs.alert).toHaveBeenCalledWith(expect.objectContaining({ message: TOO_LONG })));
  expect(api.updateReservation).not.toHaveBeenCalled();
  expect(quotedDepartures()).not.toContain(endDate);
});

test('a 366-night stay is quoted and shows no hint', async () => {
  openAt('/reservations/22331', '/reservations/:reservationId');
  await typeDeparture(LAST_SOUND_DEPARTURE);
  await waitFor(() => expect(quotedDepartures()).toContain(LAST_SOUND_DEPARTURE));
  expect(screen.queryByText(TOO_LONG)).not.toBeInTheDocument();
});

test('the devis shows the hint, asks for no quote and refuses the save before any request', async () => {
  openAt('/reservations/new?mode=devis&devisId=77', '/reservations/new');
  await typeDeparture(ONE_NIGHT_TOO_MANY);
  expect(await screen.findByText(TOO_LONG)).toBeInTheDocument();
  expect(quotedDepartures()).not.toContain(ONE_NIGHT_TOO_MANY);
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le devis' }));
  await waitFor(() => expect(dialogs.alert).toHaveBeenCalledWith(expect.objectContaining({ message: TOO_LONG })));
  expect(api.updateDevis).not.toHaveBeenCalled();
});

// specs/tech/reservations-backend-mvc.md rule 12, reading of 2026-11-03 (audit R20-C2) — a date that is not a real `YYYY-MM-DD` day (a 5- or 6-digit year typed on the keyboard, 30 February) gets the server's own
// « Date de séjour invalide. » under the dates and is never quoted. A year still being typed (0002, padded to four digits) is a real day: it gets the window's message (rule 14). A stored date is a real day, so the
// stored-row exemption holds.
describe('a date that is not a real day (rule 12)', () => {
  const T = localIsoToday();
  const START = addIsoDays(T, 30);
  const END = addIsoDays(T, 33);
  const fiveDigits = `3${END}`;
  const sixDigits = `20${END}`;
  const feb30 = `${Number(T.slice(0, 4)) + 1}-02-30`;

  test('the message is the server\'s', () => {
    expect(STAY_DATE_INVALID_MESSAGE).toBe('Date de séjour invalide.');
  });

  test.each([
    ['a 5-digit departure year', START, fiveDigits],
    ['a 6-digit departure year', START, sixDigits],
    ['a 5-digit arrival year', `3${START}`, END],
    ['30 February', `${feb30.slice(0, 8)}20`, feb30],
  ])('%s is refused as an invalid day and not quotable', (_name, start, end) => {
    expect(stayDatesMessage(start, end, { today: T })).toBe(STAY_DATE_INVALID_MESSAGE);
    expect(isQuotableStay(start, end, { today: T })).toBe(false);
  });

  test('a half-typed year padded to four digits is a real day: the order or length message speaks, as before', () => {
    expect(stayDatesMessage(`0002${START.slice(4)}`, END, { today: T })).toBe(STAY_TOO_LONG_MESSAGE);
    expect(stayDatesMessage(START, `0002${END.slice(4)}`, { today: T })).toBe(STAY_DATES_ORDER_MESSAGE);
  });

  test('a stored stay outside the window still passes', () => {
    const start = addIsoDays(horizonStart(T), -40);
    const end = addIsoDays(start, 3);
    expect(stayDatesMessage(start, end, { stored: { startDate: start, endDate: end }, today: T })).toBe('');
    expect(isQuotableStay(start, end, { stored: { startDate: start, endDate: end }, today: T })).toBe(true);
  });
});
