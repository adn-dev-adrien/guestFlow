// specs/plugins/plugins-phase-0-foundation.md rule 33 — after an uninstall the page says so in a toast, whose
// « Voir » opens « Disponibles » on that plugin; a refusal shows no toast.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn(), uninstallPlugin: vi.fn(), getPluginsStatus: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: vi.fn() }));

import { pluginsApi } from '../../services/pluginsApi';
import { useAuth } from '../../hooks/useAuth';
import PluginsPage from '../PluginsPage';

const api = { ...pluginsApi };

const plugin = (id, name, state) => ({
  id, name, description: `${name} — description`, icon: 'laundry', surfaces: [`Surface de ${name}`],
  requires: [], state, blocker: null,
});
const INSTALLED = [plugin('linen', 'Linge et blanchisserie', 'active'), plugin('sas', 'Arrivée et départ guidés', 'available')];
const AFTER = [plugin('linen', 'Linge et blanchisserie', 'available'), plugin('sas', 'Arrivée et départ guidés', 'available')];

function renderPage() {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <DialogProvider><PluginsPage /></DialogProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

async function uninstallLinen() {
  await userEvent.click(await screen.findByRole('button', { name: /Plus d’actions/ }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désinstaller…' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désinstaller' }));
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.getPluginsStatus.mockResolvedValue({ mode: 'sources', registry: { configured: false }, updates: 0, banner: null });
  useAuth.mockReturnValue({ user: { roles: ['admin'], enabledPlugins: [] }, refresh: vi.fn().mockResolvedValue(undefined) });
  Element.prototype.scrollIntoView = vi.fn();
});

test('rule 33: after a successful uninstall the toast says so, and « Voir » opens Disponibles on that plugin', async () => {
  api.getPlugins.mockResolvedValueOnce(INSTALLED).mockResolvedValue(AFTER);
  api.uninstallPlugin.mockResolvedValue({});
  renderPage();
  await uninstallLinen();
  expect(await screen.findByText('Linge et blanchisserie désinstallé. Il reste disponible dans Disponibles.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Voir' }));
  expect(screen.getByRole('tab', { name: /^Disponibles/ })).toHaveAttribute('aria-selected', 'true');
  expect(within(screen.getByText('Linge et blanchisserie').closest('.MuiCard-root')).getByRole('button', { name: 'Installer' })).toBeTruthy();
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
});

test('rule 33: a refused uninstall shows no toast', async () => {
  api.getPlugins.mockResolvedValue(INSTALLED);
  api.uninstallPlugin.mockRejectedValue(new Error('Utilisé par un autre plugin.'));
  renderPage();
  await uninstallLinen();
  expect(await screen.findByRole('alert')).toHaveTextContent('Utilisé par un autre plugin.');
  expect(screen.queryByText(/désinstallé/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Voir' })).toBeNull();
});

test('rule 33: « Voir » clears a search that would hide the plugin in Disponibles', async () => {
  api.getPlugins.mockResolvedValueOnce(INSTALLED).mockResolvedValue(AFTER);
  api.uninstallPlugin.mockResolvedValue({});
  renderPage();
  await userEvent.type(await screen.findByPlaceholderText('Chercher un plugin…'), 'linge');
  await uninstallLinen();
  await screen.findByText('Linge et blanchisserie désinstallé. Il reste disponible dans Disponibles.');
  await userEvent.type(screen.getByPlaceholderText('Chercher un plugin…'), 'zzz');
  await userEvent.click(screen.getByRole('button', { name: 'Voir' }));
  expect(screen.getByPlaceholderText('Chercher un plugin…')).toHaveValue('');
  expect(screen.getByText('Linge et blanchisserie')).toBeInTheDocument();
});
