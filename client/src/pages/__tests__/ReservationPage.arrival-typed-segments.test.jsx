// specs/reservations/multi-property-stays.md rule 35 — typing the arrival fires a change per segment: the carried stay keeps the nights the fiche had before the edit began.
import { vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';

vi.setConfig({ testTimeout: 30000 });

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
  useAppDialogs: () => ({ alert: vi.fn(async () => {}), confirm: vi.fn(async () => false), prompt: vi.fn() }),
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));

import { settingsApi as api } from '../../services/settingsApi';
import { arrivalField, dayIn, moveArrival, openPage, seedFiche } from './reservationPageHarness';

beforeEach(() => {
  vi.clearAllMocks();
  seedFiche(api);
  api.getMinNights.mockResolvedValue({ minNights: 2, propertyId: 1, propertyName: 'Granja', seasonLabel: 'Basse' });
});

const departureField = () => screen.findByLabelText('Date de départ');
const openDevisOn = async (start, end) => {
  openPage(`/reservations/new?mode=devis&propertyId=1&startDate=${start}&endDate=${end}`);
  return arrivalField(start);
};

test('rule 35 — two successive typed segments carry the original 2 nights', async () => {
  const arrival = await openDevisOn(dayIn(40), dayIn(42));
  moveArrival(arrival, dayIn(-100));
  moveArrival(arrival, dayIn(100));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(102)));
});

test('rule 35 — leaving the arrival field ends the edit', async () => {
  api.getMinNights.mockResolvedValue({ minNights: 1, propertyId: 1, propertyName: 'Granja', seasonLabel: 'Basse' });
  const arrival = await openDevisOn(dayIn(40), dayIn(42));
  moveArrival(arrival, dayIn(41));
  await waitFor(async () => expect(arrival).toHaveValue(dayIn(41)));
  fireEvent.blur(arrival);
  moveArrival(arrival, dayIn(100));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(101)));
});

test('rule 35 — a stay length changed through the departure field between two arrival edits is the one carried', async () => {
  const arrival = await openDevisOn(dayIn(40), dayIn(42));
  moveArrival(arrival, dayIn(100));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(102)));
  fireEvent.change(await departureField(), { target: { value: dayIn(105) } });
  moveArrival(arrival, dayIn(200));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(205)));
});

test('rule 35 — an intermediate later than the departure then an earlier final keeps the original departure', async () => {
  const arrival = await openDevisOn(dayIn(40), dayIn(43));
  moveArrival(arrival, dayIn(50));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(53)));
  moveArrival(arrival, dayIn(30));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(43)));
});
