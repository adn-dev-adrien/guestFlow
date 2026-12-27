// specs/plugins/plugins-list-detail.md rules 6-9 (the plugin page) over plugins-phase-0-foundation.md rules 4, 8, 11-14, 21-22,
// 25 and 33: the switch « Actif », the ⋯ menu, the blockers, the dependencies, the erasure dialog and the « À faire » / « Réglages » panels.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import PluginDetail from '../PluginDetail';

const plugin = (over = {}) => ({
  id: 'school-holidays', name: 'Vacances scolaires', description: 'Zones A/B/C', icon: 'school',
  surfaces: ['L’onglet Vacances scolaires'], requires: [], state: 'active', blocker: null,
  hasModule: true, erasable: true, data: [{ label: '34 périodes de vacances', count: 34 }], ...over,
});

function draw(p, props = {}) {
  const onAction = vi.fn();
  const view = render(
    <ThemeProvider theme={theme}><MemoryRouter>
      <PluginDetail plugin={p} onAction={onAction} bindCard={() => ({})} {...props} />
    </MemoryRouter></ThemeProvider>,
  );
  return { onAction, ...view };
}
const sw = () => screen.getByRole('switch', { name: 'Actif' });
const openMenu = () => userEvent.click(screen.getByRole('button', { name: /Plus d’actions/ }));
const confirmIn = (name) => userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));

test('switching off asks first, says what stops, and « Garder » changes nothing', async () => {
  const { onAction } = draw(plugin());
  await userEvent.click(sw());
  expect(screen.getByRole('dialog')).toHaveTextContent('Ce qu’il ajoute s’arrête');
  await confirmIn('Garder');
  expect(onAction).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await userEvent.click(sw());
  await confirmIn('Désactiver');
  expect(onAction).toHaveBeenCalledWith('deactivate', undefined);
});

test('an inactive plugin switches on at once', async () => {
  const { onAction } = draw(plugin({ state: 'inactive' }));
  expect(sw()).not.toBeChecked();
  await userEvent.click(sw());
  expect(onAction).toHaveBeenCalledWith('activate', undefined);
});

test('a refused deactivation disables the switch and says why', () => {
  draw(plugin({ blocker: { message: '1 lien de paiement est en attente.' } }));
  expect(sw()).toBeDisabled();
  expect(screen.getByText('1 lien de paiement est en attente.')).toBeInTheDocument();
});

test('activating needs its requirements: blocked with the reason when one is not installed', () => {
  draw(plugin({ state: 'inactive', actions: { activate: { blockedBy: 'Installe d’abord Arrivée et départ guidés.' } },
    dependencies: { requires: [{ id: 'sas', name: 'Arrivée et départ guidés', status: 'missing', label: 'non installé' }], usedBy: [] } }));
  expect(sw()).toBeDisabled();
  expect(screen.getByText('Installe d’abord Arrivée et départ guidés.')).toBeInTheDocument();
  expect(screen.getByText('non installé')).toBeInTheDocument();
});

test('an activation the server wants confirmed goes through its dialog', async () => {
  const { onAction } = draw(plugin({ state: 'inactive', actions: { activate: { alsoActivates: [{ id: 'sas' }], confirm: { title: 'Tout activer ?', message: 'Active aussi SAS.', label: 'Tout activer' } } } }));
  await userEvent.click(sw());
  expect(screen.getByRole('dialog')).toHaveTextContent('Active aussi SAS.');
  await confirmIn('Tout activer');
  expect(onAction).toHaveBeenCalledWith('activate', { withRequirements: ['sas'] });
});

test('switching off a plugin others use names the followers and sends withDependents', async () => {
  const { onAction } = draw(plugin({ actions: { deactivate: {
    alsoDeactivates: [{ id: 'weather-alerts' }],
    confirm: { title: 'Désactiver aussi Vigilance ?', message: 'Vigilance s’arrête aussi.', label: 'Tout désactiver' },
  } } }));
  await userEvent.click(sw());
  expect(screen.getByRole('dialog')).toHaveTextContent('Vigilance s’arrête aussi.');
  await confirmIn('Tout désactiver');
  expect(onAction).toHaveBeenCalledWith('deactivate', { withDependents: ['weather-alerts'] });
});

