/**
 * PluginsPage — the action bar is the only thing that writes (the Neat plugin page).
 * See specs/settings/settings-one-save-and-automatic-webhook.md §3 rules 1 and 4; the Neat card moved from the
 * former « Générale » page to Paramètres → Plugins (specs/plugins/plugins-list-detail.md).
 *
 * The Neat card keeps its own data and its own endpoints; what it gave up is its three « Enregistrer »
 * buttons. This suite checks the seam: a change made inside the card lights up the bar, the bar's
 * Save writes the card, and leaving with only a card-level change is still guarded.
 */

import React from 'react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../pages/__tests__/jsdomDesktopTheme';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

vi.mock('../../../services/pluginsApi', () => ({
  __esModule: true, pluginsApi: {
    getNeatSettings: vi.fn(),
    updateNeatSettings: vi.fn(),
    testNeatConnection: vi.fn(),
    getNeatDiscovery: vi.fn(),
    updateNeatSelection: vi.fn(),
    updateNeatMapping: vi.fn(),
    getPluginSettings: vi.fn(),
    savePluginSettings: vi.fn(),
    getPlugins: vi.fn(),
    getPluginsStatus: vi.fn(),
  },
}));
vi.mock('../../../services/settingsApi', () => ({
  __esModule: true, settingsApi: {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    sendSmtpTest: vi.fn(),
    uploadCompanyLogo: vi.fn(),
    deleteCompanyLogo: vi.fn(),
    getSystemVersion: vi.fn(),
  },
}));

vi.mock('../../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  return {
    __esModule: true,
    default: ({ children }) => children,
    useToast: () => stableToast,
    useAppDialogs: () => ({ confirm: vi.fn().mockResolvedValue(true), alert: vi.fn().mockResolvedValue() }),
  };
});

vi.mock('../../../plugins/google-calendar/SettingsGoogleCalendarSection', () => ({ __esModule: true, default: () => null }));
vi.mock('../../../plugins/gate-access/SettingsGateAccessSection', () => ({ __esModule: true, default: () => null }));
vi.mock('../../../plugins/gites-de-france-intake/SettingsSection', () => ({ __esModule: true, default: () => null }));
vi.mock('../../../plugins/booking-intake/SettingsSection', () => ({ __esModule: true, default: () => null }));

import { pluginsApi } from '../../../services/pluginsApi';
import { settingsApi } from '../../../services/settingsApi';
import PluginsPage from '../../../pages/PluginsPage';
import { CONFIGURED_SETTINGS } from './neatSectionFixtures';

const api = { ...pluginsApi, ...settingsApi };

// Every plugin active — the Solio configuration these tests describe (specs/plugins/plugins-phase-0-foundation.md).
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], pluginsManageable: true }, refresh: vi.fn() }) }));

function settingsPayload(over = {}) {
  return {
    company: { name: 'Domaine Solio' },
    weather: { apiKeySet: false },
    updatedAtLabel: 'aujourd’hui',
    ...over,
  };
}

beforeEach(() => {
  Object.values(api).forEach((m) => m?.mockReset?.());
  api.getSettings.mockResolvedValue(settingsPayload());
  api.updateSettings.mockResolvedValue(settingsPayload());
  api.getNeatSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  api.updateNeatSettings.mockResolvedValue(CONFIGURED_SETTINGS);
  api.getPluginSettings.mockResolvedValue({ apiKeySet: false });
  api.savePluginSettings.mockResolvedValue({ apiKeySet: true });
  const listed = (id, name) => ({ id, name, description: name, icon: 'event', surfaces: [], requires: [], state: 'active', blocker: null, setup: { needed: false } });
  api.getPlugins.mockResolvedValue([listed('neat', 'Assurance annulation Neat'), listed('weather-alerts', 'Météo-France')]);
  api.getPluginsStatus.mockResolvedValue({ registry: { configured: false }, updates: 0, banner: null });
  delete window.__guestflowBeforeNavigate;
});

