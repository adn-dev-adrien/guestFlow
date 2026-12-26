// specs/settings/settings-fewer-fields.md rule 26 (settings-13) — a Logements card opens the sheet; deleting stays in the sheet.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

vi.mock('../../services/catalogueApi', () => ({
  __esModule: true, catalogueApi: { getProperties: vi.fn(), savePropertyOrder: vi.fn(), deleteProperty: vi.fn() },
}));
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({ alert: vi.fn(), confirm: vi.fn() }),
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));

import { catalogueApi } from '../../services/catalogueApi';
import PropertiesPage from '../PropertiesPage';

test('a card offers « Configurer » and no « Supprimer »', async () => {
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Alpha', maxGuests: 2, maxBabies: 0 }]);
  render(<ThemeProvider theme={theme}><MemoryRouter><PropertiesPage /></MemoryRouter></ThemeProvider>);
  expect(await screen.findByRole('button', { name: 'Configurer' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Supprimer/ })).toBeNull();
});
