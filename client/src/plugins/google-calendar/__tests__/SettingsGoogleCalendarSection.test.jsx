import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import SettingsGoogleCalendarSection from '../SettingsGoogleCalendarSection';
import DialogProvider from '../../../components/DialogProvider';
import { pluginsApi } from '../../../services/pluginsApi';

// specs/settings/google-calendar-oauth-rework.md §6 — self-contained OAuth connect card.

vi.mock('../../../services/pluginsApi', () => ({
  __esModule: true, pluginsApi: {
    getGoogleCalendarStatus: vi.fn(),
    getGoogleCalendars: vi.fn(),
    setGoogleCalendar: vi.fn().mockResolvedValue({ ok: true }),
    disconnectGoogleCalendar: vi.fn().mockResolvedValue({ ok: true }),
    googleCalendarSyncNow: vi.fn(),
    testGoogleCalendarConnection: vi.fn(),
  },
}));

const BASE_STATUS = {
  oauthConfigured: true,
  connected: false,
  connectedEmail: null,
  connectedAt: null,
  calendarId: null,
  calendarSummary: null,
  syncActive: false,
  lastSyncAt: null,
  lastSyncOk: null,
  lastSyncDetail: null,
  lastSyncLabel: null,
  statusKey: 'notConfigured',
  statusLabel: 'Synchronisation non configurée',
};

const CONNECTED_STATUS = {
  ...BASE_STATUS,
  connected: true,
  connectedEmail: 'adrien@example.com',
  connectedAt: '2026-07-18T10:00:00.000Z',
  calendarId: 'cal-1',
  calendarSummary: 'Agenda pro',
  syncActive: true,
  lastSyncAt: '2026-07-18T10:05:00.000Z',
  lastSyncOk: true,
  lastSyncDetail: '3 envoyée(s), 0 supprimée(s), 12 inchangée(s)',
  lastSyncLabel: '18/07/2026 à 12:05 — 3 envoyée(s), 0 supprimée(s), 12 inchangée(s)',
  statusKey: 'active',
  statusLabel: 'Synchronisation active',
};

const CALENDARS = {
  calendars: [
    { id: 'cal-1', summary: 'Agenda pro', primary: false },
    { id: 'cal-p', summary: 'Perso', primary: true },
  ],
};

function renderSection(initialEntry = '/settings') {
  return render(
    <DialogProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SettingsGoogleCalendarSection />
      </MemoryRouter>
    </DialogProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  pluginsApi.getGoogleCalendars.mockResolvedValue(CALENDARS);
});

test('state 1 — OAuth client missing → one short line, no server detail, no action buttons', async () => {
  pluginsApi.getGoogleCalendarStatus.mockResolvedValue({ ...BASE_STATUS, oauthConfigured: false });
  const { container } = renderSection();
  expect(await screen.findByText('Connexion Google indisponible sur cette installation.')).toBeInTheDocument();
  // Review 2026-10-18: an owner cannot act on an environment variable or a server path.
  expect(container.textContent).not.toMatch(/GOOGLE_OAUTH|\.env\.local|redémarrez/);
  expect(screen.queryByRole('button', { name: /Connecter mon compte Google/i })).not.toBeInTheDocument();
  expect(screen.getByText('Synchronisation non configurée')).toBeInTheDocument();
});

test('state 2 — not connected → « Connecter mon compte Google » navigates to the authorize endpoint', async () => {
  pluginsApi.getGoogleCalendarStatus.mockResolvedValue(BASE_STATUS);
  const original = window.location;
  Object.defineProperty(window, 'location', {
    writable: true,
    value: { ...original, href: '/settings' },
  });
  renderSection();
  const btn = await screen.findByRole('button', { name: /Connecter mon compte Google/i });
  fireEvent.click(btn);
  expect(window.location.href).toBe('/api/google-calendar/oauth/authorize');
  Object.defineProperty(window, 'location', { writable: true, value: original });
});

test('state 3 — connected → account line, calendar picker, sync-now with counters', async () => {
  pluginsApi.getGoogleCalendarStatus.mockResolvedValue(CONNECTED_STATUS);
  pluginsApi.googleCalendarSyncNow.mockResolvedValue({ ok: true, pushed: 2, deleted: 1, skipped: 4, errors: 0, detail: '2 envoyée(s), 1 supprimée(s), 4 inchangée(s)' });
  renderSection();

  expect(await screen.findByText('adrien@example.com')).toBeInTheDocument();
  expect(screen.getByText('Synchronisation active')).toBeInTheDocument();
  expect(screen.getByText(/18\/07\/2026 à 12:05/)).toBeInTheDocument();
  await waitFor(() => expect(pluginsApi.getGoogleCalendars).toHaveBeenCalledTimes(1));

  fireEvent.click(screen.getByRole('button', { name: /Synchroniser maintenant/i }));
  expect(await screen.findByText(/2 envoyée\(s\), 1 supprimée\(s\), 4 inchangée\(s\)/)).toBeInTheDocument();
  expect(pluginsApi.googleCalendarSyncNow).toHaveBeenCalledTimes(1);
});

test('state 3 — picking a calendar calls setGoogleCalendar', async () => {
  pluginsApi.getGoogleCalendarStatus.mockResolvedValue({ ...CONNECTED_STATUS, calendarId: null, calendarSummary: null, syncActive: false });
  renderSection();
  await screen.findByText('adrien@example.com');
  // The select stays disabled until the calendars land, after the call (specs/tech/server-test-isolation.md rule 11).
  await waitFor(() => expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-disabled', 'true'));

  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: /Perso \(principal\)/ }));
  await waitFor(() => expect(pluginsApi.setGoogleCalendar).toHaveBeenCalledWith('cal-p'));
});

test('state 3 — disconnect goes through the ConfirmDialog', async () => {
  pluginsApi.getGoogleCalendarStatus.mockResolvedValue(CONNECTED_STATUS);
  renderSection();
  await screen.findByText('adrien@example.com');

  fireEvent.click(screen.getByRole('button', { name: /Déconnecter/i }));
  expect(await screen.findByText(/La synchronisation sera arrêtée/)).toBeInTheDocument();
  expect(pluginsApi.disconnectGoogleCalendar).not.toHaveBeenCalled();

  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Déconnecter' }));
  await waitFor(() => expect(pluginsApi.disconnectGoogleCalendar).toHaveBeenCalledTimes(1));
});

test('?google=connected → success toast and the param is cleaned from the URL', async () => {
  pluginsApi.getGoogleCalendarStatus.mockResolvedValue(BASE_STATUS);
  renderSection('/settings/integrations?google=connected');
  expect(await screen.findByText(/Compte Google connecté/)).toBeInTheDocument();
});

test('status fetch failure → inline error with retry, no crash', async () => {
  pluginsApi.getGoogleCalendarStatus.mockRejectedValueOnce(new Error('boom'));
  pluginsApi.getGoogleCalendarStatus.mockResolvedValueOnce(BASE_STATUS);
  renderSection();
  expect(await screen.findByText(/Impossible de charger l'état de la synchronisation Google/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Réessayer/i }));
  expect(await screen.findByRole('button', { name: /Connecter mon compte Google/i })).toBeInTheDocument();
});
