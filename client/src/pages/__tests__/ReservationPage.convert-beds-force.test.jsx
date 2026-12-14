// specs/reservations/composed-stay-solo-parity.md rule 7 — a devis saved with forced beds converts with them: « Accepté » that the server refuses
// BEDS_OVER_CAPACITY offers « Forcer l'enregistrement » and retries the conversion with `forceCapacity`; declining keeps the devis.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';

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
import { STAY, dayIn, seedFiche, openPage } from './reservationPageHarness';

const DEVIS = {
  id: 77, kind: 'devis', clientId: 1, propertyId: 1, startDate: dayIn(42), endDate: dayIn(45), status: 'draft',
  validUntil: dayIn(15), expired: false, extendable: false, adults: 2, platform: 'direct',
  updatedAt: 'v1', options: [], resources: [], customOptions: [],
};
const REFUSAL = Object.assign(new Error('Le nombre de lits simples (5) dépasse la capacité du logement (2).'), { code: 'BEDS_OVER_CAPACITY' });

async function accept() {
  fireEvent.mouseDown(await screen.findByText('Brouillon'));
  fireEvent.click(within(await screen.findByRole('listbox')).getByText('Accepté'));
}

beforeEach(() => {
  vi.clearAllMocks();
  seedFiche(api, STAY);
  api.getDevisById.mockResolvedValue(DEVIS);
  api.updateDevis.mockResolvedValue({ ...DEVIS, updatedAt: 'v2' });
  api.convertDevisToReservation.mockReset().mockRejectedValueOnce(REFUSAL).mockResolvedValue({ reservationId: 9 });
  dialogs.confirm.mockReset().mockResolvedValue(true);
});

test('rule 7 — « Accepté » refused on the beds offers « Forcer » and converts again with forceCapacity', async () => {
  openPage('/reservations/new?mode=devis&devisId=77');
  await accept();
  await waitFor(() => expect(api.convertDevisToReservation).toHaveBeenCalledTimes(2));
  expect(api.convertDevisToReservation).toHaveBeenNthCalledWith(1, 77);
  expect(api.convertDevisToReservation).toHaveBeenNthCalledWith(2, 77, { forceCapacity: true });
  expect(dialogs.confirm).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Lits au-delà de la capacité', message: REFUSAL.message, confirmLabel: 'Forcer l\'enregistrement', cancelLabel: 'Annuler', confirmColor: 'warning',
  }));
});

test('rule 7 — declining « Forcer » converts nothing', async () => {
  dialogs.confirm.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  openPage('/reservations/new?mode=devis&devisId=77');
  await accept();
  await waitFor(() => expect(dialogs.confirm).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  expect(api.convertDevisToReservation).toHaveBeenCalledTimes(1);
  expect(dialogs.alert).not.toHaveBeenCalled();
});
