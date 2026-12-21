// specs/plugins/plugins-phase-0-foundation.md rule 25 — « À configurer (n) » keeps only the plugins that lack
// something; its page says what (« À faire ») and links to its settings.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn(), getPluginsStatus: vi.fn() } }));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSettings: vi.fn() } }));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSettings: vi.fn(() => Promise.resolve({})) } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], pluginsManageable: true }, refresh: vi.fn() }) }));

import { pluginsApi } from '../../services/pluginsApi';
import { settingsApi } from '../../services/settingsApi';
import PluginsPage from '../PluginsPage';

const card = (id, name, setup, extra = {}) => ({
  id, name, description: `${name} — description`, icon: 'event', surfaces: [], requires: [], state: 'active', blocker: null, setup, ...extra,
});

beforeEach(() => {
  pluginsApi.getPlugins.mockResolvedValue([
    card('google-calendar', 'Google Agenda', { needed: true, label: 'Actif · à connecter', path: '/parametres/plugins/google-calendar', missing: 'connecter le compte', action: 'Configurer' }, { settingsPath: '/parametres/agenda' }),
    card('linen', 'Linge et blanchisserie', { needed: false, label: 'Actif', path: '/parametres/stock-blanchisserie', action: 'Réglages' }),
  ]);
  pluginsApi.getPluginsStatus.mockResolvedValue({ registry: { configured: false }, updates: 0, banner: null, toConfigure: 1 });
});

function draw(at = '/parametres/plugins') {
  render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[at]}>
        <DialogProvider>
          <Routes>
            <Route path="/parametres/plugins/:pluginId?" element={<PluginsPage />} />
          </Routes>
        </DialogProvider>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

test('rule 25: the filter keeps the plugins to configure, and clears', async () => {
  draw();
  const chip = await screen.findByRole('button', { name: 'À configurer (1)' });
  const row = (name) => screen.queryByRole('link', { name: new RegExp(name) });
  expect(row('Linge et blanchisserie')).toBeInTheDocument();
  await userEvent.click(chip);
  expect(row('Linge et blanchisserie')).toBeNull();
  expect(row('Google Agenda')).toBeInTheDocument();
  await userEvent.click(chip);
  expect(row('Linge et blanchisserie')).toBeInTheDocument();
});

test('rule 25: a plugin to configure says what is missing on its page, with the link to its settings', async () => {
  draw('/parametres/plugins/google-calendar');
  expect(await screen.findByText('À faire')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Ouvrir les réglages/ })).toHaveAttribute('href', '/parametres/agenda');
});
