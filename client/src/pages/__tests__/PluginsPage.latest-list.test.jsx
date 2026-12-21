// specs/design-system/ui-review-2026-10-19-operations.md rule 39 — an older list answering last never brings the previous state back
// (audit R23-P3: « Rechercher » still on its way, « Activer » answered first).
import React from 'react';
import { render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn(), getPluginsStatus: vi.fn(), activatePlugin: vi.fn(), refreshPlugins: vi.fn() } }));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getRuntimeVersion: vi.fn(), getSettings: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn() }));

import { pluginsApi } from '../../services/pluginsApi';
import { settingsApi } from '../../services/settingsApi';
import { useAuth } from '../../hooks/useAuth';
import PluginsPage from '../PluginsPage';

const plugin = (state) => ({
  id: 'sas', name: 'Arrivée et départ guidés', description: 'description', icon: 'laundry', surfaces: ['Surface'],
  requires: [], state, blocker: null, version: '1.0.0', update: null, offer: null, incompatible: null, rollback: null,
  actions: { activate: { allowed: true, blockedBy: null, alsoActivates: [], confirm: null }, deactivate: { allowed: true, alsoDeactivates: [] }, uninstall: { allowed: true } },
});

test('rule 39: the older list answering last does not put its switch back off on an active plugin', async () => {
  pluginsApi.getPluginsStatus.mockResolvedValue({ mode: 'packages', registry: { configured: true }, updates: 0, banner: null });
  settingsApi.getRuntimeVersion.mockResolvedValue({ startedAt: 'boot-1' });
  pluginsApi.refreshPlugins.mockResolvedValue({});
  pluginsApi.activatePlugin.mockResolvedValue({});
  useAuth.mockReturnValue({ user: { roles: ['admin'], enabledPlugins: [] , pluginsManageable: true }, refresh: vi.fn().mockResolvedValue(undefined) });
  settingsApi.getSettings.mockResolvedValue({});
  pluginsApi.getPlugins.mockResolvedValueOnce([plugin('inactive')]);
  render(<MemoryRouter initialEntries={['/parametres/plugins/sas']}><ThemeProvider theme={theme}><DialogProvider><Routes><Route path="/parametres/plugins/:pluginId?" element={<PluginsPage />} /></Routes></DialogProvider></ThemeProvider></MemoryRouter>);
  const sw = () => screen.getByRole('switch', { name: 'Actif' });
  await waitFor(() => expect(sw()).not.toBeChecked());

  let answerOlder;
  pluginsApi.getPlugins.mockImplementationOnce(() => new Promise((resolve) => { answerOlder = resolve; }));
  await userEvent.click(screen.getByRole('button', { name: /Rechercher des mises à jour/ }));
  await waitFor(() => expect(pluginsApi.getPlugins).toHaveBeenCalledTimes(2));

  pluginsApi.getPlugins.mockResolvedValueOnce([plugin('active')]);
  await userEvent.click(sw());
  await waitFor(() => expect(sw()).toBeChecked());

  await act(async () => { answerOlder([plugin('inactive')]); });
  expect(sw()).toBeChecked();
});
