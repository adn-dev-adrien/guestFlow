// specs/clients/client-purchases-and-merge.md rule 9 — « Fusionner » reloads the sheet from the server: while the sheet has unsaved edits it stays focusable but inert, with the reason in a tooltip.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

vi.mock('../../services/clientsApi', () => ({
  __esModule: true, clientsApi: {
    getClients: vi.fn(),
    getClientsDirectory: vi.fn(),
    getClient: vi.fn(),
    getClientDeleteImpact: vi.fn(),
    getClientPurchases: vi.fn(),
    getClientPicker: vi.fn(),
    previewClientMerge: vi.fn(),
    mergeClient: vi.fn(),
    cleanupOrphanClients: vi.fn(),
    getOrphanClientsPreview: vi.fn(),
    cleanupOrphanClientsByIds: vi.fn(),
    createClient: vi.fn(),
    updateClient: vi.fn(),
    deleteClient: vi.fn(),
  },
}));

vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({
    confirm: vi.fn().mockResolvedValue(false),
    alert: vi.fn().mockResolvedValue(),
  }),
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn(),
  }),
}));

import { clientsApi } from '../../services/clientsApi';
import ClientsPage from '../ClientsPage';
import { directoryClient, directoryPayload, oneGroup } from './clientsDirectoryFixtures';

const api = { ...clientsApi };

const SAMPLE_CLIENT = {
  id: 42,
  lastName: 'Dupont',
  firstName: 'Jean',
  streetNumber: '12',
  street: 'rue des fleurs',
  postalCode: '75001',
  city: 'Paris',
  address: '12 rue des fleurs',
  phone: '0612345678',
  email: 'jean@dupont.fr',
  notes: '',
};

// Sentinel that prints the live URL so the test can assert URL state after close handlers.
function UrlSentinel() {
  const loc = useLocation();
  return <div data-testid="url">{`${loc.pathname}${loc.search}`}</div>;
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <ThemeProvider theme={theme}>
      <Routes>
        <Route
          path="/clients"
          element={(
            <>
              <UrlSentinel />
              <ClientsPage />
            </>
          )}
        />
      </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

function getUrl() {
  return screen.getByTestId('url').textContent;
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn?.mockReset?.());
  // specs/clients/client-purchases-and-merge.md — the sheet's « Achats » reads the server's list; an empty one unless a test says otherwise.
  api.getClientPurchases.mockResolvedValue({ count: 0, totalCents: 0, summaryLabel: '0 achat · 0,00 €', incomplete: false, entries: [] });
  api.getClientsDirectory.mockResolvedValue(directoryPayload({ groups: [oneGroup([directoryClient(SAMPLE_CLIENT)])] }));
  api.getClient.mockResolvedValue(SAMPLE_CLIENT);
  api.getClientDeleteImpact.mockResolvedValue({
    client: SAMPLE_CLIENT, reservationsCount: 0, reservations: [], devisCount: 0, devis: [],
  });
  api.updateClient.mockResolvedValue(SAMPLE_CLIENT);
  api.createClient.mockResolvedValue(SAMPLE_CLIENT);
  api.deleteClient.mockResolvedValue({ ok: true });
});


describe('ClientsPage — « Fusionner » and unsaved edits', () => {
  test('clean sheet: « Fusionner » opens the merge dialog; edited sheet: aria-disabled, inert, tooltip « Enregistrez d\'abord la fiche »', async () => {
    const user = userEvent.setup();
    renderAt('/clients?clientId=42');
    const sheet = await screen.findByRole('dialog');
    const button = await within(sheet).findByRole('button', { name: 'Fusionner' });
    expect(button).not.toHaveAttribute('aria-disabled');
    await user.type(await within(sheet).findByDisplayValue('Dupont'), 'X');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent("Enregistrez d'abord la fiche");
    button.focus();
    expect(button).toHaveFocus();
    await user.click(button);
    expect(screen.queryByText('Fusionner une autre fiche dans celle-ci')).not.toBeInTheDocument();
    expect(await screen.findByRole('tooltip')).toHaveTextContent("Enregistrez d'abord la fiche");
  });

  test('a clean sheet opens the merge dialog', async () => {
    const user = userEvent.setup();
    api.getClientPicker.mockResolvedValue({ options: [] });
    renderAt('/clients?clientId=42');
    const sheet = await screen.findByRole('dialog');
    await user.click(await within(sheet).findByRole('button', { name: 'Fusionner' }));
    expect(await screen.findByText('Fusionner une autre fiche dans celle-ci')).toBeInTheDocument();
  });
});
