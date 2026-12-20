// specs/settings/settings-fewer-fields.md rule 12 — the fixed fee of the reconciliation is typed in euros; the stored value stays in cents.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({
  getPluginSettings: vi.fn(), savePluginSettings: vi.fn(), getReconciliationBankAccounts: vi.fn(),
}));
vi.mock('../../sdk/ui', async () => {
  const actual = await vi.importActual('../../../components/DateField');
  return {
    // date-literal-ok: the mocked server day, the clock is never read
    api, DateField: actual.default, dateWindowMessage: () => null, useServerToday: () => '2027-01-15', useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
  };
});

import ReconciliationSettingsCard from '../ReconciliationSettingsCard';

beforeEach(() => {
  api.getReconciliationBankAccounts.mockResolvedValue([]);
  api.getPluginSettings.mockResolvedValue({ reconciliationAcquiringFee: JSON.stringify({ percent: 1.2, fixedCents: 25 }) });
});
afterEach(() => vi.clearAllMocks());

test('the stored 25 cents read as 0,25 €, and the old label in centimes is gone', async () => {
  render(<ReconciliationSettingsCard connected />);
  expect(await screen.findByLabelText('Frais fixes (€)')).toHaveValue('0,25');
  expect(screen.queryByLabelText('Frais fixes (centimes)')).toBeNull();
});

test('a fee typed in euros is saved in cents', async () => {
  api.savePluginSettings.mockResolvedValue({});
  render(<ReconciliationSettingsCard connected />);
  const field = await screen.findByLabelText('Frais fixes (€)');
  await userEvent.clear(field);
  await userEvent.type(field, '0,30');
  await userEvent.click(screen.getByRole('button', { name: /Enregistrer/ }));
  await waitFor(() => expect(api.savePluginSettings).toHaveBeenCalled());
  const sent = api.savePluginSettings.mock.calls[0][1];
  expect(JSON.parse(sent.reconciliationAcquiringFee)).toEqual({ percent: 1.2, fixedCents: 30 });
});
