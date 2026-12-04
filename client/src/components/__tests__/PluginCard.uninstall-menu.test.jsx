// specs/plugins/plugins-phase-0-foundation.md rule 33 — « Désinstaller… » sits in the ⋯ menu of every installed
// card and opens one confirmation dialog, also opened by the button of the unfolded card.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import PluginCard from '../PluginCard';

const plugin = (over = {}) => ({
  id: 'school-holidays', name: 'Vacances scolaires', description: 'Zones A/B/C', icon: 'school',
  surfaces: ['L’onglet Vacances scolaires'], requires: [], state: 'active', blocker: null,
  hasModule: true, erasable: true,
  data: [{ label: '34 périodes de vacances', count: 34 }],
  ...over,
});

function renderCard(p, onAction = vi.fn()) {
  render(<ThemeProvider theme={theme}><PluginCard plugin={p} onAction={onAction} /></ThemeProvider>);
  return onAction;
}

const openMenu = () => userEvent.click(screen.getByRole('button', { name: /Plus d’actions/ }));

test('rule 33: the ⋯ menu shows on an inactive card, with « Désinstaller… » and no « Désactiver… »', async () => {
  renderCard(plugin({ state: 'inactive' }));
  await openMenu();
  expect(screen.getByRole('menuitem', { name: 'Désinstaller…' })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: /Désactiver/ })).toBeNull();
});

test('rule 33: the menu shows on a failed and on an incompatible card', () => {
  const { unmount } = render(<ThemeProvider theme={theme}><PluginCard plugin={plugin({ state: 'failed' })} onAction={vi.fn()} /></ThemeProvider>);
  expect(screen.getByRole('button', { name: /Plus d’actions/ })).toBeTruthy();
  unmount();
  renderCard(plugin({ state: 'incompatible', incompatible: { code: 'X', message: 'Incompatible avec cette version.' } }));
  expect(screen.getByRole('button', { name: /Plus d’actions/ })).toBeTruthy();
});

test('rule 33: an active card lists « Désactiver… » then « Désinstaller… »', async () => {
  renderCard(plugin());
  await openMenu();
  expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Désactiver…', 'Désinstaller…']);
});

test('rule 33: « Désinstaller… » opens the dialog; the « what stops » sentence is for an active plugin only', async () => {
  const { unmount } = render(<ThemeProvider theme={theme}><PluginCard plugin={plugin()} onAction={vi.fn()} /></ThemeProvider>);
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  const dialog = screen.getByRole('dialog', { name: 'Désinstaller Vacances scolaires ?' });
  expect(dialog).toHaveTextContent('Ce qu’il ajoute s’arrête. Il retourne dans Disponibles ; ses réglages et ses données sont gardés, le réinstaller remet tout en place.');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Garder' }));
  unmount();

  renderCard(plugin({ state: 'inactive' }));
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  const inactive = screen.getByRole('dialog');
  expect(inactive).toHaveTextContent('Il retourne dans Disponibles ; ses réglages et ses données sont gardés, le réinstaller remet tout en place.');
  expect(inactive).not.toHaveTextContent('s’arrête');
});

test('rule 33: the checkbox shows the red line and switches the confirm label; purge only when checked', async () => {
  const onAction = renderCard(plugin());
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).queryByText(/Seront effacés/)).toBeNull();
  await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Effacer aussi ses données' }));
  expect(within(dialog).getByText('Seront effacés : 34 périodes de vacances. C’est définitif.')).toBeTruthy();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Désinstaller et effacer' }));
  expect(onAction).toHaveBeenCalledWith('uninstall', { purge: true });
});

test('rule 33: confirming without the checkbox keeps the data (no purge)', async () => {
  const onAction = renderCard(plugin());
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désinstaller' }));
  expect(onAction).toHaveBeenCalledWith('uninstall', undefined);
});

test('rule 33: a plugin that cannot erase offers no checkbox in the dialog', async () => {
  renderCard(plugin({ erasable: false, data: [] }));
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  expect(screen.queryByRole('checkbox')).toBeNull();
});

test('rule 33: a refusal disables the menu item and prints why under it', async () => {
  const onAction = renderCard(plugin({ actions: { uninstall: { allowed: false, blockedBy: 'Utilisé par Google Vacation Rentals : à désinstaller d’abord.' } } }));
  await openMenu();
  const item = screen.getByRole('menuitem', { name: /Désinstaller…/ });
  expect(item).toHaveAttribute('aria-disabled', 'true');
  expect(item).toHaveTextContent('Utilisé par Google Vacation Rentals : à désinstaller d’abord.');
  await userEvent.click(item, { pointerEventsCheck: 0 });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onAction).not.toHaveBeenCalled();
});

test('rule 33: the button of the unfolded card opens the same dialog, and « Garder » closes it without acting', async () => {
  const onAction = renderCard(plugin());
  await userEvent.click(screen.getByText('Vacances scolaires'));
  await userEvent.click(screen.getByRole('button', { name: 'Désinstaller' }));
  const dialog = screen.getByRole('dialog', { name: 'Désinstaller Vacances scolaires ?' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Garder' }));
  expect(onAction).not.toHaveBeenCalled();
});

test('rule 33: « Garder » after ticking the checkbox resets it — reopened, the dialog keeps the data again', async () => {
  const onAction = renderCard(plugin());
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('checkbox', { name: 'Effacer aussi ses données' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Garder' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('checkbox', { name: 'Effacer aussi ses données' })).not.toBeChecked();
  expect(within(dialog).getByText(/ses réglages et ses données sont gardés/)).toBeTruthy();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Désinstaller' }));
  expect(onAction).toHaveBeenCalledWith('uninstall', undefined);
});
