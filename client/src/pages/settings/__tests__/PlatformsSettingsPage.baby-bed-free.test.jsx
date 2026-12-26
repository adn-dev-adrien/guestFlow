// specs/options/baby-bed-supplement.md rules 20-21 (genericity-7) — « Lit bébé gratuit »: a switch per platform, ticked for Booking
// by the server, sent with the save; an own channel has none.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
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

const PLATFORMS = [
  { id: 1, name: 'direct', isDirect: true, countsAsDirect: true, forbidsGuestChores: null, babyBedFree: null, color: '#c9a227', commissionPercent: 0, takesDeposit: null, touristTaxCollection: null, payoutDueDays: null },
  { id: 2, name: 'Airbnb', isDirect: false, countsAsDirect: false, forbidsGuestChores: true, babyBedFree: false, color: '#ff5a5f', commissionPercent: 15.5, takesDeposit: false, touristTaxCollection: 'platform', payoutDueDays: 2 },
  { id: 3, name: 'Booking', isDirect: false, countsAsDirect: false, forbidsGuestChores: false, babyBedFree: true, color: '#003580', commissionPercent: 16.44, takesDeposit: false, touristTaxCollection: 'platform_reversed', payoutDueDays: 30 },
];

beforeEach(() => {
  calendarApi.getPlatformSettings.mockResolvedValue({ limits: LIMITS, platforms: PLATFORMS });
  calendarApi.savePlatformSettings.mockResolvedValue({ platforms: PLATFORMS });
});

test('Booking reads ticked, Airbnb is ticked and saved, direct has no switch', async () => {
  render(<MemoryRouter><PlatformsSettingsPage /></MemoryRouter>);
  expect(await screen.findByLabelText('Lit bébé gratuit Booking')).toBeChecked();
  expect(screen.queryByLabelText('Lit bébé gratuit Direct')).toBeNull();
  const airbnb = screen.getByLabelText('Lit bébé gratuit Airbnb');
  expect(airbnb).not.toBeChecked();
  fireEvent.click(airbnb);
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(calendarApi.savePlatformSettings).toHaveBeenCalledWith([{ id: 2, babyBedFree: true }]));
});
