// specs/plugins/plugins-list-detail.md rules 1-9 over plugins-phase-0-foundation.md rules 14 and 21-24 — the Plugins page: the
// grouped list, search, the plugin page, install landing on it, refusal under the page, auth refresh after each change.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/pluginsApi', () => ({
  __esModule: true, pluginsApi: {
    getPlugins: vi.fn(),
    installPlugin: vi.fn(),
    activatePlugin: vi.fn(),
    deactivatePlugin: vi.fn(),
    uninstallPlugin: vi.fn(),
    getPluginsStatus: vi.fn(),
  },
}));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSettings: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn() }));

import { pluginsApi } from '../../services/pluginsApi';
import { settingsApi } from '../../services/settingsApi';
import { useAuth } from '../../hooks/useAuth';
import PluginsPage from '../PluginsPage';

const api = { ...pluginsApi };

const plugin = (id, name, state, extra = {}) => ({
  id, name, description: `${name} — description`, icon: 'laundry', surfaces: [`Surface de ${name}`],
  requires: [], state, blocker: null, ...extra,
});

let refresh;

function renderPage(at = '/parametres/plugins') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <ThemeProvider theme={theme}>
        <DialogProvider>
          <Routes><Route path="/parametres/plugins/:pluginId?" element={<PluginsPage />} /></Routes>
        </DialogProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

const row = (name) => screen.queryByRole('link', { name: new RegExp(name) });

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.getPluginsStatus.mockResolvedValue({ mode: 'sources', registry: { configured: false }, updates: 0, banner: null });
  settingsApi.getSettings.mockResolvedValue({});
  refresh = vi.fn().mockResolvedValue(undefined);
  useAuth.mockReturnValue({ user: { roles: ['admin'], enabledPlugins: [], pluginsManageable: true }, refresh });
});

describe('PluginsPage', () => {
  test('the list holds only the installed plugins, under their theme', async () => {
    api.getPlugins.mockResolvedValue([
      plugin('linen', 'Linge et blanchisserie', 'active', { group: 'stay', groupLabel: 'Séjour', groupOrder: 2 }),
      plugin('neat', 'Assurance annulation Neat', 'inactive', { group: 'payment-insurance', groupLabel: 'Paiement et assurance', groupOrder: 1, badge: { tone: 'neutral', label: 'Désactivé' } }),
      plugin('sas', 'Arrivée et départ guidés', 'available'),
    ]);
    renderPage();
    expect(await screen.findByText('Séjour')).toBeInTheDocument();
    expect(screen.getByText('Paiement et assurance')).toBeInTheDocument();
    expect(row('Linge et blanchisserie')).toBeInTheDocument();
    expect(row('Assurance annulation Neat')).toBeInTheDocument();
    expect(row('Arrivée et départ guidés')).toBeNull();
    expect(row('Assurance annulation Neat')).toHaveAttribute('href', '/parametres/plugins/neat');
  });

  test('installing from « Ajouter un plugin » lands on the plugin page', async () => {
    api.getPlugins
      .mockResolvedValueOnce([plugin('linen', 'Linge et blanchisserie', 'available')])
      .mockResolvedValue([plugin('linen', 'Linge et blanchisserie', 'active')]);
    api.installPlugin.mockResolvedValue({});
    renderPage('/parametres/plugins/ajouter');
    await userEvent.click(await screen.findByRole('button', { name: 'Installer' }));
    expect(api.installPlugin).toHaveBeenCalledWith('linen');
    expect(await screen.findByRole('region', { name: 'Linge et blanchisserie' })).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  test('the switch deactivates after a confirmation and refreshes the menu', async () => {
    api.getPlugins.mockResolvedValue([plugin('neat', 'Assurance annulation Neat', 'active')]);
    api.deactivatePlugin.mockResolvedValue({});
    renderPage('/parametres/plugins/neat');
    await userEvent.click(await screen.findByRole('switch', { name: 'Actif' }));
    expect(api.deactivatePlugin).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désactiver' }));
    expect(api.deactivatePlugin).toHaveBeenCalledWith('neat');
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  test('a refusal shows on the plugin page, in the server’s words', async () => {
    api.getPlugins.mockResolvedValue([plugin('online-payment', 'Paiement en ligne (Qonto)', 'active')]);
    const refusal = Object.assign(new Error('1 lien de paiement est en attente. Attends leur paiement ou annule-les avant de désactiver.'), { status: 409, error: 'PLUGIN_BLOCKED' });
    api.deactivatePlugin.mockRejectedValue(refusal);
    renderPage('/parametres/plugins/online-payment');
    await userEvent.click(await screen.findByRole('switch', { name: 'Actif' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désactiver' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1 lien de paiement est en attente');
    expect(refresh).not.toHaveBeenCalled();
  });

  test('uninstall goes through a confirmation dialog', async () => {
    api.getPlugins.mockResolvedValue([plugin('linen', 'Linge et blanchisserie', 'inactive')]);
    api.uninstallPlugin.mockResolvedValue({});
    renderPage('/parametres/plugins/linen');
    await userEvent.click(await screen.findByRole('button', { name: /Plus d’actions/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
    expect(api.uninstallPlugin).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désinstaller' }));
    expect(api.uninstallPlugin).toHaveBeenCalledWith('linen');
  });

  test('search filters the list, with an empty state', async () => {
    api.getPlugins.mockResolvedValue([
      plugin('linen', 'Linge et blanchisserie', 'active'),
      plugin('neat', 'Assurance annulation Neat', 'active'),
    ]);
    renderPage();
    await screen.findByRole('link', { name: /Linge et blanchisserie/ });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Chercher un plugin' }), 'neat');
    expect(row('Linge et blanchisserie')).toBeNull();
    expect(row('Assurance annulation Neat')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Chercher un plugin' }), 'zzz');
    expect(screen.getByText('Aucun plugin ne correspond.')).toBeInTheDocument();
  });

  test('an unknown plugin id goes back to the list', async () => {
    api.getPlugins.mockResolvedValue([plugin('linen', 'Linge et blanchisserie', 'active')]);
    renderPage('/parametres/plugins/nope');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'nope' })).toBeNull());
    expect(await screen.findByRole('link', { name: /Linge et blanchisserie/ })).toBeInTheDocument();
  });

  test('an operator-managed space gets the list and the pages, with no way to add, switch or uninstall', async () => {
    useAuth.mockReturnValue({ user: { roles: ['admin'], enabledPlugins: [], pluginsManageable: false }, refresh });
    api.getPlugins.mockResolvedValue([{ id: 'linen', name: 'Linge et blanchisserie', icon: 'laundry', description: 'd', surfaces: [], setup: null }]);
    renderPage('/parametres/plugins/linen');
    expect(await screen.findByRole('region', { name: 'Linge et blanchisserie' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ajouter un plugin' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Actif' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Plus d’actions/ })).toBeNull();
    expect(api.getPluginsStatus).not.toHaveBeenCalled();
  });
});
