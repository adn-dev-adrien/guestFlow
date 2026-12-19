// specs/plugins/plugins-list-detail.md rule 15 — a plugin installed from the registry lands on its own page even when the
// install reloads the application or goes through a restart.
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
    getPlugins: vi.fn(), getPluginsStatus: vi.fn(), installPlugin: vi.fn(), refreshPlugins: vi.fn(),
  },
}));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getRuntimeVersion: vi.fn(), getSettings: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn() }));

import { pluginsApi } from '../../services/pluginsApi';
import { settingsApi } from '../../services/settingsApi';
import { useAuth } from '../../hooks/useAuth';
import PluginsPage from '../PluginsPage';

const api = { ...pluginsApi, ...settingsApi };
const NEAT = {
  id: 'neat', name: 'Assurance annulation Neat', description: 'd', icon: 'x', surfaces: [], requires: [], state: 'available',
  blocker: null, version: '1.0.0', update: null, offer: { version: '1.0.0', requirements: [], refusal: null, confirm: null }, incompatible: null, rollback: null,
};

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.getPluginsStatus.mockResolvedValue({ mode: 'packages', registry: { configured: true, state: 'ok', label: '' }, updates: 0, banner: null });
  api.getRuntimeVersion.mockResolvedValue({ startedAt: 'boot-1' });
  api.getPlugins.mockResolvedValue([NEAT]);
  useAuth.mockReturnValue({ user: { roles: ['admin'], enabledPlugins: [], pluginsManageable: true }, refresh: vi.fn().mockResolvedValue(undefined) });
  settingsApi.getSettings.mockResolvedValue({});
});

async function install(answer) {
  api.installPlugin.mockResolvedValue(answer);
  const onReload = vi.fn();
  render(
    <MemoryRouter initialEntries={['/parametres/plugins/ajouter']}>
      <ThemeProvider theme={theme}>
        <DialogProvider><Routes><Route path="/parametres/plugins/:pluginId?" element={<PluginsPage onReload={onReload} pollMs={5} />} /></Routes></DialogProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
  const card = await waitFor(() => screen.getByText('Assurance annulation Neat').closest('.MuiCard-root'));
  await userEvent.click(within(card).getByRole('button', { name: 'Installer' }));
  return onReload;
}

test('an install that reloads the application reloads onto the plugin page', async () => {
  const onReload = await install({ reload: true });
  await waitFor(() => expect(onReload).toHaveBeenCalledWith('/parametres/plugins/neat'));
});

test('an install that restarts reloads onto the plugin page once the server is back', async () => {
  api.getRuntimeVersion.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ startedAt: 'boot-2' });
  const onReload = await install({ restarting: true });
  await waitFor(() => expect(onReload).toHaveBeenCalledWith('/parametres/plugins/neat'));
});
