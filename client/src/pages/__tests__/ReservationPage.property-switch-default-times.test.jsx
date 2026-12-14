// specs/devis/devis-extras-parity-and-price-lock.md rule 3 — switching the logement gives the stay the new logement's default
// arrival and departure times, unless the operator chose other times: « Nouveau devis » opens on the first logement, so a devis
// for another one used to keep the first one's arrival time.
import React from 'react';
import { vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

vi.setConfig({ testTimeout: 30000 });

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
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));
vi.mock('../../components/reservation/FinanceSection', async () => {
  const { useReservationForm } = await import('../../components/reservation/ReservationFormContext');
  return {
    __esModule: true,
    default: function ContextProbe() {
      globalThis.__reservationForm = useReservationForm();
      return null;
    },
  };
});
import { settingsApi as api } from '../../services/settingsApi';
import ReservationPage from '../ReservationPage';

const ctx = () => globalThis.__reservationForm;
const PROPERTIES = {
  1: { id: 1, name: 'Granja', defaultCheckIn: '15:00', defaultCheckOut: '10:00' },
  2: { id: 2, name: 'Estiva', defaultCheckIn: '17:00', defaultCheckOut: '11:00' },
};

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.__reservationForm = null;
  api.getProperties.mockResolvedValue(Object.values(PROPERTIES));
  api.getProperty.mockImplementation(async (id) => ({ ...PROPERTIES[id], options: [], resources: [] }));
  api.getClients.mockResolvedValue([]);
  api.getReservations.mockResolvedValue([]);
  api.getOccupiedDates.mockResolvedValue([]);
  api.getPropertyOptionDefaults.mockResolvedValue([]);
  api.getWelcomePack.mockResolvedValue({ lines: [] });
  api.calculatePrice.mockResolvedValue({ optionLines: [], resourceLines: [], totalPrice: 0 });
});

async function openNewDevis() {
  render(
    <MemoryRouter initialEntries={['/reservations/new?mode=devis']}>
      <ThemeProvider theme={theme}>
        <Routes><Route path="/reservations/new" element={<ReservationPage />} /></Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(ctx()?.selectedProp).toBe(1));
  await waitFor(() => expect(ctx().formReadOnly).toBe(false));
}

const times = () => [ctx().form.checkInTime, ctx().form.checkOutTime];

test('a new devis switched to another logement takes that logement\'s default times', async () => {
  await openNewDevis();
  expect(times()).toEqual(['15:00', '10:00']);
  await act(async () => { await ctx().handleReservationPropertyChange(2); });
  await waitFor(() => expect(times()).toEqual(['17:00', '11:00']));
});

test('a time the operator chose survives the switch; the one left at its default follows the new logement', async () => {
  await openNewDevis();
  act(() => { ctx().updateForm({ checkInTime: '18:00' }); });
  await act(async () => { await ctx().handleReservationPropertyChange(2); });
  await waitFor(() => expect(times()).toEqual(['18:00', '11:00']));
});
