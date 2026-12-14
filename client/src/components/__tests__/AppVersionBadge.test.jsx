// server-test-isolation.md rule 11 — a « nothing shown » check first waits for the answer that could show it.
/**
 * AppVersionBadge — the update affordance of the top bar, and AppVersionFooter — the installed
 * version at the foot of the drawer since 2026-10-19 (specs/planning/shell-and-home-day-first.md rule 16).
 * specs/hosting/self-update-and-releases.md §3.C rules 17-20b + §6.5.
 */

import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSystemVersion: vi.fn(), startUpdate: vi.fn(), dismissUpdate: vi.fn() } }));

let currentUser = { id: 1, roles: ['admin'] };
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: currentUser }),
}));

import { settingsApi } from '../../services/settingsApi';
import AppVersionBadge, { AppVersionFooter } from '../AppVersionBadge';

const UPDATE_BUTTON = /est disponible/;

function versionInfo(overrides = {}) {
  return {
    current: '1.0.0',
    latest: '1.1.0',
    updateAvailable: true,
    publishedAt: '2026-08-20T10:00:00Z',
    versions: [{ version: '1.1.0', publishedAt: '2026-08-20T10:00:00Z', summary: [], notes: [{ title: 'Ajouts', items: ['Une nouveauté'] }] }],
    versionsTruncated: false,
    lastCheckAt: '2026-08-20T11:00:00Z',
    dismissedVersion: null,
    selfUpdateSupported: true,
    selfUpdateReason: null,
    updateInProgress: false,
    history: [],
    ...overrides,
  };
}

beforeEach(() => {
  currentUser = { id: 1, roles: ['admin'] };
  settingsApi.getSystemVersion.mockReset();
  settingsApi.startUpdate.mockReset();
});

test('specs/planning/shell-and-home-day-first.md rule 16: the drawer foot shows the installed version, not a build identifier', async () => {
  settingsApi.getSystemVersion.mockResolvedValue(versionInfo({ updateAvailable: false, latest: '1.0.0' }));
  render(<AppVersionFooter />);
  expect(await screen.findByText('GuestFlow v1.0.0')).toBeInTheDocument();
});

test('specs/planning/shell-and-home-day-first.md rule 16: up to date, the top bar shows nothing — the version left it', async () => {
  settingsApi.getSystemVersion.mockResolvedValue(versionInfo({ updateAvailable: false, latest: '1.0.0' }));
  const { container } = render(<AppVersionBadge />);
  await act(() => settingsApi.getSystemVersion.mock.results.at(-1).value);
  expect(container.firstChild).toBeNull();
  expect(screen.queryByText(/v1\.0\.0/)).not.toBeInTheDocument();
});

test('stays silent for a non-admin — and never even calls the admin endpoint', async () => {
  currentUser = { id: 2, roles: ['reception'] };
  const { container } = render(<><AppVersionBadge /><AppVersionFooter /></>);
  await waitFor(() => expect(container.firstChild).toBeNull());
  expect(settingsApi.getSystemVersion).not.toHaveBeenCalled();
});

test('renders nothing rather than an error when the version cannot be read', async () => {
  settingsApi.getSystemVersion.mockRejectedValue(new Error('boom'));
  const { container } = render(<AppVersionBadge />);
  await waitFor(() => expect(container.firstChild).toBeNull());
});

test('a published version adds a counted pill that opens the notes before anything installs', async () => {
  const user = userEvent.setup();
  settingsApi.getSystemVersion.mockResolvedValue(versionInfo());
  render(<AppVersionBadge />);

  const pill = await screen.findByRole('button', { name: UPDATE_BUTTON });
  // Sowel's header grammar: the offer is a tinted pill carrying a count, not a bare icon.
  expect(pill).toHaveTextContent('1');

  await user.click(pill);

  expect(await screen.findByText('Mise à jour vers GuestFlow 1.1.0')).toBeInTheDocument();
  expect(screen.getByText('Une nouveauté')).toBeInTheDocument();
  expect(settingsApi.startUpdate).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: 'Installer maintenant' }));
  expect(settingsApi.startUpdate).toHaveBeenCalledWith('1.1.0');
});

test('postponing the dashboard alert does not take the way back with it', async () => {
  settingsApi.getSystemVersion.mockResolvedValue(versionInfo({ dismissedVersion: '1.1.0' }));
  render(<AppVersionBadge />);
  expect(await screen.findByRole('button', { name: UPDATE_BUTTON })).toBeInTheDocument();
});

test('an update already running hides the pill — the overlay owns the screen', async () => {
  settingsApi.getSystemVersion.mockResolvedValue(versionInfo({ updateInProgress: true }));
  render(<><AppVersionBadge /><AppVersionFooter /></>);
  await screen.findByText('GuestFlow v1.0.0');
  expect(screen.queryByRole('button', { name: UPDATE_BUTTON })).not.toBeInTheDocument();
});
