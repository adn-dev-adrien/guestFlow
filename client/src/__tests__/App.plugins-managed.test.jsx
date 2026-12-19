// specs/plugins/plugin-operator-provisioning.md rule 3 — the route /parametres/plugins is the app's own 404 for an
// administrator of an operator-managed space, and the Plugins page for the administrator of any other.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

const { mockAuth } = vi.hoisted(() => ({
  mockAuth: { user: { id: 1, roles: ['admin'], enabledPlugins: [], pluginsManageable: false }, loading: false, logout: () => {} },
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
    getToday: { today: '2026-10-19' },
    getPlatformColors: { customColors: {} },
    getProperties: [{ id: 1, name: 'Gite' }],
    getPluginsStatus: { mode: 'sources', toConfigure: 0, registry: { configured: false, label: null }, updates: 0, banner: null, updateIds: [], canRestart: false },
    getPluginPage: { plugins: [], message: null },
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

test('rule 3 (amended): an administrator of an operator-managed space reads « Page introuvable » on /parametres/plugins/ajouter', async () => {
  mockAuth.user = { id: 1, roles: ['admin'], enabledPlugins: [], pluginsManageable: false };
  window.history.pushState({}, '', '/parametres/plugins/ajouter');
  render(<App />);
  expect(await screen.findByText('Page introuvable')).toBeInTheDocument();
});

test('rule 3: the administrator of an unmanaged space (Solio, development) still opens the Plugins page', async () => {
  mockAuth.user = { id: 1, roles: ['admin'], enabledPlugins: [], pluginsManageable: true };
  window.history.pushState({}, '', '/parametres/plugins/ajouter');
  render(<App />);
  expect(await screen.findByText('Tous les plugins sont installés.')).toBeInTheDocument();
  expect(screen.queryByText('Page introuvable')).toBeNull();
});
