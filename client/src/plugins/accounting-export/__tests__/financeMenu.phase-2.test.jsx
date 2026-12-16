import { vi } from 'vitest';
/**
 * specs/plugins/plugins-phase-2-hosts.md rule 19 — the accounting export fills the `finance.menu` slot
 * (Comptabilité, Plan comptable) and `settings.platforms.links`; the core keeps « Indemnités
 * d'annulation » (rule 21), and the accountant's finance entries go with the plugin (rule 3).
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

let livePlugins = [];
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: (id) => livePlugins.includes(id) }));

import { FINANCE_MENU, financeMenu, canSeeFinanceEntry, isFinancePath, CHANNELS_AND_STAYS_PATH } from '../../../constants/financeMenu';
import { ROUTE_ROLES } from '../../../constants/roles';
import Slot from '../../sdk/Slot';
import accountingExport from '..';

const ID = 'accounting-export';
const visible = (user) => FINANCE_MENU.filter((e) => canSeeFinanceEntry(user, e)).map((e) => e.label);

test('specs/plugins/plugins-phase-2-hosts.md rule 19 — finance.menu ranks the contributed entries after the core ones', () => {
  expect(financeMenu([accountingExport]).map((e) => e.path)).toEqual([
    '/finance', '/finance/canaux', '/finance/tourist-tax', '/finance/indemnites', '/comptabilite',
  ]);
  expect(financeMenu([]).map((e) => e.key)).toEqual(['overview', 'channels-and-stays', 'tourist-tax', 'compensations']);
  const late = { id: 'probe', contributes: { 'finance.menu': [{ key: 'p', path: '/finance/probe', label: 'Probe', order: 25 }] } };
  expect(financeMenu([late]).map((e) => e.key)).toEqual(['overview', 'channels-and-stays', 'tourist-tax', 'p', 'compensations']);
  expect(isFinancePath('/comptabilite/plateformes')).toBe(true);
  expect(isFinancePath('/finance/indemnites')).toBe(true);
  expect(isFinancePath('/planning')).toBe(false);
});

test('specs/plugins/plugins-phase-2-hosts.md rule 19, amended by specs/accounting/finance-channels-and-stays.md rule 19 — the admin sees Comptabilité (Plan comptable is its tab) only while the plugin is active', () => {
  expect(visible({ roles: ['admin'], enabledPlugins: [ID] })).toEqual([
    'Vue générale', 'Canaux et séjours', 'Taxe de séjour', "Indemnités d'annulation", 'Comptabilité',
  ]);
  expect(visible({ roles: ['admin'], enabledPlugins: [] })).toEqual([
    'Vue générale', 'Canaux et séjours', 'Taxe de séjour', "Indemnités d'annulation",
  ]);
});

test('specs/plugins/plugins-phase-2-hosts.md rule 3 — the accountant sees the compensations and the export while it is live, nothing without it', () => {
  expect(visible({ roles: ['accountant'], enabledPlugins: [ID] })).toEqual([
    "Indemnités d'annulation", 'Comptabilité',
  ]);
  expect(visible({ roles: ['accountant'], enabledPlugins: [] })).toEqual([]);
});

test('specs/plugins/plugins-phase-2-hosts.md rule 19 — the « Plan comptable » links of the settings pages come from the plugin', async () => {
  livePlugins = [ID];
  const { unmount } = render(<MemoryRouter><Slot name="settings.platforms.links" page="vat" /></MemoryRouter>);
  const link = await screen.findByRole('link', { name: 'Plan comptable' }, { timeout: 5000 });
  expect(link).toHaveAttribute('href', '/comptabilite?tab=plan');
  expect(screen.getByText(/indemnités d'annulation se règlent/)).toBeInTheDocument();
  unmount();

  livePlugins = [];
  const { container } = render(<MemoryRouter><Slot name="settings.platforms.links" page="platforms" /></MemoryRouter>);
  expect(container).toBeEmptyDOMElement();
});

test('specs/accounting/finance-channels-and-stays.md rule 11 — one entry follows « Vue générale », its route is the dashboard\'s roles', () => {
  const entries = financeMenu([]);
  expect(entries.map((e) => e.label).slice(0, 3)).toEqual(['Vue générale', 'Canaux et séjours', 'Taxe de séjour']);
  const entry = entries.find((e) => e.key === 'channels-and-stays');
  expect(entry.order).toBe(15);
  expect(entry.path).toBe(CHANNELS_AND_STAYS_PATH);
  expect(CHANNELS_AND_STAYS_PATH).toBe('/finance/canaux');
  expect(ROUTE_ROLES[CHANNELS_AND_STAYS_PATH]).toEqual(ROUTE_ROLES['/finance']);
  expect(ROUTE_ROLES['/finance/profil']).toBeUndefined();
  expect(ROUTE_ROLES['/finance/plateformes']).toBeUndefined();
});
