// specs/reservations/composed-stay-solo-parity.md rule 5quater — « Offrir » on the extra-guest surcharge row of one property of a composed fiche rides that property's row of the
// composition draft (`extraGuestSurchargeOffered`), is sent with the next quote and the save, and moves no other property.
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
const surchargeLine = (propertyId, offered) => ({
  kind: 'extraGuests', key: `extra-guests-${propertyId}`, propertyId, label: `Surcoût voyageurs — Logement ${propertyId}`, detail: '1 pers. au-delà de 2 incluses × 25,00 €/nuit × 2 nuits', amount: 50, offered,
});
const quoteFor = (offered) => ({
  ...QUOTE,
  optionLines: [],
  composition: {
    plugin: PLUGIN, lines: [surchargeLine(1, Boolean(offered && offered[1])), surchargeLine(2, Boolean(offered && offered[2]))], touristTax: { perProperty: [] }, info: [],
  },
});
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
const sentOffered = (call) => call.stayComposition.properties.map((row) => Boolean(row.extraGuestSurchargeOffered));

test('rule 5quater — offering one property\'s surcharge re-quotes with that property only, and the save carries it', async () => {
  mockFiche(api);
  api.getReservation.mockResolvedValue(FICHE_COMPOSED);
  api.calculatePrice.mockImplementation(async (body) => {
    const properties = (body.stayComposition && body.stayComposition.properties) || [];
    return quoteFor({ 1: Boolean(properties[0] && properties[0].extraGuestSurchargeOffered), 2: Boolean(properties[1] && properties[1].extraGuestSurchargeOffered) });
  });
  api.updateReservation.mockResolvedValue({});
  openFiche();
  const toggles = await screen.findAllByRole('button', { name: 'Offrir' });
  expect(toggles).toHaveLength(2);
  fireEvent.click(toggles[0]);
  await waitFor(() => expect(sentOffered(api.calculatePrice.mock.calls.at(-1)[0])).toEqual([true, false]));
  expect(await screen.findByRole('button', { name: '✓ Offert' })).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Offrir' })).toHaveLength(1);
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(api.updateReservation).toHaveBeenCalledTimes(1));
  expect(sentOffered(api.updateReservation.mock.calls[0][1])).toEqual([true, false]);
});
