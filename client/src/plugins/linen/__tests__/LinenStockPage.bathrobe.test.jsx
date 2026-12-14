// specs/linen/bathrobe-stay-option.md rule 15 — the « Peignoirs » stock (0–999, 0 = not tracked) in the card « Serviettes et peignoirs » of the stock page.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }));
vi.mock('../../../services/pluginsApi', () => ({
  pluginsApi: {
    getPluginSettings: vi.fn(),
    getLaundrySchedule: vi.fn(),
    saveLaundrySchedule: vi.fn(),
    previewLaundrySchedule: vi.fn().mockResolvedValue({ cycle: [], longestWaitDays: 7, firstTripOn: '2026-10-29' }),
    savePluginSettings: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock('../../../services/settingsApi', () => ({ settingsApi: { getSettings: vi.fn(), updateSettings: vi.fn() } }));

import { pluginsApi } from '../../../services/pluginsApi';
import LinenStockPage from '../LinenStockPage';

test('the bathrobe stock loads from towelStockBathrobe, is clamped to 999 and saved with the others', async () => {
  pluginsApi.getLaundrySchedule.mockResolvedValue({
    current: { effectiveFrom: '0001-01-01', weekdays: [4], turnaroundDays: 1, cycle: [{ dropWeekday: 4, pickUpWeekday: 4, waitDays: 7 }], longestWaitDays: 7 },
    pending: null,
    tomorrow: '2026-10-29', // date-literal-ok: nothing compares it with today
  });
  pluginsApi.getPluginSettings.mockResolvedValue({ towelStockLarge: '20', towelStockBathrobe: '8' });
  render(<MemoryRouter><LinenStockPage /></MemoryRouter>);

  expect(await screen.findByText('Serviettes et peignoirs')).toBeInTheDocument();
  const robes = await screen.findByLabelText('Peignoirs');
  await waitFor(() => expect(robes).toHaveValue(8));
  fireEvent.change(robes, { target: { value: '5000' } });
  expect(robes).toHaveValue(999);
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(pluginsApi.savePluginSettings).toHaveBeenCalledWith('linen', expect.objectContaining({ towelStockBathrobe: 999, towelStockLarge: 20 })));
});
