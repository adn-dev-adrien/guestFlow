// server-test-isolation.md rule 11 — a « nothing shown » check first waits for the answer that could show it.
/**
 * AppVersionFooter — the installed version at the foot of the drawer (specs/planning/shell-and-home-day-first.md
 * rule 16). The top bar's pill is covered by AppVersionBadge.updates-pill.test.jsx.
 */

import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSystemVersion: vi.fn() } }));

let currentUser = { id: 1, roles: ['admin'] };
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: currentUser }),
}));

import { settingsApi } from '../../services/settingsApi';
import { AppVersionFooter } from '../AppVersionBadge';

beforeEach(() => {
  currentUser = { id: 1, roles: ['admin'] };
  settingsApi.getSystemVersion.mockReset();
});

test('specs/planning/shell-and-home-day-first.md rule 16: the drawer foot shows the installed version, not a build identifier', async () => {
  settingsApi.getSystemVersion.mockResolvedValue({ current: '1.0.0' });
  render(<AppVersionFooter />);
  expect(await screen.findByText('GuestFlow v1.0.0')).toBeInTheDocument();
});

test('stays silent for a non-admin — and never even calls the admin endpoint', async () => {
  currentUser = { id: 2, roles: ['reception'] };
  const { container } = render(<AppVersionFooter />);
  await waitFor(() => expect(container.firstChild).toBeNull());
  expect(settingsApi.getSystemVersion).not.toHaveBeenCalled();
});

test('renders nothing rather than an error when the version cannot be read', async () => {
  settingsApi.getSystemVersion.mockRejectedValue(new Error('boom'));
  const { container } = render(<AppVersionFooter />);
  await waitFor(() => expect(container.firstChild).toBeNull());
});
