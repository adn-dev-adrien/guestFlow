import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import DialogProvider from '../../../components/DialogProvider';
import ReconciliationSettingsCard from '../ReconciliationSettingsCard';

// specs/accounting/reconciliation-assisted-matching.md rule 20 — the switch « Confirmer automatiquement les
// correspondances sûres », on by default, saved with the other reconciliation settings.

vi.mock('../../../services/paymentsApi', () => ({ __esModule: true, paymentsApi: { getReconciliationBankAccounts: vi.fn() } }));
vi.mock('../../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPluginSettings: vi.fn(), savePluginSettings: vi.fn() } }));
import { paymentsApi } from '../../../services/paymentsApi';
import { pluginsApi } from '../../../services/pluginsApi';

const renderCard = () => render(<DialogProvider><ReconciliationSettingsCard connected /></DialogProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  paymentsApi.getReconciliationBankAccounts.mockResolvedValue([]);
  pluginsApi.savePluginSettings.mockResolvedValue({});
});

test('on by default: an empty setting shows the switch on', async () => {
  pluginsApi.getPluginSettings.mockResolvedValue({});
  renderCard();
  expect((await screen.findByRole('switch', { name: /Confirmer automatiquement/ })).checked).toBe(true);
});

test('off when the setting is « 0 »; turning it back on saves « 1 »', async () => {
  pluginsApi.getPluginSettings.mockResolvedValue({ reconciliationAutoConfirm: '0' });
  renderCard();
  const sw = await screen.findByRole('switch', { name: /Confirmer automatiquement/ });
  expect(sw.checked).toBe(false);
  fireEvent.click(sw);
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(pluginsApi.savePluginSettings).toHaveBeenCalledWith('online-payment', expect.objectContaining({ reconciliationAutoConfirm: '1' })));
});

test('turning it off saves « 0 »', async () => {
  pluginsApi.getPluginSettings.mockResolvedValue({ reconciliationAutoConfirm: '1' });
  renderCard();
  fireEvent.click(await screen.findByRole('switch', { name: /Confirmer automatiquement/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(pluginsApi.savePluginSettings).toHaveBeenCalledWith('online-payment', expect.objectContaining({ reconciliationAutoConfirm: '0' })));
});
