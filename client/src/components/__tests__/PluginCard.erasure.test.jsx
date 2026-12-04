// specs/plugins/plugins-phase-1-sdk.md rules 4 and 21-22 — uninstalling a plugin module can erase its data;
// the other plugins always keep theirs; a module that failed to start says so. Since
// specs/plugins/plugins-phase-0-foundation.md rule 33 the choice lives in the uninstall dialog.
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import PluginCard from '../PluginCard';

const plugin = (over = {}) => ({
  id: 'school-holidays', name: 'Vacances scolaires', description: 'Zones A/B/C', icon: 'school',
  surfaces: ['L’onglet Vacances scolaires'], requires: [], state: 'active', blocker: null,
  hasModule: true, erasable: true,
  data: [{ label: '34 périodes de vacances', count: 34 }, { label: 'l’état de synchronisation', count: 1 }],
  ...over,
});

function renderCard(p, onAction = vi.fn()) {
  render(<ThemeProvider theme={theme}><PluginCard plugin={p} onAction={onAction} /></ThemeProvider>);
  return onAction;
}

test('rule 21: unticked, the uninstall keeps the data', async () => {
  const onAction = renderCard(plugin());
  await userEvent.click(screen.getByText('Vacances scolaires'));
  await userEvent.click(screen.getByRole('button', { name: 'Désinstaller' }));
  expect(screen.getByRole('checkbox', { name: 'Effacer aussi ses données' })).not.toBeChecked();
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désinstaller' }));
  expect(onAction).toHaveBeenCalledWith('uninstall', undefined);
});

test('rule 21: ticked, the dialog lists what goes, says it is final, and erases on confirm', async () => {
  const onAction = renderCard(plugin());
  await userEvent.click(screen.getByText('Vacances scolaires'));
  await userEvent.click(screen.getByRole('button', { name: 'Désinstaller' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Effacer aussi ses données' }));
  expect(screen.getByText('Seront effacés : 34 périodes de vacances · l’état de synchronisation. C’est définitif.')).toBeTruthy();
  expect(onAction).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Désinstaller et effacer' }));
  expect(onAction).toHaveBeenCalledWith('uninstall', { purge: true });
});

test('rule 22: a plugin still in the core offers no erasure', async () => {
  renderCard(plugin({ id: 'linen', name: 'Linge', hasModule: false, erasable: false, data: [] }));
  await userEvent.click(screen.getByText('Linge'));
  await userEvent.click(screen.getByRole('button', { name: 'Désinstaller' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
});

test('rule 4: a module that failed to start shows « Erreur », and offers no « Activer »', () => {
  renderCard(plugin({ state: 'failed' }));
  expect(screen.getByText('Erreur')).toBeTruthy();
  expect(screen.getByText('Échec du démarrage.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Activer' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Désactiver' })).toBeNull();
});

test('phase 0 rule 8 (rule 25: in the ⋯ menu): the refusal is said before the click, and « Désactiver » is disabled', () => {
  renderCard(plugin({ state: 'active', blocker: { code: 'OPEN_PAYMENT_LINKS', message: '1 lien de paiement en attente : à payer ou annuler d’abord.' } }));
  fireEvent.click(screen.getByRole('button', { name: /Plus d’actions/ }));
  const item = screen.getByRole('menuitem', { name: /Désactiver/ });
  expect(item).toHaveAttribute('aria-disabled', 'true');
  expect(item).toHaveTextContent('1 lien de paiement en attente : à payer ou annuler d’abord.');
});
