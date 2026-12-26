// specs/plugins/plugins-list-detail.md rule 1 — on a phone the list is a screen of its own: no plugin is current until one is opened.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from './jsdomDesktopTheme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], pluginsManageable: true }, refresh: vi.fn() }) }));
vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn(), getPluginsStatus: vi.fn() } }));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSettings: vi.fn() } }));

import { pluginsApi } from '../../services/pluginsApi';
import { settingsApi } from '../../services/settingsApi';
import PluginsPage from '../PluginsPage';

const line = (id, name) => ({
  id, name, description: '', icon: 'x', surfaces: [], requires: [], state: 'active', group: 'stay', groupLabel: 'Séjour', groupOrder: 2, badge: null,
});

const stubMedia = (matches) => {
  window.matchMedia = (query) => ({ matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
};

beforeEach(() => {
  pluginsApi.getPlugins.mockResolvedValue([line('linen', 'Linge'), line('sas', 'Arrivée')]);
  pluginsApi.getPluginsStatus.mockResolvedValue(null);
  settingsApi.getSettings.mockResolvedValue({});
});

const draw = (at) => render(
  <MemoryRouter initialEntries={[at]}>
    <ThemeProvider theme={theme}><DialogProvider><Routes><Route path="/parametres/plugins/:pluginId?" element={<PluginsPage />} /></Routes></DialogProvider></ThemeProvider>
  </MemoryRouter>,
);

test('phone, no plugin in the address: no line of the list is current', async () => {
  stubMedia(true);
  draw('/parametres/plugins');
  await screen.findByRole('link', { name: /Linge/ });
  expect(document.querySelector('[aria-current]')).toBeNull();
});

test('phone, a plugin open: its line is current; desktop, the first line is open by default', async () => {
  stubMedia(true);
  const phone = draw('/parametres/plugins/sas');
  await waitFor(() => expect(screen.getByRole('link', { name: /Arrivée/ })).toHaveAttribute('aria-current', 'page'));
  phone.unmount();
  stubMedia(false);
  draw('/parametres/plugins');
  await waitFor(() => expect(screen.getByRole('link', { name: /Linge/ })).toHaveAttribute('aria-current', 'page'));
});
