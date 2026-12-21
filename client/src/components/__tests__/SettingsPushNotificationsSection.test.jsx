import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import SettingsPushNotificationsSection from '../SettingsPushNotificationsSection';
import { emailsApi } from '../../services/emailsApi';
import * as push from '../../push/registerPush';

// specs/guest-app/pwa-push-notifications.md §6 — per-user push prefs + per-device enable/disable.

vi.mock('../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getPushPreferences: vi.fn(() => Promise.resolve({
      newReservation: true, arrivals: true, departures: true, breakfast: true,
      channels: [
        { key: 'newReservation', label: 'Nouvelle réservation' }, { key: 'arrivals', label: 'Arrivées' },
        { key: 'departures', label: 'Départs' }, { key: 'breakfast', label: 'Petit déjeuner' },
      ],
    })),
    updatePushPreferences: vi.fn(() => Promise.resolve({})),
    getPushPublicKey: vi.fn(() => Promise.resolve({ publicKey: 'k', configured: true })),
    sendPushTest: vi.fn(() => Promise.resolve({ sent: 1 })),
  },
}));

vi.mock('../../push/registerPush', () => ({
  pushSupported: vi.fn(),
  getPushState: vi.fn(),
  enablePush: vi.fn(() => Promise.resolve(true)),
  disablePush: vi.fn(() => Promise.resolve(true)),
}));

beforeEach(() => {
  vi.clearAllMocks();
  push.getPushState.mockResolvedValue({ enabled: false, permission: 'default' });
});

test('unsupported browser → info message, no enable button', async () => {
  push.pushSupported.mockReturnValue(false);
  render(<SettingsPushNotificationsSection />);
  expect(await screen.findByText(/ne supporte pas les notifications push/i)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Activer les notifications/i })).not.toBeInTheDocument();
});

test('supported + not enabled → « Activer » button calls enablePush', async () => {
  push.pushSupported.mockReturnValue(true);
  render(<SettingsPushNotificationsSection />);
  const btn = await screen.findByRole('button', { name: /Activer les notifications sur cet appareil/i });
  fireEvent.click(btn);
  await waitFor(() => expect(push.enablePush).toHaveBeenCalledTimes(1));
});

test('test button is always present, disabled until push is enabled, and matches the mail-test format', async () => {
  push.pushSupported.mockReturnValue(true);
  render(<SettingsPushNotificationsSection />);
  // Present even when not enabled (mirrors « Envoyer un e-mail de test », which is shown-but-disabled).
  const testBtn = await screen.findByRole('button', { name: /Envoyer une notification de test/i });
  expect(testBtn).toBeDisabled();
});

test('test button is enabled when push is on and triggers the push test', async () => {
  push.pushSupported.mockReturnValue(true);
  push.getPushState.mockResolvedValue({ enabled: true, permission: 'granted' });
  render(<SettingsPushNotificationsSection />);
  const testBtn = await screen.findByRole('button', { name: /Envoyer une notification de test/i });
  expect(testBtn).toBeEnabled();
  fireEvent.click(testBtn);
  await waitFor(() => expect(emailsApi.sendPushTest).toHaveBeenCalledTimes(1));
});

test('supported + enabled → shows « Désactiver » + the 4 preference switches; toggling persists', async () => {
  push.pushSupported.mockReturnValue(true);
  push.getPushState.mockResolvedValue({ enabled: true, permission: 'granted' });
  render(<SettingsPushNotificationsSection />);
  expect(await screen.findByRole('button', { name: 'Désactiver' })).toBeInTheDocument();
  expect(screen.getByLabelText('Nouvelle réservation')).toBeChecked();
  expect(screen.getByLabelText('Arrivées')).toBeChecked();
  expect(screen.getByLabelText('Départs')).toBeChecked();
  // Breakfast serving-time push (specs/sas/sas-breakfast-bread-and-push.md rule 6) — default ON.
  expect(screen.getByLabelText('Petit déjeuner')).toBeChecked();

  fireEvent.click(screen.getByLabelText('Arrivées'));
  await waitFor(() => expect(emailsApi.updatePushPreferences).toHaveBeenCalledWith({ arrivals: false }));
  fireEvent.click(screen.getByLabelText('Petit déjeuner'));
  await waitFor(() => expect(emailsApi.updatePushPreferences).toHaveBeenCalledWith({ breakfast: false }));
});
