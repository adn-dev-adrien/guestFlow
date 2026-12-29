// specs/plugins/plugin-updates-signalled.md rules 2, 3, 10, 14: one line per component, one action at a time, a refusal
// on its line, « Mettre à jour les plugins », the draft asked before a restart.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../DialogProvider';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSystemVersion: vi.fn(), getRuntimeVersion: vi.fn(), startUpdate: vi.fn() } }));
vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn(), updatePlugin: vi.fn(), updateAllPlugins: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { id: 1, roles: ['admin'] }, refresh: vi.fn() }) }));

import { settingsApi } from '../../services/settingsApi';
import { pluginsApi } from '../../services/pluginsApi';
import UpdatesPanel from '../UpdatesPanel';

const item = (kind, id, name, from, to, extra = {}) => ({ kind, id, name, from, to, notes: [], url: null, hint: null, ...extra });
const UPDATES = {
  count: 4, title: '4 mises à jour', pluginCount: 2, canUpdateAll: true,
  items: [
    item('core', 'guestflow', 'GuestFlow', '4.42.0', '4.43.0'),
    item('plugin', 'airbnb-intake', 'Saisie Airbnb', '1.8.0', '1.8.1', { notes: [{ version: '1.8.1', lines: ['Le mail est reconnu.'] }] }),
    item('plugin', 'linen', 'Linge et blanchisserie', '1.6.0', '1.6.1'),
    item('connector', 'wordpress', 'Connecteur du site', '1.44.0', '1.45.0', { url: 'https://example.test/wp-admin/plugins.php' }),
  ],
};

function draw(updates = UPDATES) {
  const onReload = vi.fn();
  const onClose = vi.fn();
  const reload = vi.fn().mockResolvedValue();
  const panel = (open) => (
    <MemoryRouter><ThemeProvider theme={theme}><DialogProvider>
      <UpdatesPanel open={open} onClose={onClose} updates={updates} reload={reload} onReload={onReload} pollMs={5} />
    </DialogProvider></ThemeProvider></MemoryRouter>
  );
  const { rerender } = render(panel(true));
  return { onReload, onClose, reload, setOpen: (open) => rerender(panel(open)) };
}
const click = (name) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  sessionStorage.clear();
  [...Object.values(settingsApi), ...Object.values(pluginsApi)].forEach((fn) => fn.mockReset());
  settingsApi.getSystemVersion.mockResolvedValue({ updateAvailable: true, latest: '4.43.0', versions: [], selfUpdateSupported: true });
  settingsApi.getRuntimeVersion.mockResolvedValue({ startedAt: 'boot-1' });
});

test('rule 2: a line per component in the server’s order, « x → y », notes unfolding in place', async () => {
  draw();
  expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent))
    .toEqual(['GuestFlow', 'Saisie Airbnb', 'Linge et blanchisserie', 'Connecteur du site']);
  expect(screen.getByText('1.8.0 → 1.8.1')).toBeInTheDocument();
  expect(screen.queryByText('Le mail est reconnu.')).toBeNull();
  await click('Nouveautés : Saisie Airbnb');
  expect(screen.getByText('Le mail est reconnu.')).toBeInTheDocument();
});

test('rule 3: GuestFlow opens its dialog, the connector is a link to WordPress', async () => {
  draw();
  expect(screen.getByRole('link', { name: 'Ouvrir WordPress' })).toHaveAttribute('target', '_blank');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Voir et installer' })).toBeEnabled());
  await click('Voir et installer');
  expect(await screen.findByText('Mise à jour vers GuestFlow 4.43.0')).toBeInTheDocument();
  // Nothing installs before the notes were seen and the choice made.
  expect(settingsApi.startUpdate).not.toHaveBeenCalled();
  await click('Installer maintenant');
  expect(settingsApi.startUpdate).toHaveBeenCalledWith('4.43.0');
});

