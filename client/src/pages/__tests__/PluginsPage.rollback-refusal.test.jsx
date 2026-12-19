// specs/plugins/plugins-phase-4-registry.md rule 59 — a rollback an active dependant's range refuses is disabled on the
// card and says why in place of the window label.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn(), getPluginsStatus: vi.fn(), rollbackPlugin: vi.fn() } }));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getRuntimeVersion: vi.fn(), getSettings: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn() }));

import { pluginsApi } from '../../services/pluginsApi';
import { settingsApi } from '../../services/settingsApi';
import { useAuth } from '../../hooks/useAuth';
import PluginsPage from '../PluginsPage';

const api = { ...pluginsApi, ...settingsApi };

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  useAuth.mockReturnValue({ user: { id: 1, role: 'admin', roles: ['admin'] , pluginsManageable: true } });
  settingsApi.getSettings.mockResolvedValue({});
  api.getPluginsStatus.mockResolvedValue({ mode: 'packages', registry: { configured: true, state: 'ok', label: '' }, updates: 0, banner: null });
});

test('rule 59: the rollback button is disabled and the refusal replaces the label', async () => {
  api.getPlugins.mockResolvedValue([{
    id: 'sas', name: 'Arrivée et départ guidés', description: 'd', icon: 'laundry', surfaces: ['s'], requires: [], state: 'active',
    blocker: null, version: '1.7.0', update: null, offer: null, incompatible: null,
    rollback: {
      version: '1.6.0', label: 'Version 1.6.0, possible jusqu’au 15/10.',
      refusal: { code: 'REQUIRED_BY_RANGE', message: 'Vigilance nécessite Arrivée et départ guidés 1.7 ou plus récente : à mettre à jour d’abord.' },
    },
  }]);
  render(
    <MemoryRouter initialEntries={['/parametres/plugins/sas']}><ThemeProvider theme={theme}><DialogProvider><Routes><Route path="/parametres/plugins/:pluginId?" element={<PluginsPage onReload={vi.fn()} pollMs={5} />} /></Routes></DialogProvider></ThemeProvider></MemoryRouter>
  );
  await userEvent.click(await screen.findByRole('button', { name: /Plus d’actions/ }));
  expect(screen.getByRole('menuitem', { name: /Revenir à la version 1\.6\.0/ })).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByText(/1\.7 ou plus récente : à mettre à jour d’abord\./)).toBeInTheDocument();
  expect(screen.queryByText('Version 1.6.0, possible jusqu’au 15/10.')).toBeNull();
});
