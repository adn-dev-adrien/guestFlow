/**
 * SettingsSystemUpdateSection — the badge of an unacknowledged failed update
 * (specs/hosting/self-update-and-releases.md rule 30c).
 */
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSystemVersion: vi.fn(), checkSystemVersion: vi.fn(), startUpdate: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));

import { settingsApi } from '../../services/settingsApi';
import SettingsSystemUpdateSection from '../SettingsSystemUpdateSection';

const base = {
  current: '4.10.1', latest: '4.10.1', updateAvailable: false, versions: [], versionsTruncated: false,
  lastCheckAt: null, dismissedVersion: null, selfUpdateSupported: true, updateInProgress: false, history: [],
};

test('an unacknowledged failure replaces « À jour » with « Dernière mise à jour annulée »', async () => {
  settingsApi.getSystemVersion.mockResolvedValue({ ...base, lastFailure: { from: '4.10.1', to: '4.11.0', title: 'Mise à jour 4.11.0 annulée', detail: '', logTail: [] } });
  render(<SettingsSystemUpdateSection />);
  expect(await screen.findByText('Dernière mise à jour annulée')).toBeInTheDocument();
  expect(screen.queryByText('À jour')).not.toBeInTheDocument();
});

test('no failure keeps « À jour »', async () => {
  settingsApi.getSystemVersion.mockResolvedValue({ ...base, lastFailure: null });
  render(<SettingsSystemUpdateSection />);
  expect(await screen.findByText('À jour')).toBeInTheDocument();
});