test('rule 3: GuestFlow’s dialog offers the version read when the panel opens, and its refusal is said on its line', async () => {
  const { setOpen } = draw();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Voir et installer' })).toBeEnabled());
  settingsApi.getSystemVersion.mockResolvedValue({ updateAvailable: true, latest: '4.44.0', versions: [], selfUpdateSupported: true });
  setOpen(false);
  setOpen(true);
  await waitFor(() => expect(settingsApi.getSystemVersion.mock.results.length).toBeGreaterThan(2));
  await click('Voir et installer');
  expect(await screen.findByText('Mise à jour vers GuestFlow 4.44.0')).toBeInTheDocument();
  settingsApi.startUpdate.mockRejectedValue(new Error('Espace disque insuffisant.'));
  await click('Installer maintenant');
  const line = (await screen.findByText('Espace disque insuffisant.')).closest('li');
  expect(line).toHaveTextContent('GuestFlow');
});

test('rule 14: without a site address the connector’s line says where to install', () => {
  draw({ ...UPDATES, items: [item('connector', 'wordpress', 'Connecteur du site', '1.44.0', '1.45.0', { hint: 'À installer depuis WordPress › Extensions' })] });
  expect(screen.getByText('À installer depuis WordPress › Extensions')).toBeInTheDocument();
  expect(screen.queryByRole('link')).toBeNull();
});

test('rule 3: one action at a time, a refusal on its line', async () => {
  let refuse;
  pluginsApi.updatePlugin.mockReturnValue(new Promise((_, reject) => { refuse = reject; }));
  const { reload } = draw();
  await click('Mettre à jour Saisie Airbnb');
  expect(screen.getByRole('button', { name: 'Mettre à jour Linge et blanchisserie' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Mettre à jour les plugins' })).toBeDisabled();
  refuse(new Error('Version déjà installée.'));
  const line = (await screen.findByRole('alert')).closest('li');
  expect(line).toHaveTextContent('Saisie Airbnb');
  expect(line).toHaveTextContent('Version déjà installée.');
  expect(screen.getByRole('button', { name: 'Mettre à jour Linge et blanchisserie' })).toBeEnabled();
  expect(reload).toHaveBeenCalled();
});

test('rules 3, 10: « Mettre à jour les plugins » restarts once, keeps what was asked, then reloads', async () => {
  pluginsApi.updateAllPlugins.mockResolvedValue({ restarting: true });
  const { onReload, onClose } = draw();
  await click('Mettre à jour les plugins');
  expect(await screen.findByText('Redémarrage en cours')).toBeInTheDocument();
  // An open panel would cover the restart screen and take a second click.
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  settingsApi.getRuntimeVersion.mockResolvedValue({ startedAt: 'boot-2' });
  await waitFor(() => expect(onReload).toHaveBeenCalled());
  expect(JSON.parse(sessionStorage.getItem('guestflow:plugins-updated')).map((t) => `${t.id} ${t.version}`))
    .toEqual(['airbnb-intake 1.8.1', 'linen 1.6.1']);
});

test('rule 3: below two plugins there is no button for all', () => {
  draw({ ...UPDATES, canUpdateAll: false, items: [UPDATES.items[1]] });
  expect(screen.queryByRole('button', { name: 'Mettre à jour les plugins' })).toBeNull();
});

test('rule 10: a page with an unsaved draft asks before the restart', async () => {
  const warn = (e) => e.preventDefault();
  window.addEventListener('beforeunload', warn);
  pluginsApi.updatePlugin.mockResolvedValue({ restarting: true });
  draw();
  await click('Mettre à jour Saisie Airbnb');
  const ask = await screen.findByRole('dialog', { name: 'Modifications non enregistrées' });
  await userEvent.click(within(ask).getByRole('button', { name: 'Annuler' }));
  expect(pluginsApi.updatePlugin).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Modifications non enregistrées' })).toBeNull());
  await userEvent.click(await screen.findByRole('button', { name: 'Mettre à jour Saisie Airbnb' }));
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Modifications non enregistrées' })).getByRole('button', { name: 'Mettre à jour' }));
  await waitFor(() => expect(pluginsApi.updatePlugin).toHaveBeenCalledWith('airbnb-intake'));
  window.removeEventListener('beforeunload', warn);
});
