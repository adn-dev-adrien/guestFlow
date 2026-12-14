// specs/reservations/multi-property-stays.md rule 34 — a new devis opens on today's arrival, and rule 24 gives it its departure
// (arrival + the minimum nights), so the composition and the price answer at once. A new reservation still opens empty;
// dates the entry point carries are kept.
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
import { arrivalField, dayIn, openPage, seedFiche } from './reservationPageHarness';

beforeEach(() => {
  vi.clearAllMocks();
  seedFiche(api);
  api.getMinNights.mockResolvedValue({ minNights: 2, propertyId: 1, propertyName: 'Granja', seasonLabel: 'Basse' });
});

const departureField = () => screen.findByLabelText('Date de départ');

test('rule 34 — « Nouveau devis » opens on today, its departure at the minimum stay', async () => {
  openPage('/reservations/new?mode=devis');
  await arrivalField(dayIn(0));
  await waitFor(() => expect(api.getMinNights).toHaveBeenCalledWith(dayIn(0), [1]));
  const departure = await departureField();
  await waitFor(() => expect(departure).toHaveValue(dayIn(2)));
});

test('rule 34 — a new reservation still opens without dates', async () => {
  openPage('/reservations/new');
  await arrivalField('');
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  expect(api.getMinNights).not.toHaveBeenCalled();
  expect(await departureField()).toHaveValue('');
});

test('rule 34 — the dates a new devis is opened with are kept', async () => {
  openPage(`/reservations/new?mode=devis&propertyId=1&startDate=${dayIn(40)}&endDate=${dayIn(45)}`);
  await arrivalField(dayIn(40));
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  expect(api.getMinNights).not.toHaveBeenCalled();
  expect(await departureField()).toHaveValue(dayIn(45));
});
