// specs/options/baby-bed-count-independent.md rule 5 — « hidden means zero »: the cots counter goes with the last baby and child, and takes the count back to 0;
// while a baby or a child remains, the party never moves the count (rule 2).
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';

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
import { STAY, arrivalField, openPage, seedFiche } from './reservationPageHarness';
import { openFolds } from './ficheFolds';

const left = (available) => ({ totalQuantity: 3, reserved: 3 - available, available });
const cots = () => screen.getByLabelText('Lits bébé');

beforeEach(() => {
  vi.clearAllMocks();
  seedFiche(api, { ...STAY, babies: 1, children: 0, babyBeds: 2 });
  api.getBabyBedAvailability.mockImplementation(async () => left(3));
});

test('rules 1-2 — one baby, two cots: the count above the babies is kept, bounded by the free cots only', async () => {
  openPage();
  await arrivalField();
  await openFolds();
  await waitFor(() => expect(cots()).toHaveValue('2'));
  fireEvent.change(screen.getByLabelText('Bébés'), { target: { value: '2' } });
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  expect(cots()).toHaveValue('2');
});

test('rule 5 — the last baby and child leave: the counter is hidden and the count goes back to 0', async () => {
  openPage();
  await arrivalField();
  await openFolds();
  await waitFor(() => expect(cots()).toHaveValue('2'));
  fireEvent.change(screen.getByLabelText('Bébés'), { target: { value: '0' } });
  await waitFor(() => expect(screen.queryByLabelText('Lits bébé')).not.toBeInTheDocument());
  fireEvent.change(screen.getByLabelText('Bébés'), { target: { value: '1' } });
  await waitFor(() => expect(cots()).toHaveValue('0'));
});