// The Neat card is on its plugin page (specs/plugins/plugins-list-detail.md rules 5 and 9).
function renderPage() {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={['/parametres/plugins/neat']}>
        <Routes><Route path="/parametres/plugins/:pluginId?" element={<PluginsPage />} /></Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

const saveButton = () => screen.getByRole('button', { name: 'Enregistrer' });

// Rule 1 — the bar is the only writer, so it must know about a change it did not receive itself.
test('rule 1: a change inside the Neat card enables the bar’s Save, which writes that card', async () => {
  renderPage();
  await screen.findByText('Connectée — staging');
  expect(saveButton()).toBeDisabled();

  fireEvent.change(screen.getByLabelText('Marge sur la prime Neat (%)'), { target: { value: '18' } });
  await waitFor(() => expect(saveButton()).toBeEnabled());

  await act(async () => { fireEvent.click(saveButton()); });

  await waitFor(() => expect(api.updateNeatSettings).toHaveBeenCalledTimes(1));
  expect(api.updateNeatSettings.mock.calls[0][0].marginPercent).toBe('18');
  // Rule 2: the general settings form was untouched, so nothing was posted for it.
  expect(api.updateSettings).not.toHaveBeenCalled();
});

// Rule 1 — the cards of the page are saved by the same press. The weather key is the weather
// plugin's own setting since specs/plugins/plugins-phase-1-sdk.md rule 7: it no longer rides /api/settings.
test('rule 1: one press writes the weather key and the Neat card together', async () => {
  renderPage();
  await screen.findByText('Connectée — staging');

  fireEvent.change(screen.getByLabelText('Marge sur la prime Neat (%)'), { target: { value: '18' } });
  // The weather key is on the Météo-France page; the Neat draft survives the switch (rule 5).
  fireEvent.click(await screen.findByRole('link', { name: /Météo-France/ }));
  fireEvent.change(await screen.findByLabelText('Clé Météo-France (Vigilance)'), { target: { value: 'k-123' } });
  await waitFor(() => expect(saveButton()).toBeEnabled());

  await act(async () => { fireEvent.click(saveButton()); });

  await waitFor(() => expect(api.savePluginSettings).toHaveBeenCalledTimes(1));
  expect(api.savePluginSettings).toHaveBeenCalledWith('weather-alerts', { apiKey: 'k-123' });
  expect(api.updateNeatSettings).toHaveBeenCalledTimes(1);
  expect(api.updateSettings).not.toHaveBeenCalled();
});

// Rule 4 — the guard protects the page, not just the form the page happens to own.
test('rule 4: leaving with only a Neat change still asks for confirmation', async () => {
  renderPage();
  await screen.findByText('Connectée — staging');

  fireEvent.change(screen.getByLabelText('Marge sur la prime Neat (%)'), { target: { value: '18' } });
  await waitFor(() => expect(saveButton()).toBeEnabled());

  let blocked = false;
  act(() => { blocked = window.__guestflowBeforeNavigate('/reservations'); });

  expect(blocked).toBe(true);
  expect(await screen.findByText('Des modifications ne sont pas enregistrées. Quitter sans enregistrer ?')).toBeInTheDocument();
});

// Rule 3 — a refusal inside the card is reported, and the card keeps what the operator typed.
test('rule 3: a Neat refusal leaves the typed value in the field', async () => {
  api.updateNeatSettings.mockRejectedValue(new Error('Neat refuse ces identifiants.'));
  renderPage();
  await screen.findByText('Connectée — staging');

  fireEvent.change(screen.getByLabelText('Marge sur la prime Neat (%)'), { target: { value: '18' } });
  await act(async () => { fireEvent.click(saveButton()); });

  await waitFor(() => expect(api.updateNeatSettings).toHaveBeenCalled());
  expect(screen.getByLabelText('Marge sur la prime Neat (%)')).toHaveValue('18');
  expect(saveButton()).toBeEnabled();
});
