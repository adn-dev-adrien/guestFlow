// specs/plugins/plugins-phase-1-sdk.md rule 13 — a `reservation.barActions` contribution with `load(reservationId)` shows only while it answers truthy
// (hidden while pending or failing); its dialog is told why an unsaved fiche holds it and can ask the fiche to read itself again.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';

vi.setConfig({ testTimeout: 30000 });

const slot = vi.hoisted(() => ({ actions: [] }));
const dialogs = vi.hoisted(() => ({ alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn() }));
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
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: (name) => (name === 'reservation.barActions' ? slot.actions : []) }));

import { settingsApi as api } from '../../services/settingsApi';
import { STAY, seedFiche, openPage, arrivalField, moveArrival, dayIn } from './reservationPageHarness';

const Icon = () => <span />;
function Dialog({ heldReason, onChanged }) {
  return (
    <div role="dialog" aria-label="Sonde">
      <p>{heldReason || 'libre'}</p>
      <button type="button" onClick={onChanged}>changer</button>
    </div>
  );
}
const contribution = (key, load) => ({
  key, pluginId: 'demo', Icon, tooltip: `Action ${key}`, Dialog, ...(load ? { load } : {}),
});

beforeEach(() => {
  vi.clearAllMocks();
  seedFiche(api, { ...STAY, notes: '' });
});

test('the probe decides: truthy shows, falsy and failing hide, no probe always shows', async () => {
  const yes = vi.fn().mockResolvedValue(true);
  slot.actions = [
    contribution('always'), contribution('yes', yes), contribution('no', vi.fn().mockResolvedValue(false)),
    contribution('broken', vi.fn().mockRejectedValue(new Error('down'))),
  ];
  openPage();
  expect(await screen.findByRole('button', { name: 'Action yes' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Action always' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Action no' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Action broken' })).toBeNull();
  expect(yes).toHaveBeenCalledWith(String(STAY.id));
});

test('the dialog’s change reads the fiche again', async () => {
  slot.actions = [contribution('yes', vi.fn().mockResolvedValue(true))];
  openPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Action yes' }));
  expect(await screen.findByText('libre')).toBeInTheDocument();
  const reads = api.getReservation.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'changer' }));
  await waitFor(() => expect(api.getReservation.mock.calls.length).toBeGreaterThan(reads));
});

test('an unsaved fiche hands the dialog the reason to hold', async () => {
  slot.actions = [contribution('always')];
  openPage();
  moveArrival(await arrivalField(), dayIn(31));
  fireEvent.click(await screen.findByRole('button', { name: 'Action always' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Sonde' }));
  expect(dialog.getByText("Enregistrer d'abord les modifications.")).toBeInTheDocument();
});
