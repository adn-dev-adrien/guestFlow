// specs/settings/settings-fewer-fields.md rule 4 (display part) — the general booking horizon is asked only while the website-booking plugin is active.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const state = vi.hoisted(() => ({ websiteBooking: false }));
vi.mock('../../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSettings: vi.fn(), updateSettings: vi.fn() } }));
vi.mock('../../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  return { __esModule: true, useToast: () => stableToast, useAppDialogs: () => ({ confirm: vi.fn(), alert: vi.fn() }) };
});
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: (id) => id === 'website-booking' && state.websiteBooking }));
vi.mock('../../../utils/setFavicon', () => ({ setFavicon: vi.fn() }));

import { settingsApi } from '../../../services/settingsApi';
import EstablishmentSettingsPage from '../EstablishmentSettingsPage';

beforeEach(() => {
  settingsApi.getSettings.mockResolvedValue({ company: { name: 'Gîte' }, quote: {}, booking: { horizonMonths: 12 }, directPayment: {}, derived: {} });
});

test('without the website-booking plugin the horizon is not asked', async () => {
  state.websiteBooking = false;
  render(<MemoryRouter><EstablishmentSettingsPage /></MemoryRouter>);
  await screen.findByText('Règlement des séjours directs');
  expect(screen.queryByLabelText('Horizon de réservation en ligne (mois)')).toBeNull();
});

test('with the plugin active the horizon reads its stored value', async () => {
  state.websiteBooking = true;
  render(<MemoryRouter><EstablishmentSettingsPage /></MemoryRouter>);
  expect(await screen.findByLabelText('Horizon de réservation en ligne (mois)')).toHaveValue(12);
});
