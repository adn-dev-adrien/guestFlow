/**
 * UpdateFailedAlert — the failed / rolled-back update card of the home
 * (specs/hosting/self-update-and-releases.md rule 30c).
 */
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSystemVersion: vi.fn(), startUpdate: vi.fn(), acknowledgeUpdateFailure: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));

import { settingsApi } from '../../services/settingsApi';
import UpdateFailedAlert from '../UpdateFailedAlert';

const ATTENTION = {
  key: 'update-failed', severity: 'urgent', count: 1,
  title: 'Mise à jour 4.11.0 annulée',
  detail: 'La nouvelle version n’a pas répondu dans le délai imparti. La 4.10.1 a repris ; rien n’est perdu.',
};

function versionInfo(overrides = {}) {
  return {
    current: '4.10.1', latest: '4.11.0', updateAvailable: true, versions: [], versionsTruncated: false,
    selfUpdateSupported: true, updateInProgress: false, history: [], dismissedVersion: null,
    // date-literal-ok: a display stamp of the failed run, never compared with today
    lastFailure: { from: '4.10.1', to: '4.11.0', at: '2026-11-30T10:00:00Z', title: ATTENTION.title, detail: ATTENTION.detail, retryLabel: 'Réessayer la 4.11.0', logTail: ['verification FAILED', 'rolling back'] },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  settingsApi.getSystemVersion.mockResolvedValue(versionInfo());
  settingsApi.acknowledgeUpdateFailure.mockResolvedValue({ acknowledged: true });
});

test('renders the server wording and the three actions', async () => {
  render(<UpdateFailedAlert attention={ATTENTION} />);
  expect(screen.getByText(/La 4\.10\.1 a repris/)).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Voir le journal' })).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Réessayer la 4.11.0' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'J’ai compris' })).toBeInTheDocument();
});

test('« Voir le journal » unfolds the log tail inline and folds it back', async () => {
  render(<UpdateFailedAlert attention={ATTENTION} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Voir le journal' }));
  expect(screen.getByTestId('update-failed-log')).toHaveTextContent('verification FAILED');
  await userEvent.click(screen.getByRole('button', { name: 'Masquer le journal' }));
  expect(screen.queryByTestId('update-failed-log')).not.toBeInTheDocument();
});

test('« J’ai compris » acknowledges the failure then refreshes', async () => {
  render(<UpdateFailedAlert attention={ATTENTION} />);
  await userEvent.click(await screen.findByRole('button', { name: 'J’ai compris' }));
  await waitFor(() => expect(settingsApi.acknowledgeUpdateFailure).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(settingsApi.getSystemVersion).toHaveBeenCalledTimes(2));
});
