// specs/plugins/plugins-list-detail.md rule 8 — a plugin that contributes settings sections shows them, whether or not it
// also has a page of its own (« Ouvrir les réglages »): no shipped contribution is hidden.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import PluginDetail from '../PluginDetail';
import PLUGIN_MODULES from '../../plugins';

const draw = (settingsPath, keys) => render(
  <ThemeProvider theme={theme}><MemoryRouter>
    <PluginDetail
      plugin={{ id: 'demo', name: 'Demo', description: '', icon: 'x', surfaces: [], state: 'active', settingsPath }}
      onAction={() => {}}
      bindCard={() => ({})}
      sections={keys.map((key) => ({ key, Component: () => <div>{`section ${key}`}</div> }))}
    />
  </MemoryRouter></ThemeProvider>,
);

test.each(PLUGIN_MODULES.filter((m) => (m.contributes['settings.integrations'] || []).length).map((m) => [m.id, m]))(
  '%s: every contributed section is drawn, with the link when its settings also have a page',
  async (id, m) => {
    const keys = m.contributes['settings.integrations'].map((c) => c.key);
    draw('/parametres/own-page', keys);
    for (const key of keys) expect(await screen.findByText(`section ${key}`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ouvrir les réglages/ })).toHaveAttribute('href', '/parametres/own-page');
  },
);

test('a plugin with a page of its own and no section shows the link alone', () => {
  draw('/parametres/own-page', []);
  expect(screen.getByRole('link', { name: /Ouvrir les réglages/ })).toBeInTheDocument();
});
