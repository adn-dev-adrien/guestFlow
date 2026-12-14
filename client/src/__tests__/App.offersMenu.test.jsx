// specs/plugins/offers-menu.md rules 1, 2, 4, 6, 7 — the « Offres » group of the side menu: born with its first visible entry,
// no top-level « Bons cadeaux » row any more, a parent that only unfolds.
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


test('rule 2: no commercial plugin active → no « Offres » row', async () => {
  render(<App />);
  await screen.findAllByRole('link', { name: /Clients/ });
  expect(screen.queryByText('Offres')).toBeNull();
});

test('rule 2: only promo codes active → the group holds one entry, not flattened', async () => {
  mockAuth.user = { id: 1, roles: ['admin'], enabledPlugins: ['promo-codes'] };
  window.history.pushState({}, '', '/codes-promo');
  render(<App />);
  expect(await screen.findByText('Offres')).toBeInTheDocument();
  const entry = await screen.findByRole('link', { name: 'Codes promo' });
  expect(entry).toHaveAttribute('href', '/codes-promo');
  expect(screen.queryByRole('link', { name: 'Bons cadeaux' })).toBeNull();
});

test('rules 1, 4: both plugins active → two entries, highlighted on a page below their path, no top-level row', async () => {
  mockAuth.user = { id: 1, roles: ['admin'], enabledPlugins: ['gift-vouchers', 'promo-codes'] };
  window.history.pushState({}, '', '/bons-cadeaux/campagnes/3');
  render(<App />);
  const gift = await screen.findByRole('link', { name: 'Bons cadeaux' });
  expect(gift).toHaveClass('Mui-selected');
  expect(screen.getByRole('link', { name: 'Codes promo' })).not.toHaveClass('Mui-selected');
  expect(screen.getAllByRole('link', { name: 'Bons cadeaux' })).toHaveLength(1);
  const labels = screen.getAllByRole('link').map((a) => a.textContent);
  expect(labels.indexOf('Devis')).toBeGreaterThan(-1);
  const rows = Array.from(document.querySelectorAll('.MuiListItemText-root')).map((n) => n.textContent);
  expect(rows.indexOf('Offres')).toBe(rows.indexOf('Devis') + 1);
});

test('rule 7: on an Offres page the other groups fold; opening another group folds Offres', async () => {
  mockAuth.user = { id: 1, roles: ['admin'], enabledPlugins: ['gift-vouchers'] };
  window.history.pushState({}, '', '/bons-cadeaux');
  render(<App />);
  await screen.findByRole('link', { name: 'Bons cadeaux' });
  expect(screen.getByRole('button', { name: 'Replier Offres' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'Déplier Suivi financier' })).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(screen.getByText('Suivi financier'));
  await waitFor(() => expect(screen.queryByRole('link', { name: 'Bons cadeaux' })).toBeNull());
});

test('rule 7: a click on another row folds Offres, even when no route rule fires for its page', async () => {
  mockAuth.user = { id: 1, roles: ['admin'], enabledPlugins: ['gift-vouchers'] };
  render(<App />);
  await userEvent.click(await screen.findByText('Offres'));
  expect(await screen.findByRole('link', { name: 'Bons cadeaux' })).toBeInTheDocument();
  await userEvent.click(screen.getByText('Devis'));
  await waitFor(() => expect(screen.queryByRole('link', { name: 'Bons cadeaux' })).toBeNull());
  expect(window.location.pathname).toBe('/devis');
});

test('rule 6: the parent has no page: clicking it unfolds the entries without navigating', async () => {
  mockAuth.user = { id: 1, roles: ['admin'], enabledPlugins: ['gift-vouchers', 'promo-codes'] };
  render(<App />);
  const parent = await screen.findByText('Offres');
  expect(screen.queryByRole('link', { name: 'Bons cadeaux' })).toBeNull();
  expect(parent.closest('a')).toBeNull();
  await userEvent.click(parent);
  expect(await screen.findByRole('link', { name: 'Bons cadeaux' })).toBeInTheDocument();
  expect(window.location.pathname).toBe('/');
});

test('rule 2: reception role sees no « Offres » group', async () => {
  mockAuth.user = { id: 1, roles: ['reception'], enabledPlugins: ['gift-vouchers', 'promo-codes'] };
  render(<App />);
  await waitFor(() => expect(screen.getAllByRole('link').length).toBeGreaterThan(0));
  expect(screen.queryByText('Offres')).toBeNull();
});
