// specs/planning/calendar-property-parity.md rule 32 (loop r1 prod-data-2, 2026-11-28) — a stay flagged « Conflit de dates » offers an admin
// « Écarter comme doublon »: confirmed in a dialog, then posted; a refusal of the server is shown and nothing changes.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

// The fiche is a big page: its first import is slow on a cold run.
vi.setConfig({ testTimeout: 30000 });

const showError = vi.fn();
const showSuccess = vi.fn();
let role = 'admin';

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
  useAppDialogs: () => ({ alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn() }),
  useToast: () => ({ showSuccess, showError }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: [role] } }),
  useAuth: () => ({ user: { id: 1, roles: [role] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));

import { settingsApi as api } from '../../services/settingsApi';
import ReservationPage from '../ReservationPage';

const isoIn = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

const FICHE = {
  id: 22329, kind: 'reservation', clientId: 1, propertyId: 1, startDate: isoIn(30), endDate: isoIn(32), bookingConflictAt: `${isoIn(-10)}T10:00:00Z`,
  platform: 'Abritel', adults: 2, reservationNumber: '202622329', options: [], resources: [],
};

function open() {
  return render(
    <MemoryRouter initialEntries={['/reservations/22329']}>
      <ThemeProvider theme={theme}>
        <Routes><Route path="/reservations/:reservationId" element={<ReservationPage />} /></Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  role = 'admin';
  api.getReservation.mockResolvedValue(FICHE);
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Granja' }]);
  api.getClients.mockResolvedValue([{ id: 1, firstName: 'Jean', lastName: 'Dupont' }]);
  api.getReservations.mockResolvedValue([]);
  api.setAsideReservationAsDuplicate.mockResolvedValue({ ...FICHE, kind: 'superseded' });
});

test('an admin sees the action on a conflict-flagged stay, confirms, and the server is asked', async () => {
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Écarter comme doublon' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Écarter' }));
  await waitFor(() => expect(api.setAsideReservationAsDuplicate).toHaveBeenCalledWith('22329'));
  await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Réservation écartée comme doublon.'));
});

test('the refusal of the server is shown', async () => {
  api.setAsideReservationAsDuplicate.mockRejectedValue(new Error('Aucun autre séjour ne chevauche ces nuits : rien à écarter.'));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Écarter comme doublon' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Écarter' }));
  await waitFor(() => expect(showError).toHaveBeenCalledWith('Aucun autre séjour ne chevauche ces nuits : rien à écarter.'));
});

test('a non-admin, or a stay with no conflict, has no such action', async () => {
  role = 'reception';
  const { unmount } = open();
  await screen.findByText(/Ces dates chevauchent|Hébergement|Réservation/i, {}, { timeout: 5000 }).catch(() => null);
  expect(screen.queryByRole('button', { name: 'Écarter comme doublon' })).toBeNull();
  unmount();
  role = 'admin';
  api.getReservation.mockResolvedValue({ ...FICHE, bookingConflictAt: null });
  open();
  await waitFor(() => expect(api.getReservation).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Écarter comme doublon' })).toBeNull();
});
