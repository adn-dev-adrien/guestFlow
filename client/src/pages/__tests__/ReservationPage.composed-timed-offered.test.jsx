// specs/reservations/multi-property-stays.md rule 17 (amended 2026-12-09) — « Offrir » on the stay-wide late departure of a composed fiche (an engine-derived line, not one of the
// fiche's options) rides the page-wide `offeredOptionIds` of the next quote and of the save, as on a one-property fiche.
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
const LATE_ID = 77;
const lateLine = (offered) => ({
  optionId: LATE_ID, key: `option:${LATE_ID}`, title: 'Départ tardif', stayWide: true, autoOptionType: 'late_check_out', quantity: 1, unitPrice: 40, billedUnits: 1,
  priceType: 'per_stay', autoExtraHours: 4, totalPrice: offered ? 0 : 40, originalTotalPrice: 40, offered,
});
const quoteFor = (offered) => ({ ...QUOTE, optionLines: [lateLine(offered)] });
const FICHE_COMPOSED = {
  ...FICHE,
  pluginBlocks: {
    [PLUGIN]: {
      stayComposition: {
        plugin: PLUGIN, mode: 'privatization', properties: [{ propertyId: 1, occupied: true, adults: 3 }, { propertyId: 2, occupied: true, adults: 3 }], extraBeds: [],
      },
    },
  },
};

test('rule 17 — offering the stay-wide late departure re-quotes with its id in offeredOptionIds, and the save carries it', async () => {
  mockFiche(api);
  api.getReservation.mockResolvedValue(FICHE_COMPOSED);
  api.calculatePrice.mockImplementation(async (body) => quoteFor((body.offeredOptionIds || []).includes(LATE_ID)));
  api.updateReservation.mockResolvedValue({});
  openFiche();
  fireEvent.click(await screen.findByRole('button', { name: 'Offrir' }));
  await waitFor(() => expect(api.calculatePrice.mock.calls.at(-1)[0].offeredOptionIds).toEqual([LATE_ID]));
  expect(await screen.findByRole('button', { name: '✓ Offert' })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(api.updateReservation).toHaveBeenCalledTimes(1));
  expect(api.updateReservation.mock.calls[0][1].offeredOptionIds).toEqual([LATE_ID]);
});
