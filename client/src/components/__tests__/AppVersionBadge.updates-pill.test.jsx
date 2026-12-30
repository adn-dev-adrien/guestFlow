// specs/plugins/plugin-updates-signalled.md rules 1, 2, 7: one pill counts every update, worded by the server, and
// opens the panel; a non-administrator makes no call.
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DialogProvider from '../DialogProvider';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getUpdates: vi.fn(), getSystemVersion: vi.fn() } }));
vi.mock('../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPlugins: vi.fn() } }));
let roles = ['admin'];
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { id: 1, roles }, refresh: vi.fn() }) }));

import { settingsApi } from '../../services/settingsApi';
import AppVersionBadge from '../AppVersionBadge';
import { DATA_CHANGED_EVENT } from '../../constants/appEvents';

const draw = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><DialogProvider><AppVersionBadge /></DialogProvider></ThemeProvider></MemoryRouter>,
);
const settle = () => act(() => settingsApi.getUpdates.mock.results.at(-1).value);

beforeEach(() => {
  roles = ['admin'];
  settingsApi.getUpdates.mockReset();
  settingsApi.getSystemVersion.mockReset().mockResolvedValue({ updateAvailable: false });
});

test('rule 1: no pill at 0', async () => {
  settingsApi.getUpdates.mockResolvedValue({ count: 0, title: '', items: [] });
  draw();
  await settle();
  expect(screen.queryByRole('button')).toBeNull();
});

test.each([[1, '1 mise à jour'], [3, '3 mises à jour']])('rules 1, 7: the pill counts %i and carries the server’s words', async (count, title) => {
  settingsApi.getUpdates.mockResolvedValue({ count, title, items: [] });
  draw();
  expect(await screen.findByRole('button', { name: title })).toHaveTextContent(String(count));
});

test('rule 1: the pill is read again after a write', async () => {
  settingsApi.getUpdates.mockResolvedValue({ count: 0, title: '', items: [] });
  draw();
  await settle();
  settingsApi.getUpdates.mockResolvedValue({ count: 1, title: '1 mise à jour', items: [] });
  act(() => { window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT)); });
  expect(await screen.findByRole('button', { name: '1 mise à jour' })).toBeInTheDocument();
});

test('rule 2: the pill opens the panel', async () => {
  settingsApi.getUpdates.mockResolvedValue({ count: 1, title: '1 mise à jour', items: [] });
  draw();
  await userEvent.click(await screen.findByRole('button', { name: '1 mise à jour' }));
  expect(await screen.findByRole('dialog', { name: 'Mises à jour' })).toBeInTheDocument();
});

test('rule 1: a non-administrator sees nothing and makes no call', () => {
  roles = ['reception'];
  const { container } = draw();
  expect(container.querySelector('button')).toBeNull();
  expect(settingsApi.getUpdates).not.toHaveBeenCalled();
});
