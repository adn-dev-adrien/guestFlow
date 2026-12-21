// specs/plugins/plugins-list-detail.md rule 2 — the summary's search finds the Plugins row with
// the words its active plugins bring, and a word of one plugin opens that plugin's page.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../../theme';

let enabledPlugins = [];
vi.mock('../../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSettingsSummary: vi.fn() } }));
vi.mock('../../../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: { roles: ['admin'], enabledPlugins, supportAccessEnabled: false } }),
}));

import { settingsApi } from '../../../services/settingsApi';
import SettingsHomePage from '../SettingsHomePage';

function Where() {
  const { pathname, search } = useLocation();
  return <p>{`Ouvert : ${pathname}${search}`}</p>;
}

function draw() {
  render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route path="/settings" element={<SettingsHomePage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  settingsApi.getSettingsSummary.mockResolvedValue({ lines: {} });
  enabledPlugins = ['website-booking', 'neat', 'weather-alerts'];
});

test('rule 2: « neat » finds Plugins through the Neat plugin and opens its page', async () => {
  draw();
  await userEvent.type(screen.getByRole('searchbox', { name: 'Chercher un réglage' }), 'neat');
  const row = screen.getByRole('link', { name: /Plugins/ });
  expect(row).toHaveTextContent('Contient : Neat');
  await userEvent.click(row);
  expect(screen.getByText('Ouvert : /parametres/plugins/neat')).toBeInTheDocument();
});

test('rule 2: a word of an inactive plugin finds nothing on Plugins', async () => {
  draw();
  await userEvent.type(screen.getByRole('searchbox', { name: 'Chercher un réglage' }), 'sowel');
  expect(screen.queryByRole('link', { name: /Plugins/ })).toBeNull();
});

test('rule 2: the row found by its own name opens the list', async () => {
  draw();
  await userEvent.type(screen.getByRole('searchbox', { name: 'Chercher un réglage' }), 'plugins');
  await userEvent.click(screen.getByRole('link', { name: /Plugins/ }));
  expect(screen.getByText('Ouvert : /parametres/plugins')).toBeInTheDocument();
});
