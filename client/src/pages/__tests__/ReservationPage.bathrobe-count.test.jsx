// specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis — what the page does with the bathrobe's stay count (setOptionStayCount, setOptionFollowsParty):
// the line's quantity is the stay part + the bath sessions' units, a count equal to the server's default follows the party again, a typed one is tagged
// with the party it was typed for, and 0 takes the stay part off while the line stays for the sessions' units.
import React from 'react';
import { expect, test, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

vi.setConfig({ testTimeout: 30000 });

const dialogs = { alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn() };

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
vi.mock('react-router', async (original) => ({ ...(await original()), useNavigate: () => vi.fn() }));

import { settingsApi as api } from '../../services/settingsApi';
import ReservationPage from '../ReservationPage';

const ROBE = {
  id: 50, title: 'Peignoir', price: 5, priceType: 'per_stay', autoEnabled: 0, displayToClient: 1, countsAsBathrobe: 1,
};
const FICHE = {
  id: 22304, kind: 'reservation', clientId: 1, propertyId: 1, startDate: '2099-11-13', endDate: '2099-11-15',
  platform: 'direct', adults: 4, reservationNumber: '202622304', singleBeds: 0, doubleBeds: 0, babyBeds: 0,
  updatedAt: '2099-01-01 10:00:00', resources: [], ledger: { rows: [], closing: null, remaining: 0 },
};
const lastQuoted = () => api.calculatePrice.mock.calls.at(-1)[0].selectedOptions[0];

let sessions = 0;

// The engine's echo: the default (adults + teens) is 4; a line that follows the party holds it, a typed one holds what was sent, the sessions' units are added.
function fakeQuote(body) {
  return {
    resourceLines: [],
    typedCountAlerts: [],
    optionLines: (body.selectedOptions || []).map((line) => {
      const follows = Number(line.countFollowsParty) === 1;
      const stay = follows ? 4 : Math.max(0, Number(line.quantity) - sessions);
      return {
        optionId: line.optionId, quantity: stay + sessions, totalPrice: 5 * (stay + sessions), countFollowsParty: follows ? 1 : 0, stayCount: stay, sessionsCount: sessions, countDefault: 4, countMax: 6,
      };
    }),
  };
}

async function openFiche(line) {
  sessions = Number(line.sessionsCount || 0);
  api.getReservation.mockResolvedValue({ ...FICHE, options: [{ quantity: 4, totalPrice: 20, countFollowsParty: 1, stayCount: 4, sessionsCount: 0, countDefault: 4, countMax: 6, ...line, optionId: 50 }] });
  api.getProperty.mockResolvedValue({ id: 1, name: 'Granja', maxGuests: 6, options: [ROBE] });
  render(
    <MemoryRouter initialEntries={['/reservations/22304']}>
      <ThemeProvider theme={theme}>
        <Routes><Route path="/reservations/:reservationId" element={<ReservationPage />} /></Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
  const field = await screen.findByLabelText('Peignoirs');
  await waitFor(() => expect(api.calculatePrice).toHaveBeenCalled());
  return field;
}

async function type(field, value) {
  const before = api.calculatePrice.mock.calls.length;
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
  await waitFor(() => expect(api.calculatePrice.mock.calls.length).toBeGreaterThan(before), { timeout: 3000 });
}

beforeEach(() => {
  vi.clearAllMocks();
  sessions = 0;
  api.calculatePrice.mockImplementation(async (body) => fakeQuote(body));
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Granja', singleBeds: 2, doubleBeds: 2 }]);
  api.getClients.mockResolvedValue([{ id: 1, firstName: 'Jean', lastName: 'Dupont' }]);
  api.getReservations.mockResolvedValue([]);
  api.updateReservation.mockResolvedValue({});
});

test('a count different from the default is typed: it is tagged with the party and does not follow it', async () => {
  const field = await openFiche({});
  await type(field, '2');
  await waitFor(() => expect(lastQuoted().quantity).toBe(2));
  expect(lastQuoted().countFollowsParty).toBe(0);
  expect(lastQuoted().typedAtParty).toBe(4);
});

test('a count equal to the server default follows the party again, untagged', async () => {
  const field = await openFiche({ countFollowsParty: 0, stayCount: 2, quantity: 2 });
  await type(field, '4');
  await waitFor(() => expect(lastQuoted().countFollowsParty).toBe(1));
  expect(lastQuoted().quantity).toBe(4);
  expect(lastQuoted().typedAtParty).toBeUndefined();
});

test('the line\'s quantity keeps the bath sessions\' units next to the stay part', async () => {
  const field = await openFiche({ quantity: 7, stayCount: 4, sessionsCount: 3 });
  await type(field, '2');
  await waitFor(() => expect(lastQuoted().quantity).toBe(5));
  expect(lastQuoted().countFollowsParty).toBe(0);
});

test('« Revenir à N » puts the line back on the party (setOptionFollowsParty)', async () => {
  await openFiche({ countFollowsParty: 0, stayCount: 2, quantity: 2 });
  fireEvent.click(await screen.findByRole('button', { name: 'Revenir à 4' }));
  await waitFor(() => expect(lastQuoted().countFollowsParty).toBe(1));
});

test('0 on a line whose sessions hold units keeps the line with the sessions\' part only', async () => {
  const field = await openFiche({ quantity: 7, stayCount: 4, sessionsCount: 3 });
  await type(field, '0');
  await waitFor(() => expect(lastQuoted().quantity).toBe(3));
  expect(lastQuoted().countFollowsParty).toBe(0);
});
