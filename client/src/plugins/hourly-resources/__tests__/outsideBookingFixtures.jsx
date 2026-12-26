// Shared fixtures of the session fiche's suites (specs/resources/outside-booking-fiche-page.md): the server's fiche payload, the api mock and the render helper.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { vi, expect } from 'vitest';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';

export const apiMock = {
  getResourceBookingFiche: vi.fn(),
  getResourceForNewBooking: vi.fn(),
  getOccupiedSlots: vi.fn(),
  getResourceProposedOptions: vi.fn(),
  createClient: vi.fn(),
  updateClient: vi.fn(),
  getClient: vi.fn(),
  getClientHistory: vi.fn(),
  findDuplicateClient: vi.fn(),
  getClientPicker: vi.fn(),
  getProperties: vi.fn(),
  previewResourceBooking: vi.fn(),
  createResourceBooking: vi.fn(),
  updateResourceBooking: vi.fn(),
  deleteResourceBooking: vi.fn(),
  setResourceBookingPeople: vi.fn(),
  writeResourceVisitSale: vi.fn(),
  payResourceVisit: vi.fn(),
  amendResourceVisitPayment: vi.fn(),
  markResourceNoShow: vi.fn(),
  clearResourceBookingPayment: vi.fn(),
  issueResourceBookingInvoice: vi.fn(),
  attachResourceBookingInvoice: vi.fn(),
};

export const SUMMARY = {
  resourceName: 'Bain nordique', date: '2099-03-04', startTime: '18:00', endTime: '19:00',
  session: {
    lineId: 1, label: 'Bain nordique', detail: '1 h × 60,00 €', brutCents: 6000, totalCents: 6000, offered: false, adjusted: false, status: 'due', settledCents: 0, offeredMinutes: 0, adjustCents: null, reductionPercent: null,
  },
  equipment: null,
  options: [],
  vat: [{ rate: 20, vatCents: 1000 }],
  htCents: 5000, tvaCents: 1000, totalCents: 6000, paidCents: 0, remainingCents: 6000,
  buckets: [{
    key: 'seance', label: 'Séance', group: 'Séance', lines: [{ lineId: 1, label: 'Séance', quantity: 1, totalCents: 6000, offered: false, status: 'due', settledCents: 0 }],
    totalCents: 6000, paidCents: 0, remainingCents: 6000, adjusted: false, overrideCents: null, autoCents: 6000,
  }],
};

export const CLIENT = {
  id: 5, firstName: 'Claire', lastName: 'Martin', email: 'claire.martin@example.test', phone: '0600000000', emailLanguage: 'fr',
};

export const FICHE = {
  booking: {
    id: 12, resourceId: 3, resourceName: 'Bain nordique', date: '2099-03-04', startTime: '18:00', endTime: '19:00', people: 2, notes: '', offeredMinutes: 0,
    clientId: 5, firstName: 'Claire', lastName: 'Martin', propertyId: null, paid: false, frozen: false, external: true,
    cardState: { state: 'toCollect', label: 'À encaisser', remainingCents: 6000 }, actions: { noShow: true }, arrivalSasDone: false,
  },
  client: {
    name: 'Claire Martin', email: 'claire.martin@example.test', phone: '0600000000', clientId: 5, language: 'fr', originLabel: null,
  },
  resource: {
    id: 3, name: 'Bain nordique', openTime: '10:00', closeTime: '21:00', slotMinutes: 60, minimumUsageMinutes: 60, capacity: 6, equipment: { label: 'Peignoir', included: 2 },
  },
  occupiedSlots: [],
  options: [{
    articleRef: 'option:7', label: 'Thé', priceRule: { unitCents: 400, unitLabel: 'l’unité' }, max: 9, selected: false, quantity: 0, offered: false, lineId: null, totalCents: 0, status: null, statusLabel: null, settledCents: 0,
  }],
  summary: SUMMARY,
  ledger: {
    rows: [{
      key: 'seance', label: 'Séance', amount: 60, amountCents: 6000, paidCents: 0, remainingCents: 6000, state: 'due', tone: 'due', stateLabel: 'À payer à l’arrivée',
      action: { kind: 'mark', label: 'Encaisser', dateLabel: 'Perçu le', split: { dueCents: 6000, methods: [{ value: 'card', label: 'CB' }] } },
      amountEdit: { editable: true, mode: 'price', min: 0, max: null, reason: null, adjusted: false, autoCents: 6000, paidCents: 0, help: 'Calcul auto (60,00 €)' },
      detail: null,
    }],
    payments: [],
    remaining: { label: 'Reste à percevoir', amount: 60, tone: 'due', settled: false },
  },
  lines: [], totals: { totalCents: 6000, paidCents: 0, remainingCents: 6000 }, payments: [], refunds: [], terms: [],
  arrival: { state: 'expected', at: null },
  history: [{ at: '2099-03-01 10:00:00', text: 'Réservation créée', actor: 'Site' }],
  paymentLink: null, version: 1,
};

export const PRICE = (total = 60, extra = {}) => ({
  total, pricing: 'banded', rateGrid: 'external', durationMinutes: 60, freeMinutesApplied: 0, billedMinutes: 60, grossTotal: total, bands: [], freeValue: 0, lines: [], vat: null,
  summary: { ...SUMMARY, totalCents: Math.round(total * 100) }, ...extra,
});

export function resetApi() {
  Object.values(apiMock).forEach((fn) => fn.mockReset());
  apiMock.getOccupiedSlots.mockResolvedValue({ occupiedSlots: [] });
  apiMock.getClientPicker.mockResolvedValue({ options: [] });
  apiMock.getProperties.mockResolvedValue([]);
  apiMock.getResourceProposedOptions.mockResolvedValue({ options: [] });
  apiMock.findDuplicateClient.mockResolvedValue({ client: null });
  apiMock.getClient.mockResolvedValue(CLIENT);
  apiMock.getClientHistory.mockResolvedValue({ entries: [] });
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: FICHE });
  apiMock.previewResourceBooking.mockResolvedValue(PRICE());
  apiMock.updateResourceBooking.mockResolvedValue({ ok: true, totalPrice: 60, warning: null });
  apiMock.createResourceBooking.mockResolvedValue({ id: 99, totalPrice: 60, warning: null });
  apiMock.writeResourceVisitSale.mockResolvedValue({ fiche: FICHE });
}

export function Where() {
  const location = useLocation();
  return <div data-testid="where">{`${location.pathname}${location.search}`}</div>;
}

export function mockMatchMedia() {
  window.matchMedia = (query) => ({
    matches: /min-width/.test(query), media: query, onchange: null, dispatchEvent: () => false,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  });
}

export function renderFiche(Page, url, { start = '/planning' } = {}) {
  return render(
    <MemoryRouter initialEntries={[start, url]} initialIndex={1}>
      <ThemeProvider theme={theme}>
        <DialogProvider>
          <Routes>
            <Route path="/passages/nouveau" element={<Page />} />
            <Route path="/passages/:bookingId" element={<Page />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </DialogProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

// The page renders its bar, title included, while the fiche is still being read (a spinner under it): the title alone
// does not say the fiche is on screen. Wait for the title, then for the loading spinner to be gone.
export async function ficheShown(title = 'Modifier la séance') {
  await screen.findByText(title, {}, { timeout: 5000 });
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull(), { timeout: 5000 });
}