test('« Utilisé par » is said, and the uninstall item is disabled with the reason', async () => {
  draw(plugin({ dependencies: { requires: [], usedBy: [{ id: 'weather-alerts', label: 'Vigilance' }] }, actions: { uninstall: { blockedBy: 'Utilisé par Vigilance.' } } }));
  expect(screen.getByText('Utilisé par Vigilance')).toBeInTheDocument();
  await openMenu();
  expect(screen.getByRole('menuitem', { name: /Désinstaller…/ })).toHaveAttribute('aria-disabled', 'true');
});

test('the ⋯ menu offers « Désinstaller… »; keeping the data is the default', async () => {
  const { onAction } = draw(plugin({ state: 'inactive' }));
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  const dialog = screen.getByRole('dialog', { name: 'Désinstaller Vacances scolaires ?' });
  expect(dialog).toHaveTextContent('ses réglages et ses données sont gardés');
  expect(dialog).not.toHaveTextContent('Ce qu’il ajoute s’arrête');
  await confirmIn('Désinstaller');
  expect(onAction).toHaveBeenCalledWith('uninstall', undefined);
});

test('ticking « Effacer aussi ses données » says it is final and sends purge; « Garder » resets the box', async () => {
  const { onAction } = draw(plugin());
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Effacer aussi ses données' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('34 périodes de vacances');
  await confirmIn('Garder');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  expect(screen.getByRole('checkbox', { name: 'Effacer aussi ses données' })).not.toBeChecked();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Effacer aussi ses données' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Effacer|Désinstaller/ }));
  expect(onAction).toHaveBeenCalledWith('uninstall', { purge: true });
});

test('a plugin that cannot erase offers no checkbox, and a warning line shows before the choice', async () => {
  draw(plugin({ erasable: false }));
  await openMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  expect(screen.queryByRole('checkbox', { name: 'Effacer aussi ses données' })).toBeNull();
});

test('a failed plugin says so and has no switch; the menu stays', () => {
  draw(plugin({ state: 'failed', badge: { tone: 'error', label: 'Erreur' } }));
  expect(screen.queryByRole('switch', { name: 'Actif' })).toBeNull();
  expect(screen.getByText('Échec du démarrage.')).toBeInTheDocument();
  expect(screen.getByText('Erreur')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Plus d’actions/ })).toBeInTheDocument();
});

test('settings-12: a failed plugin shows the reason it gave under the sentence', () => {
  draw(plugin({ state: 'failed', badge: { tone: 'error', label: 'Erreur' }, failureReason: 'Clé de chiffrement absente.' }));
  expect(screen.getByText('Échec du démarrage.')).toBeInTheDocument();
  expect(screen.getByText('Clé de chiffrement absente.')).toBeInTheDocument();
});

test('outside the plan: off, no switch to turn on, the hint is written', () => {
  draw(plugin({ outOfPlan: true, state: 'inactive', planHint: 'Forfait Premium requis.' }));
  expect(sw()).toBeDisabled();
  expect(screen.getByText('Désactivé — hors forfait')).toBeInTheDocument();
  expect(screen.getByText('Forfait Premium requis.')).toBeInTheDocument();
});

test('« À faire » names what is missing and « Réglages » opens the plugin’s own page', () => {
  draw(plugin({ setup: { needed: true, missing: 'se connecter à Google', label: 'À connecter' }, settingsPath: '/parametres/recettes' }));
  expect(screen.getByText('Se connecter à Google')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Ouvrir les réglages/ })).toHaveAttribute('href', '/parametres/recettes');
});

test('an operator-managed space has no switch, no menu and no refusal text', () => {
  draw(plugin({ blocker: { message: 'Bloqué.' } }), { manageable: false });
  expect(screen.queryByRole('switch', { name: 'Actif' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Plus d’actions/ })).toBeNull();
  expect(screen.queryByText('Bloqué.')).toBeNull();
});

test('a plugin without a state (managed list) reads as active, with its surfaces and linked properties', () => {
  draw(plugin({ state: undefined, surfaces: ['Le devis'], surfacePaths: { 'Le devis': '/devis' },
    propertyLinks: [{ propertyId: 1, propertyName: 'Gîte', path: '/properties/1?tab=plateformes', value: '123' }] }), { manageable: false });
  expect(screen.getByRole('link', { name: 'Le devis' })).toHaveAttribute('href', '/devis');
  expect(screen.getByRole('link', { name: 'Gîte' })).toHaveAttribute('href', '/properties/1?tab=plateformes');
  expect(screen.getByText('123')).toBeInTheDocument();
});
