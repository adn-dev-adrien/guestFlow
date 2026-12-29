// specs/plugins/plugin-updates-signalled.md rule 10: after the restart, the toast says what the server really runs.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn() } }));

import { pluginsApi } from '../../services/pluginsApi';
import useUpdatedToast, { rememberUpdate } from '../useUpdatedToast';

function Probe() { useUpdatedToast(true); return null; }
const draw = () => render(<ThemeProvider theme={theme}><DialogProvider><Probe /></DialogProvider></ThemeProvider>);

const AIRBNB = { id: 'airbnb-intake', name: 'Saisie Airbnb', version: '1.8.1' };
const LINEN = { id: 'linen', name: 'Linge', version: '1.6.1' };

beforeEach(() => { sessionStorage.clear(); pluginsApi.getPlugins.mockReset(); });

test('rule 10: one plugin is named with its version, once', async () => {
  pluginsApi.getPlugins.mockResolvedValue([{ id: 'airbnb-intake', version: '1.8.1' }]);
  rememberUpdate([AIRBNB]);
  draw();
  expect(await screen.findByText('Saisie Airbnb mis à jour en 1.8.1')).toBeInTheDocument();
  expect(sessionStorage.length).toBe(0);
});

test('rule 10: several are counted', async () => {
  pluginsApi.getPlugins.mockResolvedValue([{ id: 'airbnb-intake', version: '1.8.1' }, { id: 'linen', version: '1.6.1' }]);
  rememberUpdate([AIRBNB, LINEN]);
  draw();
  expect(await screen.findByText('2 plugins mis à jour')).toBeInTheDocument();
});

test.each(['failed', 'incompatible'])('a plugin left « %s » by its update is said in error, never as updated', async (state) => {
  pluginsApi.getPlugins.mockResolvedValue([{ id: 'airbnb-intake', version: '1.8.1', state }]);
  rememberUpdate([AIRBNB]);
  draw();
  expect(await screen.findByText('En erreur après la mise à jour : Saisie Airbnb. Détail dans Paramètres › Plugins.')).toBeInTheDocument();
  expect(screen.queryByText(/mis à jour en/)).toBeNull();
});

test('a server still on the former version says nothing', async () => {
  pluginsApi.getPlugins.mockResolvedValue([{ id: 'airbnb-intake', version: '1.8.0' }]);
  rememberUpdate([AIRBNB]);
  draw();
  await waitFor(() => expect(pluginsApi.getPlugins).toHaveBeenCalled());
  await pluginsApi.getPlugins.mock.results[0].value;
  expect(screen.queryByText(/mis à jour/)).toBeNull();
});
