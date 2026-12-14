// specs/settings/property-display-order.md rules 5, 6, 8 — the « Ordre » mode of the Logements page.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

const showSuccess = vi.fn();
const showError = vi.fn();
vi.mock('../../services/catalogueApi', () => ({
  __esModule: true, catalogueApi: {
    getProperties: vi.fn(),
    savePropertyOrder: vi.fn(),
    createProperty: vi.fn(),
    updateProperty: vi.fn(),
    deleteProperty: vi.fn(),
  },
}));
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({ alert: vi.fn(), confirm: vi.fn() }),
  useToast: () => ({ showSuccess, showError }),
}));

import { catalogueApi } from '../../services/catalogueApi';
import PropertiesPage from '../PropertiesPage';

const three = [
  { id: 1, name: 'Alpha', maxGuests: 2, maxBabies: 0 },
  { id: 2, name: 'Beta', maxGuests: 4, maxBabies: 1 },
  { id: 3, name: 'Gamma', maxGuests: 6, maxBabies: 0 },
];

const renderPage = () => render(
  <ThemeProvider theme={theme}><MemoryRouter><PropertiesPage /></MemoryRouter></ThemeProvider>,
);
const rowNames = () => within(screen.getByRole('list', { name: 'Ordre des logements' })).getAllByRole('listitem').map((li) => li.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.getProperties.mockResolvedValue(three);
  catalogueApi.savePropertyOrder.mockResolvedValue({ properties: three });
});

test('Save sends the ids in the new order, then the toast and the grid come back', async () => {
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Ordre' }));
  await userEvent.click(screen.getByRole('button', { name: 'Descendre · Alpha' }));
  expect(rowNames()[0]).toContain('Beta');
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(catalogueApi.savePropertyOrder).toHaveBeenCalledWith([2, 1, 3]));
  await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Ordre des logements enregistré'));
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Ordre des logements' })).toBeNull());
});

test('Cancel restores the list as loaded without saving', async () => {
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Ordre' }));
  await userEvent.click(screen.getByRole('button', { name: 'Descendre · Alpha' }));
  await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(catalogueApi.savePropertyOrder).not.toHaveBeenCalled();
  await userEvent.click(await screen.findByRole('button', { name: 'Ordre' }));
  expect(rowNames()[0]).toContain('Alpha');
});

test('a refusal of the server reads above the list and the mode stays open', async () => {
  catalogueApi.savePropertyOrder.mockRejectedValue(new Error('La liste des logements a changé, rechargez la page.'));
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Ordre' }));
  await userEvent.click(screen.getByRole('button', { name: 'Descendre · Alpha' }));
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('La liste des logements a changé, rechargez la page.')).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Ordre des logements' })).toBeInTheDocument();
});

test('the Ordre entry is hidden with a single logement', async () => {
  catalogueApi.getProperties.mockResolvedValue([three[0]]);
  renderPage();
  await screen.findByText('Alpha');
  expect(screen.queryByRole('button', { name: 'Ordre' })).toBeNull();
  expect(screen.getByRole('button', { name: /Nouveau logement/ })).toBeInTheDocument();
});
