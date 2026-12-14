// specs/reservations/multi-property-stays.md rule 35 — an arrival picked on or after the departure carries the stay along with
// the same number of nights; the arrival field has no upper bound. Rule 24 still lengthens a stay shorter than the minimum.
import { vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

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

test('rule 35 — the arrival field has no upper bound', async () => {
  const arrival = await openDevisOn(dayIn(40), dayIn(42));
  expect(arrival).not.toHaveAttribute('max');
});

test('rule 35 — an arrival past the departure keeps the number of nights', async () => {
  const arrival = await openDevisOn(dayIn(40), dayIn(43));
  moveArrival(arrival, dayIn(70));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(73)));
});

test('rule 35 — an arrival on the departure day moves it too', async () => {
  const arrival = await openDevisOn(dayIn(40), dayIn(43));
  moveArrival(arrival, dayIn(43));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(46)));
});

test('rule 35 — an arrival still before the departure leaves it where it is', async () => {
  const arrival = await openDevisOn(dayIn(40), dayIn(45));
  moveArrival(arrival, dayIn(42));
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  expect(await departureField()).toHaveValue(dayIn(45));
});

test('rule 35 — a carried stay shorter than the minimum is lengthened by rule 24', async () => {
  api.getMinNights.mockResolvedValue({ minNights: 3, propertyId: 1, propertyName: 'Granja', seasonLabel: 'Haute' });
  const arrival = await openDevisOn(dayIn(40), dayIn(41));
  moveArrival(arrival, dayIn(70));
  await waitFor(async () => expect(await departureField()).toHaveValue(dayIn(73)));
});
