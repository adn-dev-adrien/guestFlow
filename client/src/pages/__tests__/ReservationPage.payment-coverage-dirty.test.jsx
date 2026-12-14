// specs/payments/fiche-payment-coverage.md rule 11 — a fiche being edited shows no coverage, locked (started stay) or not: `showCoverage` follows « nothing edited », not the lock.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';

vi.setConfig({ testTimeout: 30000 });
const probe = vi.hoisted(() => ({ coverage: [] }));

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
vi.mock('../../components/reservation/FinanceSection', async (importOriginal) => {
  const original = await importOriginal();
  const { useReservationForm } = await import('../../components/reservation/ReservationFormContext');
  const FinanceSection = original.default;
  return {
    ...original,
    __esModule: true,
    default: function FinanceSectionProbe(props) {
      globalThis.__reservationForm = useReservationForm();
      return <FinanceSection {...props} />;
    },
  };
});
vi.mock('../../components/PricingSummary', async (importOriginal) => {
  const original = await importOriginal();
  const PricingSummary = original.default;
  return {
    ...original,
    __esModule: true,
    default: function PricingSummaryProbe(props) {
      probe.coverage.push(Boolean(props.showCoverage));
      return <PricingSummary {...props} />;
    },
  };
});

import { settingsApi as api } from '../../services/settingsApi';
import theme from '../../theme';
import ReservationPage from '../ReservationPage';
import { STAY, seedFiche, dayIn } from './reservationPageHarness';

const STARTED = {
  ...STAY,
  startDate: dayIn(-1),
  endDate: dayIn(2),
  notes: '',
  ledger: { rows: [], totals: {} },
  editLock: { locked: true, extrasEditable: true, extrasClosedReason: null, arrivalLines: {}, frozenCustomOptionIds: [] },
};

test('rule 11 — a locked (started) stay shows its coverage while nothing is edited, and none once its fiche is dirty', async () => {
  seedFiche(api, STARTED);
  render(
    <MemoryRouter initialEntries={[`/reservations/${STAY.id}`]}>
      <ThemeProvider theme={theme}>
        <Routes><Route path="/reservations/:reservationId" element={<ReservationPage />} /></Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
  await screen.findByText('Résumé tarifaire');
  await waitFor(() => expect(globalThis.__reservationForm.fichePristine).toBe(true));
  expect(probe.coverage[probe.coverage.length - 1]).toBe(true);
  await act(async () => { globalThis.__reservationForm.updateForm({ notes: 'modifié' }); });
  await waitFor(() => expect(globalThis.__reservationForm.fichePristine).toBe(false));
  expect(probe.coverage[probe.coverage.length - 1]).toBe(false);
});
