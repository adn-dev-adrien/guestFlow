// specs/devis/devis-send-by-email.md rules 1-5, 11, 14 — « Envoyer le devis par e-mail » replaces the payment-request button: it saves the fiche,
// opens the send dialog locked on the quote template (no selector), and after the send shows the toast and re-reads the devis.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

vi.setConfig({ testTimeout: 30000 });

const showError = vi.fn();
const showSuccess = vi.fn();
const dialogs = { alert: vi.fn(async () => {}), confirm: vi.fn(async () => false), prompt: vi.fn() };

const apiDomains = await vi.hoisted(async () => (await import('../../__tests__/apiDomainMocks')).apiDomainMocks(() => {
  const calls = {};
  const handler = {
    get(_t, name) {
      if (name === '__esModule') return false;
      if (!calls[name]) calls[name] = vi.fn(async () => ([]));
      return calls[name];
    },
  };
  return { __esModule: true, default: new Proxy({}, handler) };
}));
vi.mock('../../services/settingsApi', () => apiDomains.settings());
vi.mock('../../services/clientsApi', () => apiDomains.clients());
vi.mock('../../services/catalogueApi', () => apiDomains.catalogue());
vi.mock('../../services/pricingApi', () => apiDomains.pricing());
vi.mock('../../services/reservationsApi', () => apiDomains.reservations());
vi.mock('../../services/paymentsApi', () => apiDomains.payments());
vi.mock('../../services/financeApi', () => apiDomains.finance());
vi.mock('../../services/emailsApi', () => apiDomains.emails());
vi.mock('../../services/devisApi', () => apiDomains.devis());
vi.mock('../../services/calendarApi', () => apiDomains.calendar());
vi.mock('../../services/dashboardApi', () => apiDomains.dashboard());
vi.mock('../../services/pluginsApi', () => apiDomains.plugins());
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => dialogs,
  useToast: () => ({ showSuccess, showError }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));

import { settingsApi as api } from '../../services/settingsApi';
import ReservationPage from '../ReservationPage';

const DEVIS = {
  id: 77, clientId: 1, propertyId: 1, startDate: '2099-11-13', endDate: '2099-11-17', status: 'draft',
  adults: 2, platform: 'direct', notes: '', updatedAt: '2099-01-01 10:00:00', options: [], resources: [], customOptions: [],
  onlinePayment: { label: 'Qonto' },
};
const QUOTE = { id: 30, stableKey: 'site_quote', name: 'Devis', enabled: 1 };
const OTHER = { id: 31, stableKey: 'deposit_request', name: 'Demande d\'acompte', enabled: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Granja', singleBeds: 2, doubleBeds: 2 }]);
  api.getClients.mockResolvedValue([{ id: 1, firstName: 'Jean', lastName: 'Dupont' }]);
  api.getReservations.mockResolvedValue([]);
  api.calculatePrice.mockResolvedValue({ optionLines: [], resourceLines: [], balanceAmount: 210 });
  api.getDevisById.mockResolvedValue(DEVIS);
  api.updateDevis.mockResolvedValue(DEVIS);
  api.getEmailTemplates.mockResolvedValue([OTHER, QUOTE]);
  api.previewEmail.mockResolvedValue({
    to: 'jean@example.test', subject: 'Votre devis', body: 'Bonjour', missingVariables: [], attachmentNames: ['Devis-2099-001.pdf'], refusal: null,
  });
  api.sendEmail.mockResolvedValue({ ok: true });
});

function openDevis() {
  render(
    <MemoryRouter initialEntries={['/reservations/new?mode=devis&devisId=77']}>
      <ThemeProvider theme={theme}>
        <Routes><Route path="/reservations/new" element={<ReservationPage />} /></Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

test('rule 1 — the devis bar offers « Envoyer le devis par e-mail », not the payment request', async () => {
  openDevis();
  expect(await screen.findByRole('button', { name: 'Envoyer le devis par e-mail' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Envoyer la demande de paiement' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Envoyer un email' })).toBeNull(); // rule 5 — a devis gets no other template than its quote
  expect(screen.queryByText('Vérifier le paiement')).toBeNull(); // rule 14
});

test('rule 1 — the button stays without a payment provider', async () => {
  api.getDevisById.mockResolvedValue({ ...DEVIS, onlinePayment: null });
  openDevis();
  expect(await screen.findByRole('button', { name: 'Envoyer le devis par e-mail' })).toBeTruthy();
});

test('rules 3-4, 11 — the dialog opens on the quote template without a selector; the send shows the toast and re-reads the devis', async () => {
  openDevis();
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer le devis par e-mail' }));
  await screen.findByDisplayValue('Votre devis');
  expect(api.updateDevis).toHaveBeenCalled(); // rule 3 — saved before the dialog opens
  expect(api.previewEmail).toHaveBeenCalledWith(expect.objectContaining({ reservationId: 77, templateId: 30 }));
  expect(screen.queryByLabelText('Modèle')).toBeNull();
  expect(screen.getByText(/Devis-2099-001\.pdf/)).toBeTruthy();
  const reads = api.getDevisById.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: /^Envoyer$/ }));
  await waitFor(() => expect(api.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ reservationId: 77, templateId: 30 })));
  await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Devis envoyé à jean@example.test.'));
  await waitFor(() => expect(api.getDevisById.mock.calls.length).toBeGreaterThan(reads));
});

test('rule 12 — a refused preview shows its reason and keeps « Envoyer » off', async () => {
  api.previewEmail.mockResolvedValue({
    to: 'jean@example.test', subject: 'Votre devis', body: 'Bonjour', missingVariables: [], attachmentNames: [],
    refusal: { error: 'SITE_QUOTE_CLOSED', message: 'Ces dates ne sont plus disponibles : le mail n\'est pas envoyé.' },
  });
  openDevis();
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer le devis par e-mail' }));
  await screen.findByText(/Ces dates ne sont plus disponibles/);
  expect(screen.getByRole('button', { name: /^Envoyer$/ }).disabled).toBe(true);
});

test('rule 2 — without a client the button is disabled with « Pas de client lié »', async () => {
  api.getDevisById.mockResolvedValue({ ...DEVIS, clientId: null });
  openDevis();
  const button = await screen.findByRole('button', { name: 'Pas de client lié' });
  expect(button.disabled).toBe(true);
});
