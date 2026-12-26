// specs/accounting/finance-channels-and-stays.md rules 18, 19, 21 — one save per page: the « Journal Mollie » fields join the Plan comptable draft, its « Enregistrer » and its unsaved-changes guard.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';

vi.mock('../../../services/financeApi', () => ({ __esModule: true, financeApi: { getPlatformAccounts: vi.fn(), savePlatformAccounts: vi.fn(), refreshPlatformAccounts: vi.fn() } }));
vi.mock('../../../services/pluginsApi', () => ({ __esModule: true, pluginsApi: { getPluginSettings: vi.fn(), savePluginSettings: vi.fn() } }));

import { financeApi } from '../../../services/financeApi';
import { pluginsApi } from '../../../services/pluginsApi';
import PlanTabHost from './planTabHost';

const ACCOUNTS = { defaultAccount: '622600', vatRateCommission: 20, cancellationCompensationAccount: '75880000', vatRateCancellationCompensation: 0, regimes: [], plan: [], platforms: [] };
const MOLLIE = { mollieJournalCode: 'MOL', mollieClearingAccount: '46720000', mollieBankAccount: '51200000', mollieFeeAccount: '62780000', mollieExportBank: '1' };

const renderHost = () => render(<MemoryRouter><ThemeProvider theme={theme}><DialogProvider><PlanTabHost /></DialogProvider></ThemeProvider></MemoryRouter>);

beforeEach(() => {
  financeApi.getPlatformAccounts.mockReset().mockResolvedValue(ACCOUNTS);
  financeApi.savePlatformAccounts.mockReset().mockResolvedValue(ACCOUNTS);
  pluginsApi.getPluginSettings.mockReset().mockResolvedValue(MOLLIE);
  pluginsApi.savePluginSettings.mockReset().mockResolvedValue(MOLLIE);
});

test('a Mollie field arms the page bar; its « Enregistrer » saves the Mollie settings, and the card has no button of its own', async () => {
  const user = userEvent.setup();
  renderHost();
  const code = await screen.findByLabelText('Code journal Mollie');
  expect(screen.getAllByRole('button', { name: 'Enregistrer' })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  await user.clear(code);
  await user.type(code, 'MO2');
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(pluginsApi.savePluginSettings).toHaveBeenCalledWith('accounting-export', { ...MOLLIE, mollieJournalCode: 'MO2' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled());
});

test('« Annuler » puts the Mollie fields back; a refusal of the server stays on its field and keeps the page dirty', async () => {
  const user = userEvent.setup();
  renderHost();
  const code = await screen.findByLabelText('Code journal Mollie');
  await user.clear(code);
  await user.type(code, 'x');
  await user.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(screen.getByLabelText('Code journal Mollie')).toHaveValue('MOL');
  await user.clear(screen.getByLabelText('Code journal Mollie'));
  await user.type(screen.getByLabelText('Code journal Mollie'), 'ZZZZZZ');
  pluginsApi.savePluginSettings.mockRejectedValueOnce(Object.assign(new Error('x'), { errors: { mollieJournalCode: '1 à 4 caractères.' } }));
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('1 à 4 caractères.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
});
