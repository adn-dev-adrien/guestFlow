// specs/accounting/finance-channels-and-stays.md rules 18-19 — « Plan comptable » is the fourth tab of Comptabilité (`?tab=plan`): its
// « Enregistrer » and « Annuler » sit in the page bar on that tab only, leaving it with unsaved changes asks first, and the
// former address and the settings links open the tab.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';
import { synthesisPayload } from './synthesisFixtures';
import accountingExport from '..';

vi.mock('../../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(() => Promise.resolve({ today: '2099-11-05' })) } }));
vi.mock('../../../services/financeApi', () => ({
  __esModule: true, financeApi: {
    getAccountingPlatforms: vi.fn(() => Promise.resolve({ rows: [], totalCommission: 0 })),
    getAccountingSales: vi.fn(() => Promise.resolve({ totals: { entriesCount: 0, allBalanced: true, totalDebits: 0, taxOnlyEntries: [] }, entries: [] })),
    getAccountingSynthesis: vi.fn(),
    getPlatformAccounts: vi.fn(),
    savePlatformAccounts: vi.fn(),
    refreshPlatformAccounts: vi.fn(),
    downloadAccountingSalesCsv: vi.fn(),
  },
}));
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn() }));

import { financeApi } from '../../../services/financeApi';
import { useAuth } from '../../../hooks/useAuth';
import AccountingPage from '../AccountingPage';

const ACCOUNTS = {
  defaultAccount: '622600', vatRateCommission: 20, cancellationCompensationAccount: '75880000', vatRateCancellationCompensation: 0,
  regimes: [{ key: 'no_vat', label: 'Sans TVA', account: '62260600' }], plan: [], platforms: [],
};

let location;
function Spy() { location = useLocation(); return null; }
const renderPage = (entry = '/comptabilite?tab=plan') => render(
  <MemoryRouter initialEntries={[entry]}>
    <ThemeProvider theme={theme}><DialogProvider>
      <Routes><Route path="/comptabilite" element={<><AccountingPage /><Spy /></>} /></Routes>
    </DialogProvider></ThemeProvider>
  </MemoryRouter>,
);

beforeEach(() => {
  useAuth.mockReturnValue({ user: { id: 1, roles: ['admin'] } });
  financeApi.getAccountingSynthesis.mockReset().mockResolvedValue(synthesisPayload());
  financeApi.getPlatformAccounts.mockReset().mockResolvedValue(ACCOUNTS);
  financeApi.savePlatformAccounts.mockReset().mockResolvedValue(ACCOUNTS);
});

test('rule 18 — « Plan comptable » is the fourth tab and holds the accounts; its bar carries the save and cancel buttons', async () => {
  renderPage();
  const tabs = screen.getByRole('tablist', { name: 'Vues de la comptabilité' });
  expect(within(tabs).getAllByRole('tab').map((t) => t.textContent.replace(/\d+$/, '').trim())).toEqual(['Synthèse', 'Encaissements', 'Écritures', 'Plan comptable']);
  expect(within(tabs).getByRole('tab', { selected: true })).toHaveTextContent('Plan comptable');
  expect(await screen.findByText('Comptes')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Annuler' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Rafraîchir la liste' })).toBeInTheDocument();
});

test('rule 18 — the save and cancel buttons exist on that tab only', async () => {
  const user = userEvent.setup();
  renderPage('/comptabilite');
  await screen.findByText('Récapitulatif TVA à déclarer');
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  await user.click(screen.getByRole('tab', { name: 'Plan comptable' }));
  expect(await screen.findByRole('button', { name: 'Enregistrer' })).toBeInTheDocument();
  expect(new URLSearchParams(location.search).get('tab')).toBe('plan');
  await user.click(screen.getByRole('tab', { name: 'Synthèse' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull());
});

test('rule 18 — leaving the tab with unsaved changes asks; « Rester » keeps the tab and the edit, « Quitter » leaves', async () => {
  const user = userEvent.setup();
  renderPage();
  const field = await screen.findByLabelText('Commission par défaut');
  await user.clear(field);
  await user.type(field, '622700');
  await user.click(screen.getByRole('tab', { name: 'Synthèse' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Des modifications ne sont pas enregistrées.');
  await user.click(within(dialog).getByRole('button', { name: 'Rester' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(new URLSearchParams(location.search).get('tab')).toBe('plan');
  expect(screen.getByLabelText('Commission par défaut')).toHaveValue('622700');
  await user.click(screen.getByRole('tab', { name: 'Synthèse' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Quitter sans enregistrer' }));
  await waitFor(() => expect(new URLSearchParams(location.search).get('tab')).toBe('synthese'));
});

test('rule 18 — a tab left without changes switches at once', async () => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('Comptes');
  await user.click(screen.getByRole('tab', { name: /^Encaissements/ }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(new URLSearchParams(location.search).get('tab')).toBe('encaissements');
});

test('rule 19 — the former address redirects to the tab, the menu has no « Plan comptable » entry', () => {
  const route = accountingExport.contributes.routes.find((r) => r.path === '/comptabilite/plateformes');
  expect(route).toBeDefined();
  render(
    <MemoryRouter initialEntries={['/comptabilite/plateformes']}>
      <Routes>
        <Route path="/comptabilite/plateformes" element={<route.Component />} />
        <Route path="/comptabilite" element={<Spy />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(location.pathname).toBe('/comptabilite');
  expect(location.search).toBe('?tab=plan');
  expect(accountingExport.contributes['finance.menu'].map((e) => e.label)).toEqual(['Comptabilité']);
});
