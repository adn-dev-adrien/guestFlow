// specs/settings/settings-rationalization.md rule 42 — « acompte » finds Établissement, where the general switch is set; the
// words of fields that no longer exist on Logements (« Linge de lit », « Serviettes ») find nothing there.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../../theme';

vi.mock('../../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSettingsSummary: vi.fn() } }));
vi.mock('../../../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [], supportAccessEnabled: false } }),
}));

import { settingsApi } from '../../../services/settingsApi';
import SettingsHomePage from '../SettingsHomePage';

function search(word) {
  render(<ThemeProvider theme={theme}><MemoryRouter initialEntries={['/settings']}><SettingsHomePage /></MemoryRouter></ThemeProvider>);
  return userEvent.type(screen.getByRole('searchbox', { name: 'Chercher un réglage' }), word);
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  settingsApi.getSettingsSummary.mockResolvedValue({ lines: {} });
});

test('rule 42: « acompte » finds Établissement', async () => {
  await search('acompte');
  expect(screen.getByRole('link', { name: /Établissement/ })).toHaveTextContent('Contient : Acompte');
});

test('rule 42: « serviettes » no longer finds Logements', async () => {
  await search('serviettes');
  expect(screen.queryByRole('link', { name: /Logements/ })).toBeNull();
});
