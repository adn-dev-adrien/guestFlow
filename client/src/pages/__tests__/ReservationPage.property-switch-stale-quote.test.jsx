// specs/options/per-property-default-options.md rule 11 — switching the logement clears the option list: a quote of the
// previous logement still in flight when the switch resets the list must not write its lines back into it.
import React from 'react';
import { vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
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
import { addIsoDays, localIsoToday } from '../../utils/isoDay';

const GIFT = { id: 41, title: 'Vin', price: 12, priceType: 'per_stay', autoEnabled: 0, displayToClient: 1 };
const ctx = () => globalThis.__reservationForm;
const start = () => addIsoDays(localIsoToday(), 30);
const end = () => addIsoDays(localIsoToday(), 33);

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.__reservationForm = null;
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Granja' }, { id: 2, name: 'Estiva' }]);
  api.getProperty.mockImplementation(async (id) => ({ id, name: id === 1 ? 'Granja' : 'Estiva', options: [GIFT], resources: [] }));
  api.getClients.mockResolvedValue([]);
  api.getReservations.mockResolvedValue([]);
  api.getOccupiedDates.mockResolvedValue([]);
  api.getPropertyOptionDefaults.mockResolvedValue([]);
  api.getWelcomePack.mockResolvedValue({ lines: [] });
  api.getToday.mockResolvedValue({ today: localIsoToday() });
  api.calculatePrice.mockResolvedValue({ optionLines: [], resourceLines: [], totalPrice: 0 });
});

async function openFiche() {
  render(
    <MemoryRouter initialEntries={[`/reservations/new?propertyId=1&startDate=${start()}&endDate=${end()}`]}>
      <ThemeProvider theme={theme}>
        <Routes><Route path="/reservations/new" element={<ReservationPage />} /></Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(ctx()?.propertyOptions?.length).toBe(1));
  await waitFor(() => expect(ctx().formReadOnly).toBe(false));
}

const STALE = { optionLines: [{ optionId: 41, quantity: 1, unitPrice: 12, totalPrice: 12 }], resourceLines: [], totalPrice: 12 };

test('a quote of the previous logement answering after the switch reset does not bring its options back', async () => {
  await openFiche();
  await waitFor(() => expect(ctx().pricingQuote).not.toBeNull());
  // The quote the tick asks: held, so it is still in flight when the switch starts.
  let releaseStale;
  api.calculatePrice.mockImplementationOnce(() => new Promise((resolve) => { releaseStale = () => resolve(STALE); }));
  act(() => { ctx().setOptionEnabled(41, true); });
  await waitFor(() => expect(releaseStale).toBeDefined());
  expect(ctx().form.selectedOptions.map((so) => so.optionId)).toEqual([41]);

  // The switch reads the availability right after its reset, before the page renders it: the held quote answers there.
  // Outside act, as in the browser: React renders the reset in a later task, after the quote's answer has run.
  api.getResourcesAvailability.mockImplementationOnce(async () => { releaseStale(); return []; });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    await ctx().handleReservationPropertyChange(2);
    await waitFor(() => expect(ctx().formReadOnly).toBe(false));
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  }

  expect(ctx().form.selectedOptions).toEqual([]);
});
