/**
 * specs/settings/settings-rationalization.md rule 39 — an active account has no one-click toggle: it is
 * deactivated through the confirmation dialog only; the toggle remains as « Réactiver » on an inactive one.
 */
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { listUsers: vi.fn(), updateSelf: vi.fn(), getMyEmailStatus: vi.fn(), deleteUser: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: { id: 1, email: 'adrien@example.com', roles: ['admin'] }, changePassword: vi.fn(), refresh: vi.fn() }),
}));

import { settingsApi } from '../../services/settingsApi';
import UserManagementPage from '../UserManagementPage';

const base = { roles: ['accountant'], firstName: 'Léa', lastName: 'Martin', lastLoginAt: null };
beforeEach(() => {
  settingsApi.getMyEmailStatus.mockResolvedValue({ myEmail: null, defaultStillUsed: false });
  settingsApi.deleteUser.mockResolvedValue({});
});

test('rule 39 — deactivating an active account needs the dialog confirmation', async () => {
  settingsApi.listUsers.mockResolvedValue({ users: [{ ...base, id: 2, email: 'compta@example.com', isActive: true }] });
  render(<MemoryRouter><DialogProvider><UserManagementPage /></DialogProvider></MemoryRouter>);
  const row = (await screen.findAllByText(/compta@example\.com/))[0].closest('tr, .MuiCard-root');
  expect(within(row).queryByRole('button', { name: 'Désactiver' })).toBeNull();
  expect(within(row).queryByRole('button', { name: 'Réactiver' })).toBeNull();
  fireEvent.click(within(row).getByRole('button', { name: "Supprimer l'utilisateur" }));
  expect(settingsApi.deleteUser).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Désactiver' }));
  await waitFor(() => expect(settingsApi.deleteUser).toHaveBeenCalledWith(2, { hard: false }));
});

test('rule 39 — an inactive account keeps « Réactiver »', async () => {
  settingsApi.listUsers.mockResolvedValue({ users: [{ ...base, id: 3, email: 'off@example.com', isActive: false }] });
  render(<MemoryRouter><DialogProvider><UserManagementPage /></DialogProvider></MemoryRouter>);
  const row = (await screen.findAllByText(/off@example\.com/))[0].closest('tr, .MuiCard-root');
  expect(within(row).getByRole('button', { name: 'Réactiver' })).toBeInTheDocument();
});
