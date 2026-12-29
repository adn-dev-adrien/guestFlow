// specs/plugins/plugins-list-detail.md rules 5 and 9 (replacing integrations-tab-per-plugin.md rules 9-11) — the plugin pages draw the
// `settings.integrations` contributions, mount a page at its first opening and keep it, keep a draft across a switch, and
// the one Save of the bar runs every modified plugin in order, stopping on the first refusal, which opens that page.
import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from './jsdomDesktopTheme';

const toast = { showSuccess: vi.fn(), showError: vi.fn() };
let SECTIONS = [];
vi.mock('../../plugins/sdk/useSlot', () => ({ __esModule: true, useSlot: () => SECTIONS }));
vi.mock('../../components/DialogProvider', () => ({ __esModule: true, useToast: () => toast, useAppDialogs: () => ({ confirm: vi.fn(), alert: vi.fn() }) }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], pluginsManageable: true }, refresh: vi.fn() }) }));
vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn(), getPluginsStatus: vi.fn() } }));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSettings: vi.fn() } }));

import { pluginsApi } from '../../services/pluginsApi';
import { settingsApi } from '../../services/settingsApi';
import PluginsPage from '../PluginsPage';

const mounts = {};
const saves = {};

function section(name, { refuse = false } = {}) {
  return forwardRef(function Section({ onDirtyChange }, ref) {
    const [value, setValue] = useState('');
    useEffect(() => { mounts[name] = (mounts[name] || 0) + 1; }, []);
    useEffect(() => { onDirtyChange(value !== ''); }, [value, onDirtyChange]);
    useImperativeHandle(ref, () => ({
      async save() {
        if (refuse) throw new Error(`${name} refusé`);
        saves[name] = value;
        setValue('');
      },
      reset: () => setValue(''),
    }));
    return <input aria-label={name} value={value} onChange={(e) => setValue(e.target.value)} />;
  });
}

const contribution = (pluginId, key, order, extra = {}) => ({ pluginId, key, order, Component: section(key, extra) });
const listed = (id, name, setup = { needed: false }) => ({
  id, name, description: name, icon: 'event', surfaces: [], requires: [], state: 'active', blocker: null, setup,
});

function Where() {
  return <output aria-label="adresse">{useLocation().pathname}</output>;
}

function draw(entry = '/parametres/plugins/website-booking') {
  render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/parametres/plugins/:pluginId?" element={<><PluginsPage /><Where /></>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

const address = () => screen.getByLabelText('adresse').textContent;
const rowOf = (name) => screen.getByRole('link', { name: new RegExp(name) });
// specs/plugins/plugin-updates-signalled.md rule 9: one plugin per page, back to the tiles to open another.
const back = () => userEvent.click(screen.getByRole('button', { name: /Retour/ }));
const open = async (name) => { if (!screen.queryByRole('link', { name: new RegExp(name) })) await back(); await userEvent.click(rowOf(name)); };

beforeEach(() => {
  Object.keys(mounts).forEach((k) => { delete mounts[k]; });
  Object.keys(saves).forEach((k) => { delete saves[k]; });
  toast.showSuccess.mockClear();
  toast.showError.mockClear();
  settingsApi.getSettings.mockResolvedValue({});
  pluginsApi.getPluginsStatus.mockResolvedValue({ registry: { configured: false }, updates: 0, banner: null });
  pluginsApi.getPlugins.mockResolvedValue([
    listed('website-booking', 'Site internet'),
    listed('neat', 'Neat'),
    listed('gate-access', 'Portail'),
  ]);
  SECTIONS = [
    contribution('website-booking', 'website', 5),
    contribution('neat', 'neat', 20),
    contribution('gate-access', 'gate', 40),
    contribution('gate-access', 'gate-keys', 45),
  ];
});

test('a plugin page draws all the sections of its plugin, and none of the others', async () => {
  draw('/parametres/plugins/gate-access');
  const page = await screen.findByRole('region', { name: 'Portail' });
  expect(within(page).getByLabelText('gate')).toBeInTheDocument();
  expect(within(page).getByLabelText('gate-keys')).toBeInTheDocument();
  expect(screen.queryByLabelText('website')).toBeNull();
});

test('a page mounts at the first opening of its plugin, then stays mounted', async () => {
  draw();
  await screen.findByLabelText('website');
  expect(mounts.neat).toBeUndefined();
  await open('Neat');
  await screen.findByLabelText('neat');
  await open('Site internet');
  await open('Neat');
  expect(mounts.neat).toBe(1);
});

test('a draft survives the switch of plugin and its row says « modifié »', async () => {
  draw('/parametres/plugins/neat');
  await userEvent.type(await screen.findByLabelText('neat'), '4,5');
  await back();
  expect(within(rowOf('Neat')).getByLabelText('modifié')).toBeInTheDocument();
  await open('Neat');
  expect(screen.getByLabelText('neat')).toHaveValue('4,5');
});

test('Save runs every modified plugin in order and stops on the first refusal, which opens its page', async () => {
  SECTIONS = [
    contribution('website-booking', 'website', 5),
    contribution('neat', 'neat', 20, { refuse: true }),
    contribution('gate-access', 'gate', 40),
  ];
  draw();
  await userEvent.type(await screen.findByLabelText('website'), 'https://exemple.fr');
  await open('Neat');
  await userEvent.type(await screen.findByLabelText('neat'), 'x');
  await open('Portail');
  await userEvent.type(await screen.findByLabelText('gate'), 'y');

  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

  await waitFor(() => expect(address()).toBe('/parametres/plugins/neat'));
  await back();
  expect(within(rowOf('Neat')).getByLabelText('refusé')).toBeInTheDocument();
  expect(saves).toEqual({ website: 'https://exemple.fr' });
  expect(screen.getByLabelText('gate', { selector: 'input' })).toHaveValue('y');
  expect(toast.showError).toHaveBeenCalledWith('neat refusé');
});

test('Cancel resets every plugin page', async () => {
  draw('/parametres/plugins/neat');
  await userEvent.type(await screen.findByLabelText('neat'), 'x');
  await open('Site internet');
  await userEvent.type(await screen.findByLabelText('website'), 'y');
  await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(screen.getByLabelText('website')).toHaveValue('');
  expect(screen.getByLabelText('neat', { selector: 'input' })).toHaveValue('');
});

test('a modified plugin shows « modifié » in place of its state dot', async () => {
  pluginsApi.getPlugins.mockResolvedValue([listed('website-booking', 'Site internet'), listed('neat', 'Neat', { needed: true, label: 'À configurer' })]);
  draw('/parametres/plugins/neat');
  await userEvent.type(await screen.findByLabelText('neat'), 'z');
  await back();
  expect(within(rowOf('Neat')).getByLabelText('modifié')).toBeInTheDocument();
});

test('a plugin switched off during the session takes its draft with it: the page stops being modified', async () => {
  const tree = () => (
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={['/parametres/plugins/neat']}>
        <Routes><Route path="/parametres/plugins/:pluginId?" element={<PluginsPage />} /></Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
  const { rerender } = render(tree());
  await userEvent.type(await screen.findByLabelText('neat'), 'x');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  SECTIONS = SECTIONS.filter((s) => s.pluginId !== 'neat');
  rerender(tree());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled());
  expect(screen.queryByLabelText('neat')).toBeNull();
});
