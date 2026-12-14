// specs/reservations/composed-stay-solo-parity.md rules 8, 9 — a refusal that cannot be lifted ends on « Annuler » alone (an alert); reached from « Enregistrer et quitter » it
// also offers « Quitter sans enregistrer », and « Annuler » there leaves the operator on the fiche, edits kept, without asking « Modifications non enregistrées » again.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

vi.setConfig({ testTimeout: 30000 });

const dialogs = { alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn() };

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
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));

import { settingsApi as api } from '../../services/settingsApi';
import ReservationPage from '../ReservationPage';
import { FICHE, mockFiche } from './refundedLineFixtures';

const refused = () => Object.assign(new Error('Ces nuits sont déjà prises.'), { status: 409 });
function open() {
  return render(
    <MemoryRouter initialEntries={['/planning', '/reservations/22303']} initialIndex={1}>
      <ThemeProvider theme={theme}>
        <Routes>
          <Route path="/reservations/:reservationId" element={<ReservationPage />} />
          <Route path="/planning" element={<div>PLANNING</div>} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
}
const editThenSaveAndQuit = async () => {
  fireEvent.change(await screen.findByLabelText(/^Notes/i), { target: { value: 'x' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
  fireEvent.click(await screen.findByRole('button', { name: /Enregistrer et quitter/ }));
};

beforeEach(() => {
  vi.clearAllMocks();
  mockFiche(api);
  api.getReservation.mockResolvedValue(FICHE);
  api.updateReservation.mockRejectedValue(refused());
});

test('rule 8 — from the save button: an alert, a single way out', async () => {
  open();
  fireEvent.change(await screen.findByLabelText(/^Notes/i), { target: { value: 'x' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(dialogs.alert).toHaveBeenCalled());
  expect(dialogs.alert.mock.calls.at(-1)[0]).toMatchObject({ title: 'Erreur', message: 'Ces nuits sont déjà prises.' });
  expect(dialogs.confirm).not.toHaveBeenCalled();
});

test('rule 9 — from « Enregistrer et quitter »: « Annuler » / « Quitter sans enregistrer »', async () => {
  dialogs.confirm.mockResolvedValue(false);
  open();
  await editThenSaveAndQuit();
  await waitFor(() => expect(dialogs.confirm).toHaveBeenCalled());
  expect(dialogs.confirm.mock.calls.at(-1)[0]).toMatchObject({ confirmLabel: 'Quitter sans enregistrer', cancelLabel: 'Annuler' });
  expect(dialogs.alert).not.toHaveBeenCalled();
});

test('rule 9 — « Annuler »: the operator stays on the fiche, the edit is kept, « Modifications non enregistrées » does not come back', async () => {
  dialogs.confirm.mockResolvedValue(false);
  open();
  await editThenSaveAndQuit();
  await waitFor(() => expect(dialogs.confirm).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('Modifications non enregistrées')).toBeNull());
  expect(screen.queryByText('PLANNING')).toBeNull();
  expect(screen.getByLabelText(/^Notes/i)).toHaveValue('x');
});

test('rule 9 — « Quitter sans enregistrer »: the pending leave runs', async () => {
  dialogs.confirm.mockResolvedValue(true);
  open();
  await editThenSaveAndQuit();
  expect(await screen.findByText('PLANNING')).toBeInTheDocument();
});
