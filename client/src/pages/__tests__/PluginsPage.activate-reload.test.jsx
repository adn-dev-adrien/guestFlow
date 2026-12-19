// specs/plugins/plugins-phase-4-registry.md rule 46 — an activation that brought a dependant up answers `reload`:
// the page reloads so the revived plugin's bundle is imported.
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
    getPluginsStatus: vi.fn(),
    installPlugin: vi.fn(),
    activatePlugin: vi.fn(),
    deactivatePlugin: vi.fn(),
    uninstallPlugin: vi.fn(),
    updatePlugin: vi.fn(),
    updateAllPlugins: vi.fn(),
    rollbackPlugin: vi.fn(),
    refreshPlugins: vi.fn(),
  },
}));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getRuntimeVersion: vi.fn(), getSettings: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn() }));

import { pluginsApi } from '../../services/pluginsApi';
import { settingsApi } from '../../services/settingsApi';
import { useAuth } from '../../hooks/useAuth';
import { BUNDLE_FAILURES } from '../../plugins/runtimeModules';
import PluginsPage from '../PluginsPage';

const api = { ...pluginsApi, ...settingsApi };

const plugin = (id, name, state, extra = {}) => ({
  id, name, description: `${name} — description`, icon: 'laundry', surfaces: [`Surface de ${name}`],
  requires: [], state, blocker: null, version: '1.0.0', update: null, offer: null, incompatible: null, rollback: null, ...extra,
});

const STATUS = { mode: 'packages', registry: { configured: false }, updates: 0, banner: null };

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  BUNDLE_FAILURES.clear();
  api.getPluginsStatus.mockResolvedValue(STATUS);
  api.getRuntimeVersion.mockResolvedValue({ startedAt: 'boot-1' });
  useAuth.mockReturnValue({ user: { roles: ['admin'], enabledPlugins: [] , pluginsManageable: true }, refresh: vi.fn().mockResolvedValue(undefined) });
  settingsApi.getSettings.mockResolvedValue({});
});

test('rule 46: an activation answering reload reloads the page', async () => {
  api.getPlugins.mockResolvedValue([plugin('sas', 'Arrivée et départ guidés', 'inactive', {
    actions: { activate: { allowed: true, blockedBy: null, alsoActivates: [], confirm: null }, deactivate: { allowed: false, alsoDeactivates: [] }, uninstall: { allowed: true } },
  })]);
  api.activatePlugin.mockResolvedValue({ reload: true, revived: ['google-vacation-rentals'] });
  const onReload = vi.fn();
  render(
    <MemoryRouter initialEntries={['/parametres/plugins/sas']}>
      <ThemeProvider theme={theme}>
        <DialogProvider><Routes><Route path="/parametres/plugins/:pluginId?" element={<PluginsPage onReload={onReload} pollMs={5} />} /></Routes></DialogProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
  await userEvent.click(await screen.findByRole('switch', { name: 'Actif' }));
  await waitFor(() => expect(onReload).toHaveBeenCalled());
});
