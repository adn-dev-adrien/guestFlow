// specs/plugins/plugins-list-detail.md rule 13 — the list, « Ajouter un plugin » and the plugin pages are three routes of one page:
// what was typed on the list survives opening a plugin, « Ajouter un plugin » and coming back.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const { mockAuth } = vi.hoisted(() => ({
  mockAuth: { user: { id: 1, roles: ['admin'], enabledPlugins: [], pluginsManageable: true }, loading: false, logout: () => {} },
}));
vi.mock('../hooks/useAuth', () => ({
  __esModule: true,
  AuthProvider: ({ children }) => children,
  useAuth: () => mockAuth,
}));
const apiDomains = await vi.hoisted(async () => (await import('./apiDomainMocks')).apiDomainMocks(() => {
  const answers = {
    getSystemVersion: { current: '3.10.0', latest: '3.10.0', updateAvailable: false, updateInProgress: false },
    getAttention: { pinned: [], items: [], total: 0 },
    getToday: { today: '2026-10-19' }, // date-literal-ok: a mocked answer, nothing compares it with today
    getPlatformColors: { customColors: {} },
    getProperties: [{ id: 1, name: 'Gite' }],
    getPluginsStatus: { mode: 'sources', toConfigure: 0, registry: { configured: false, label: null }, updates: 0, banner: null, updateIds: [], canRestart: false },
    getPluginPage: { plugins: [], message: null },
    getPlugins: ['linen', 'sas'].map((id) => ({
      id, name: id === 'linen' ? 'Linge et blanchisserie' : 'Arrivée et départ guidés', description: '', icon: 'x', surfaces: [], requires: [],
      state: 'active', group: 'stay', groupLabel: 'Séjour', groupOrder: 2, badge: null, version: '1.0.0',
    })),
  };
  const api = new Proxy({}, {
    get: (target, name) => {
      if (!target[name]) target[name] = vi.fn(() => Promise.resolve(name in answers ? answers[name] : []));
      return target[name];
    },
  });
  return { __esModule: true, default: api };
}));
vi.mock('../services/settingsApi', () => apiDomains.settings());
vi.mock('../services/clientsApi', () => apiDomains.clients());
vi.mock('../services/catalogueApi', () => apiDomains.catalogue());
vi.mock('../services/pricingApi', () => apiDomains.pricing());
vi.mock('../services/reservationsApi', () => apiDomains.reservations());
vi.mock('../services/paymentsApi', () => apiDomains.payments());
vi.mock('../services/financeApi', () => apiDomains.finance());
vi.mock('../services/emailsApi', () => apiDomains.emails());
vi.mock('../services/devisApi', () => apiDomains.devis());
vi.mock('../services/calendarApi', () => apiDomains.calendar());
vi.mock('../services/dashboardApi', () => apiDomains.dashboard());
vi.mock('../services/pluginsApi', () => apiDomains.plugins());
vi.mock('../components/CumulativeMonthCalendar', () => ({ __esModule: true, default: () => null }));

import App from '../App';

afterEach(() => window.history.pushState({}, '', '/'));

test('a search typed on the list survives opening a plugin, « Ajouter un plugin » and the way back', async () => {
  window.history.pushState({}, '', '/parametres/plugins');
  render(<App />);
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Chercher un plugin'), 'linge');
  await user.click(screen.getByRole('link', { name: /Linge et blanchisserie/ }));
  expect(window.location.pathname).toBe('/parametres/plugins/linen');
  expect(screen.getAllByLabelText('Chercher un plugin', { selector: 'input', hidden: true }).at(-1)).toHaveValue('linge');
  // jsdom's 1024 px window is under the 1200 px of the side-by-side layout (b9ca61570): the list is hidden behind an open plugin, as on a tablet.
  await user.click(screen.getByRole('button', { name: 'Ajouter un plugin', hidden: true }));
  expect(window.location.pathname).toBe('/parametres/plugins/ajouter');
  expect(screen.getAllByLabelText('Chercher un plugin', { selector: 'input', hidden: true }).at(-1)).toHaveValue('linge');
  window.history.back();
  await waitFor(() => expect(window.location.pathname).toBe('/parametres/plugins/linen'));
  expect(screen.getAllByLabelText('Chercher un plugin', { selector: 'input', hidden: true }).at(-1)).toHaveValue('linge');
});
