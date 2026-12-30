// specs/plugins/plugin-updates-signalled.md rule 6 — the number of plugin updates sits on the « Plugins » entry, in the side menu and
// on the settings home; it counts the plugins alone, not GuestFlow nor the connector.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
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
    getToday: { today: new Date().toISOString().slice(0, 10) },
    getUpdates: { count: 3, title: '3 mises à jour', pluginCount: 2, canUpdateAll: true, items: [] },
    getSettingsSummary: { lines: {} },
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

// A desktop, where the side menu is drawn.
const original = window.matchMedia;
beforeEach(() => {
  window.matchMedia = (query) => ({
    matches: /min-width/.test(query), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  });
});
afterEach(() => { window.matchMedia = original; window.history.pushState({}, '', '/'); });

// On its own page the entry is unfolded in the side menu alone; on the settings home, folded in the menu, it is a line of the page.
test.each([['side menu', '/parametres/plugins'], ['settings home', '/settings']])('rule 6: the « Plugins » entry of the %s carries the count', async (_, path) => {
  window.history.pushState({}, '', path);
  render(<App />);
  await waitFor(() => {
    const entries = screen.getAllByRole('link').filter((a) => a.getAttribute('href') === '/parametres/plugins');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toHaveTextContent(/2/);
  });
});
