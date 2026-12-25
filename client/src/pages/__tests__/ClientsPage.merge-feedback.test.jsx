// specs/clients/client-purchases-and-merge.md rule 18 — a merge that went through says so: « Fiches fusionnées. ».
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

const showSuccess = vi.hoisted(() => vi.fn());

vi.mock('../../services/clientsApi', () => ({
  __esModule: true,
  clientsApi: {
    getClients: vi.fn(), getClientsDirectory: vi.fn(), getClient: vi.fn(), getClientDeleteImpact: vi.fn(), getClientPurchases: vi.fn(),
    getClientPicker: vi.fn(), previewClientMerge: vi.fn(), mergeClient: vi.fn(), cleanupOrphanClients: vi.fn(), getOrphanClientsPreview: vi.fn(),
    cleanupOrphanClientsByIds: vi.fn(), createClient: vi.fn(), updateClient: vi.fn(), deleteClient: vi.fn(),
  },
}));
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({ confirm: vi.fn().mockResolvedValue(false), alert: vi.fn().mockResolvedValue() }),
  useToast: () => ({ showSuccess, showError: vi.fn() }),
}));
vi.mock('../../components/ClientMergeDialog', () => ({
  __esModule: true,
  default: ({ open, onMerged }) => (open ? <button type="button" onClick={() => onMerged({ id: 42, lastName: 'Dupont', firstName: 'Jean' })}>merged</button> : null),
}));

import { clientsApi as api } from '../../services/clientsApi';
import ClientsPage from '../ClientsPage';
import { directoryClient, directoryPayload, oneGroup } from './clientsDirectoryFixtures';

const CLIENT = { id: 42, lastName: 'Dupont', firstName: 'Jean', email: 'jean@dupont.fr', notes: '' };

test('rule 18 — after « Fusionner », the success toast names the merge', async () => {
  api.getClientPurchases.mockResolvedValue({ count: 0, totalCents: 0, summaryLabel: '0 achat · 0,00 €', incomplete: false, entries: [] });
  api.getClientsDirectory.mockResolvedValue(directoryPayload({ groups: [oneGroup([directoryClient(CLIENT)])] }));
  api.getClient.mockResolvedValue(CLIENT);
  api.getClientPicker.mockResolvedValue({ options: [] });
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/clients?clientId=42']}>
      <ThemeProvider theme={theme}><Routes><Route path="/clients" element={<ClientsPage />} /></Routes></ThemeProvider>
    </MemoryRouter>,
  );
  const sheet = await screen.findByRole('dialog');
  await user.click(await within(sheet).findByRole('button', { name: 'Fusionner' }));
  await user.click(await screen.findByText('merged'));
  expect(showSuccess).toHaveBeenCalledWith('Fiches fusionnées.');
});
