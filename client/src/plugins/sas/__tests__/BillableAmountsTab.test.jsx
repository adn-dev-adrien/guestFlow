import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';

import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';
import BillableAmountsTab from '../BillableAmountsTab';
import { settingsApi } from '../../../services/settingsApi';

// specs/design-system/ds-sweep-settings.md §3.1 rule 1 — the page owns ONE bar-level save for both lists (the two
// content « Enregistrer » rows are gone), load failures render a retryable ErrorAlert, and the keyed
// extinguisher repair row stays protected (specs/options/extinguisher-seal-and-repair-amounts.md).

vi.mock('../../../services/pluginsApi', () => ({
  pluginsApi: {
    getPluginSettings: vi.fn(() => Promise.resolve({ extinguisherCheck: '1' })),
    savePluginSettings: vi.fn(() => Promise.resolve({ extinguisherCheck: '1' })),
  },
}));
vi.mock('../../../services/settingsApi', () => ({
  settingsApi: {
    getLinenItems: vi.fn(),
    getRepairAmounts: vi.fn(),
    updateLinenItems: vi.fn(() => Promise.resolve([])),
    updateRepairAmounts: vi.fn(() => Promise.resolve([])),
  },
}));

beforeEach(() => { vi.clearAllMocks(); });

function renderPage() {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <DialogProvider><BillableAmountsTab /></DialogProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

test('renders the linen + repair sub-lists; the content save buttons are gone (bar owns the save)', async () => {
  settingsApi.getLinenItems.mockResolvedValue([{ id: 1, label: 'Taie', price: 5, category: 'bed' }]);
  settingsApi.getRepairAmounts.mockResolvedValue([{ id: 1, repairKey: 'extinguisher_seal', label: 'Plomb extincteur', price: 30 }]);
  renderPage();
  expect(await screen.findByDisplayValue('Taie')).toBeInTheDocument();
  expect(screen.getByDisplayValue('Plomb extincteur')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Enregistrer le prix du linge' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Enregistrer les montants de réparation' })).toBeNull();
});

test('the keyed extinguisher repair row is protected (label disabled), custom rows are editable', async () => {
  settingsApi.getLinenItems.mockResolvedValue([]);
  settingsApi.getRepairAmounts.mockResolvedValue([
    { id: 1, repairKey: 'extinguisher_seal', label: 'Plomb extincteur', price: 30 },
    { id: 2, repairKey: null, label: 'Vitre cassée', price: 50 },
  ]);
  renderPage();
  expect(await screen.findByDisplayValue('Plomb extincteur')).toBeDisabled();
  expect(screen.getByDisplayValue('Vitre cassée')).not.toBeDisabled();
});

test('the bar save persists BOTH lists in one action and toasts the outcome', async () => {
  settingsApi.getLinenItems.mockResolvedValue([{ id: 1, label: 'Taie', price: 5, category: 'bed' }]);
  settingsApi.getRepairAmounts.mockResolvedValue([{ id: 1, repairKey: 'extinguisher_seal', label: 'Plomb extincteur', price: 0 }]);
  settingsApi.updateLinenItems.mockResolvedValue([{ id: 1, label: 'Taie', price: 6, category: 'bed' }]);
  settingsApi.updateRepairAmounts.mockResolvedValue([{ id: 1, repairKey: 'extinguisher_seal', label: 'Plomb extincteur', price: 0 }]);
  renderPage();
  const price = await screen.findByDisplayValue('5');
  fireEvent.change(price, { target: { value: '6' } }); // dirty → save enabled
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(settingsApi.updateLinenItems).toHaveBeenCalledTimes(1));
  expect(settingsApi.updateLinenItems).toHaveBeenCalledWith([{ label: 'Taie', price: 6, category: 'bed' }]);
  expect(settingsApi.updateRepairAmounts).toHaveBeenCalledWith([
    { repairKey: 'extinguisher_seal', label: 'Plomb extincteur', price: 0 },
  ]);
  expect(await screen.findByText('Montants facturables enregistrés.')).toBeInTheDocument(); // toast
});

test('a failed load renders the retryable ErrorAlert (no silent catch)', async () => {
  settingsApi.getLinenItems.mockRejectedValue(new Error('boom'));
  settingsApi.getRepairAmounts.mockResolvedValue([]);
  renderPage();
  expect(await screen.findByText('Impossible de charger les tarifs facturables.')).toBeInTheDocument();
  settingsApi.getLinenItems.mockResolvedValue([]);
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(settingsApi.getLinenItems).toHaveBeenCalledTimes(2));
});
