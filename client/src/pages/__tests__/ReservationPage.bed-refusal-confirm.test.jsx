// specs/reservations/composed-stay-solo-parity.md rules 6, 7 — beds above the inventory of a one-property fiche are a confirmation (« Lits au-delà de la capacité »,
// « Forcer l'enregistrement » / « Annuler ») whose « Forcer » sends `forceCapacity`; a composed fiche is never judged against the lead property's beds.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';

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

import { settingsApi as api } from '../../services/settingsApi';
import { FICHE, QUOTE, mockFiche, openFiche } from './refundedLineFixtures';

const PLUGIN = 'domain-privatization';
const COMPOSED = {
  ...FICHE,
  singleBeds: 9,
  doubleBeds: 7,
  pluginBlocks: { [PLUGIN]: { stayComposition: { plugin: PLUGIN, mode: 'privatization', properties: [{ propertyId: 1, occupied: true, adults: 2 }], extraBeds: [] } } },
};
const save = async () => {
  fireEvent.change(await screen.findByLabelText(/^Notes/i), { target: { value: 'x' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
};

beforeEach(() => {
  vi.clearAllMocks();
  mockFiche(api);
  api.updateReservation.mockResolvedValue({});
});

test('rule 7 — beds above the property\'s inventory: a confirmation, not an alert', async () => {
  api.getReservation.mockResolvedValue({ ...FICHE, singleBeds: 5 });
  dialogs.confirm.mockResolvedValue(false);
  openFiche();
  await save();
  await waitFor(() => expect(dialogs.confirm).toHaveBeenCalled());
  expect(dialogs.confirm.mock.calls.at(-1)[0]).toMatchObject({
    title: 'Lits au-delà de la capacité', confirmLabel: 'Forcer l\'enregistrement', cancelLabel: 'Annuler', confirmColor: 'warning',
  });
  expect(dialogs.alert).not.toHaveBeenCalled();
});

test('rule 7 — « Annuler »: nothing is saved and the typed note stays', async () => {
  api.getReservation.mockResolvedValue({ ...FICHE, singleBeds: 5 });
  dialogs.confirm.mockResolvedValue(false);
  openFiche();
  await save();
  await waitFor(() => expect(dialogs.confirm).toHaveBeenCalled());
  expect(api.updateReservation).not.toHaveBeenCalled();
  expect(screen.getByLabelText(/^Notes/i)).toHaveValue('x');
});

test('rule 7 — « Forcer l\'enregistrement »: the save goes with forceCapacity', async () => {
  api.getReservation.mockResolvedValue({ ...FICHE, singleBeds: 5 });
  dialogs.confirm.mockResolvedValue(true);
  openFiche();
  await save();
  await waitFor(() => expect(api.updateReservation).toHaveBeenCalledTimes(1));
  expect(api.updateReservation.mock.calls[0][1].forceCapacity).toBe(true);
  expect(api.updateReservation.mock.calls[0][1].singleBeds).toBe(5);
});

test('rule 6 — a composed fiche whose stored beds exceed the lead property\'s saves without any bed refusal', async () => {
  api.getReservation.mockResolvedValue(COMPOSED);
  api.calculatePrice.mockResolvedValue({ ...QUOTE, composition: { plugin: PLUGIN, lines: [], touristTax: { perProperty: [] }, info: [] } });
  openFiche();
  await save();
  await waitFor(() => expect(api.updateReservation).toHaveBeenCalledTimes(1));
  expect(dialogs.confirm).not.toHaveBeenCalled();
  expect(dialogs.alert).not.toHaveBeenCalled();
  expect(api.updateReservation.mock.calls[0][1].forceCapacity).toBeFalsy();
});
