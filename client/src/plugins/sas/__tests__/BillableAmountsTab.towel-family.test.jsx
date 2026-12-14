// specs/linen/bathrobe-stay-option.md rule 11 — the family of the departure SAS's missing items is « Serviettes et peignoirs »: a « Peignoir » item is added there by the operator.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';

import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';
import BillableAmountsTab from '../BillableAmountsTab';
import { settingsApi } from '../../../services/settingsApi';

vi.mock('../../../services/pluginsApi', () => ({
  pluginsApi: {
    getPluginSettings: vi.fn(() => Promise.resolve({ extinguisherCheck: '1' })),
    savePluginSettings: vi.fn(() => Promise.resolve({ extinguisherCheck: '1' })),
  },
}));
vi.mock('../../../services/settingsApi', () => ({
  settingsApi: {
    getLinenItems: vi.fn(),
    getRepairAmounts: vi.fn(() => Promise.resolve([])),
    updateLinenItems: vi.fn(() => Promise.resolve([])),
    updateRepairAmounts: vi.fn(() => Promise.resolve([])),
  },
}));

test('the towel family reads « Serviettes et peignoirs » and lists a Peignoir item', async () => {
  settingsApi.getLinenItems.mockResolvedValue([{ id: 2, label: 'Peignoir', price: 15, category: 'towel' }]);
  render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <DialogProvider><BillableAmountsTab /></DialogProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
  expect(await screen.findByDisplayValue('Peignoir')).toBeInTheDocument();
  expect(screen.getByText('Serviettes et peignoirs')).toBeInTheDocument();
});
