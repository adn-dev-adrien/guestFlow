// specs/reservations/composed-stay-solo-parity.md rule 12 (loop Dec r1 privatization-3) — a composed fiche takes its default arrival and departure times from the server's quote
// (the latest check-in, the earliest check-out of its properties), not from the lead property: the label says so and a date change writes them.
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
  useAppDialogs: () => ({ alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn() }),
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));

import { settingsApi as api } from '../../services/settingsApi';
import { FICHE, QUOTE, mockFiche, openFiche } from './refundedLineFixtures';
import { openFolds } from './ficheFolds';

const PLUGIN = 'domain-privatization';
const FICHE_COMPOSED = {
  ...FICHE,
  checkInTime: '16:00',
  checkOutTime: '10:00',
  pluginBlocks: {
    [PLUGIN]: {
      stayComposition: {
        plugin: PLUGIN, mode: 'privatization', properties: [{ propertyId: 1, occupied: true, adults: 1 }, { propertyId: 2, occupied: true, adults: 1 }], extraBeds: [],
      },
    },
  },
};
const composedQuote = {
  ...QUOTE,
  optionLines: [],
  defaultCheckIn: '16:00',
  defaultCheckOut: '10:00',
  composition: { plugin: PLUGIN, lines: [], touristTax: { perProperty: [] }, info: [] },
};

test('rule 12 — a date change on a composed fiche writes the stay\'s default times (16:00), not the lead property\'s (15:00), and the label says 16:00', async () => {
  mockFiche(api);
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Granja', singleBeds: 2, doubleBeds: 2, defaultCheckIn: '15:00', defaultCheckOut: '11:00' }]);
  api.getReservation.mockResolvedValue({ ...FICHE_COMPOSED, checkInTime: '14:00', checkOutTime: '12:00' });
  api.calculatePrice.mockResolvedValue(composedQuote);
  api.updateReservation.mockResolvedValue({});
  openFiche();
  await openFolds();
  expect(await screen.findByLabelText('Heure d\'arrivée (défaut 16:00)')).toBeInTheDocument();
  const arrival = await screen.findByLabelText('Date d\'arrivée');
  await waitFor(() => expect(arrival).toHaveValue(FICHE.startDate));
  const times = () => [screen.getByRole('combobox', { name: /Heure d'arrivée/ }), screen.getByRole('combobox', { name: /Heure de départ/ })].map((field) => field.textContent);
  await waitFor(() => expect(times()).toEqual(['14:00', '12:00']));
  fireEvent.change(arrival, { target: { value: '2099-11-14' } });
  await waitFor(() => expect(times()).toEqual(['16:00', '10:00']));
});

test('rule 12 — a one-property fiche still takes its own property\'s defaults', async () => {
  mockFiche(api);
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Granja', singleBeds: 2, doubleBeds: 2, defaultCheckIn: '15:00', defaultCheckOut: '11:00' }]);
  api.getReservation.mockResolvedValue({ ...FICHE, checkInTime: '14:00', checkOutTime: '12:00' });
  api.calculatePrice.mockResolvedValue({ ...QUOTE, optionLines: [], defaultCheckIn: '16:00', defaultCheckOut: '10:00' });
  openFiche();
  await openFolds();
  expect(await screen.findByLabelText('Heure d\'arrivée (défaut 15:00)')).toBeInTheDocument();
});
