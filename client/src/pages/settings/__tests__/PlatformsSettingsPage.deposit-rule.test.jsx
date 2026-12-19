// specs/settings/settings-fewer-fields.md rule 9 — under the « Acompte » of a platform, the server's line for the state of the choice;
// the line is never sent back with the save.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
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

const RULE = { on: 'S’applique, sauf pour un logement sans acompte.', off: 'Aucun acompte : le séjour se règle en une fois.' };
const PLATFORMS = [
  { id: 2, name: 'Airbnb', isDirect: false, countsAsDirect: false, forbidsGuestChores: false, color: '#ff5a5f', commissionPercent: 15, takesDeposit: false, depositRule: RULE, touristTaxCollection: 'platform', payoutDueDays: 2 },
];

beforeEach(() => {
  calendarApi.getPlatformSettings.mockResolvedValue({ limits: LIMITS, platforms: PLATFORMS });
  calendarApi.savePlatformSettings.mockResolvedValue({ platforms: PLATFORMS });
});

test('the line follows the choice and only the choice is saved', async () => {
  render(<MemoryRouter><PlatformsSettingsPage /></MemoryRouter>);
  await screen.findByLabelText('Sans corvées de départ Airbnb');
  expect(screen.getAllByText(RULE.off).length).toBeGreaterThan(0);
  expect(screen.queryByText(RULE.on)).toBeNull();
  fireEvent.mouseDown(screen.getAllByLabelText('Acompte Airbnb')[0]);
  fireEvent.click(within(await screen.findByRole('listbox')).getByText('Oui'));
  expect(screen.getAllByText(RULE.on).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(calendarApi.savePlatformSettings).toHaveBeenCalledWith([{ id: 2, takesDeposit: true }]));
});
