// specs/clients/clients.md rule 21 — on a phone the client sheet pins only « Annuler » and « Enregistrer »: « Supprimer » and « Fusionner » end the content, after « Historique ».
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


function phoneMedia(matches) {
  window.matchMedia = (query) => ({
    matches, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; },
  });
}

const names = (root) => [...root.querySelectorAll('button')].map((b) => b.textContent.trim());

describe('ClientsPage — sheet actions on a phone', () => {
  afterEach(() => phoneMedia(false));

  test('phone: the pinned row holds « Annuler » and « Enregistrer » only; « Supprimer » and « Fusionner » sit in the content', async () => {
    phoneMedia(true);
    renderAt('/clients?clientId=42');
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByRole('button', { name: 'Fusionner' });
    const pinned = sheet.querySelector('.MuiDialogActions-root');
    expect(names(pinned)).toEqual(['Annuler', 'Enregistrer']);
    const content = sheet.querySelector('.MuiDialogContent-root');
    expect(names(content)).toEqual(expect.arrayContaining(['Supprimer', 'Fusionner']));
  });

  test('desktop: the four buttons stay in the pinned row', async () => {
    phoneMedia(false);
    renderAt('/clients?clientId=42');
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByRole('button', { name: 'Fusionner' });
    expect(names(sheet.querySelector('.MuiDialogActions-root'))).toEqual(['Supprimer', 'Fusionner', 'Annuler', 'Enregistrer']);
    expect(names(sheet.querySelector('.MuiDialogContent-root'))).not.toContain('Supprimer');
  });
});
