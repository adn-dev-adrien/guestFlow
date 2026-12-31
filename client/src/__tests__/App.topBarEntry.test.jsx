// specs/planning/shell-and-home-day-first.md rule 27 — a plugin page in the top bar.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const { mockAuth } = vi.hoisted(() => ({
  mockAuth: { user: { id: 1, roles: ['admin'], enabledPlugins: [] }, loading: false, logout: () => {} },
}));
vi.mock('../hooks/useAuth', () => ({ __esModule: true, AuthProvider: ({ children }) => children, useAuth: () => mockAuth }));
const apiDomains = await vi.hoisted(async () => (await import('./apiDomainMocks')).apiDomainMocks(() => {
  const answers = {
    getSystemVersion: { current: '3.10.0', latest: '3.10.0', updateAvailable: false, updateInProgress: false },
    getAttention: { pinned: [], items: [], total: 0 },
    getToday: { today: new Date().toISOString().slice(0, 10) },
    getPlatformColors: { customColors: {} },
    getProperties: [{ id: 1, name: 'Gite' }],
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

vi.mock('../constants/navMenu', async (importOriginal) => ({
  ...(await importOriginal()), TOP_BAR_ENTRIES: [{ path: '/devis', label: 'Raccourci', Icon: () => null, topBar: true }],
}));

import App from '../App';

const original = window.matchMedia;
beforeEach(() => {
  window.matchMedia = vi.fn((query) => ({
    matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; },
  }));
});
afterEach(() => {
  window.matchMedia = original;
  window.history.pushState({}, '', '/');
  mockAuth.user = { id: 1, roles: ['admin'], enabledPlugins: [] };
});

test('the icon opens its page, unless the unsaved-changes guard holds it', async () => {
  render(<App />);
  const icon = await screen.findByRole('link', { name: 'Raccourci' });
  expect(icon.closest('header')).not.toBeNull();
  window.__guestflowBeforeNavigate = () => true;
  await userEvent.click(icon);
  expect(window.location.pathname).toBe('/');
  delete window.__guestflowBeforeNavigate;
  await userEvent.click(icon);
  await waitFor(() => expect(window.location.pathname).toBe('/devis'));
});

test('a role that cannot open the page has no icon', async () => {
  mockAuth.user = { id: 1, roles: ['reception'], enabledPlugins: [] };
  render(<App />);
  await waitFor(() => expect(screen.getAllByRole('link').length).toBeGreaterThan(0));
  expect(screen.queryByRole('link', { name: 'Raccourci' })).toBeNull();
});
