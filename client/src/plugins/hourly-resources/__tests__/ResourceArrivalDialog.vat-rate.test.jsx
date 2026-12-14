// specs/sas/outside-booking-sas.md §6, rule 48 (loop t1 AV-10) — each line of the mini SAS names its VAT rate as the server serves it (`line.vatRate`): the session, a stored extra
// and a priced draft extra. The rate is printed, never chosen or computed here.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import { visitPayload, sessionLine, fakeQuote, goToStep } from './arrivalVisitFixtures';

// The arrival dialog reads the plugins' arrival steps (`useSlot`); with no AuthProvider here, no plugin contributes.
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getResourceVisit: vi.fn(),
    quoteResourceVisit: vi.fn(),
    commitResourceVisit: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
  },
}));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

// Loop t2 B2-7 — the payment typed asks the server whether the commit could be invoiced.
beforeEach(() => { reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote()); });

const STORED_DRINK = {
  id: 12, ref: 'line:standalone_sale_lines:12', kind: 'extra', label: 'Limonade', detail: '1 × 4,00 €', components: [], quantity: 1, unitCents: 400, totalCents: 400, catalogueCents: 400,
  offered: false, status: 'due', statusLabel: 'À payer', settledCents: 0, vatRate: 5.5, legacy: false, draft: false,
};

test('the session reads « TVA 20 % », a stored drink « TVA 5,5 % »', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload({ lines: [sessionLine(), STORED_DRINK] }));
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Prestations');
  expect(await screen.findByText('TVA 20 %')).toBeInTheDocument();
  // The drink is drawn by the SDK's « Proposés à l'arrivée » step, whose code arrives on first render (loop t19 A19-1).
  expect(await screen.findByText('1 × 4,00 € · TVA 5,5 % · À payer')).toBeInTheDocument();
});

test('a line served without a rate prints none', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload({ lines: [sessionLine({ vatRate: null })] }));
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Prestations');
  const session = (await screen.findByText('Prestations réservées')).parentElement;
  expect(within(session).queryByText(/TVA/)).toBeNull();
});
