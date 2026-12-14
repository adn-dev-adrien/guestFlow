// specs/devis/devis-extras-parity-and-price-lock.md rule 23 — a devis is always a direct sale: its fiche offers no « Plateforme » channel,
// and the channel the server sends is the channel it saves back (D-L2-7: the server normalizes a legacy devis to direct at boot and refuses any other channel with DEVIS_DIRECT_ONLY; the client rewrites nothing).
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
import { STAY, dayIn, seedFiche, openPage } from './reservationPageHarness';

const DEVIS = {
  id: 77, kind: 'devis', clientId: 1, propertyId: 1, startDate: dayIn(42), endDate: dayIn(45), status: 'draft',
  validUntil: dayIn(15), expired: false, extendable: false, adults: 2, platform: 'booking',
  updatedAt: 'v1', options: [], resources: [], customOptions: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  seedFiche(api, STAY);
  api.getDevisById.mockResolvedValue(DEVIS);
  api.updateDevis.mockResolvedValue({ ...DEVIS, platform: 'direct', updatedAt: 'v2' });
});

test('rule 23 — a devis fiche has no « Plateforme » channel to choose', async () => {
  openPage('/reservations/new?mode=devis&devisId=77');
  await screen.findByLabelText(/^Notes/i);
  await waitFor(() => expect(api.getDevisById).toHaveBeenCalled());
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  expect(screen.queryByLabelText('Plateforme')).not.toBeInTheDocument();
  expect(screen.queryByText('Plateforme', { selector: 'h2, h3, h6' })).not.toBeInTheDocument();
});

test('rule 23 (D-L2-7) — the loaded channel is saved back as is: the client no longer rewrites it', async () => {
  openPage('/reservations/new?mode=devis&devisId=77');
  const notes = await screen.findByLabelText(/^Notes/i);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  fireEvent.change(notes, { target: { value: 'maj' } });
  const save = screen.getByRole('button', { name: 'Enregistrer le devis' });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() => expect(api.updateDevis).toHaveBeenCalledTimes(1));
  expect(api.updateDevis.mock.calls[0][1].platform).toBe('booking');
});
