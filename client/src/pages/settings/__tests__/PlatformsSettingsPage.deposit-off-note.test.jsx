// specs/settings/settings-rationalization.md rule 44 — with the general « Aucun acompte » switch on, the note is said once above
// the table and the platforms' acompte choices are disabled, no line under each row.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlatformSettings: vi.fn(), savePlatformSettings: vi.fn() } }));
vi.mock('../../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  return { __esModule: true, useToast: () => stableToast };
});

import { calendarApi } from '../../../services/calendarApi';
import PlatformsSettingsPage from '../PlatformsSettingsPage';
import { LIMITS } from './platformLimitsFixtures';

const NOTE = 'Réglage général sur « Aucun acompte » : l’acompte par plateforme ne s’applique pas.';
const row = (id, name) => ({ id, name, isDirect: false, countsAsDirect: false, forbidsGuestChores: false, color: '#ff5a5f', commissionPercent: 15, takesDeposit: false, depositRule: { on: NOTE, off: NOTE }, touristTaxCollection: 'platform', payoutDueDays: 2 });

test('rule 44 — the note is printed once and the acompte selects are disabled', async () => {
  calendarApi.getPlatformSettings.mockResolvedValue({ limits: LIMITS, platforms: [row(2, 'Airbnb'), row(3, 'Booking')], depositGeneralOffNote: NOTE });
  render(<MemoryRouter><PlatformsSettingsPage /></MemoryRouter>);
  await screen.findByLabelText('Sans corvées de départ Airbnb');
  expect(screen.getAllByText(NOTE)).toHaveLength(1);
  screen.getAllByLabelText('Acompte Airbnb').forEach((el) => expect(el.getAttribute('aria-disabled') === 'true' || el.disabled).toBe(true));
});
