// specs/plugins/plugin-updates-signalled.md rules 8, 9, 12: a tile shows its version always, state and update side by
// side; the button sits beside the link, never inside it.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import PluginList from '../PluginList';

const plugin = (over) => ({ description: '', icon: 'x', group: 'stay', groupLabel: 'Séjour', state: 'active', badge: null, update: null, version: '1.0.0', ...over });
const update = (installable) => ({ version: '1.8.1', installable, changelog: [{ version: '1.8.1', lines: ['Le mail est reconnu.'] }], refusal: null });

function draw(plugins, props = {}) {
  const onUpdate = vi.fn();
  render(
    <ThemeProvider theme={theme}><MemoryRouter>
      <PluginList plugins={plugins} dotOf={() => null} keywordsOf={() => []} manageable onUpdate={onUpdate} {...props} />
    </MemoryRouter></ThemeProvider>,
  );
  return onUpdate;
}
const tile = (name) => screen.getByRole('link', { name: new RegExp(name) }).closest('li');

test('rule 8: version, state and update side by side; « Mettre à jour » acts, « Nouveautés » unfolds', async () => {
  const onUpdate = draw([plugin({ id: 'a', name: 'Saisie Airbnb', version: '1.8.0', badge: { tone: 'warning', label: 'À configurer' }, update: update(true) })]);
  const link = screen.getByRole('link', { name: /Saisie Airbnb/ });
  ['1.8.0', '1.8.1', 'À configurer'].forEach((text) => expect(link).toHaveTextContent(text));
  expect(within(link).queryByRole('button')).toBeNull();
  await userEvent.click(within(tile('Saisie Airbnb')).getByRole('button', { name: /Nouveautés/ }));
  expect(screen.getByText('Le mail est reconnu.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Mettre à jour Saisie Airbnb' }));
  expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
});

test('rule 8: the version is shown without update or state', () => {
  draw([plugin({ id: 'a', name: 'Linge' })]);
  expect(tile('Linge')).toHaveTextContent('1.0.0');
  expect(within(tile('Linge')).queryByRole('button')).toBeNull();
});

test('an update that cannot be started keeps its chip, without a button', () => {
  draw([plugin({ id: 'a', name: 'Linge', update: update(false) })]);
  expect(tile('Linge')).toHaveTextContent('1.8.1');
  expect(within(tile('Linge')).queryByRole('button')).toBeNull();
});

test('a managed space offers no update', () => {
  draw([plugin({ id: 'a', name: 'Linge', update: update(true) })], { manageable: false });
  expect(tile('Linge')).not.toHaveTextContent('1.8.1');
});

test('one update at a time', () => {
  draw([plugin({ id: 'a', name: 'Linge', update: update(true) })], { busyId: '*' });
  expect(screen.getByRole('button', { name: 'Mettre à jour Linge' })).toBeDisabled();
});
