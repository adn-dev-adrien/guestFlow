// specs/sas/outside-booking-sas.md rule 54 (stabilisation loop t2, B2-7; CLAUDE.md §6.0) — at « Payé maintenant » the arrival asks the server, with the payment typed,
// whether its commit could make the invoice; « Créer la facture dans Qonto » follows that answer, never the tenders.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import { visitPayload, fakeQuote, goToStep } from './arrivalVisitFixtures';

// The arrival dialog reads the plugins' arrival steps (`useSlot`); with no AuthProvider here, no plugin contributes.
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getResourceVisit: vi.fn(),
    quoteResourceVisit: vi.fn(),
    commitResourceVisit: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
    issueResourceBookingInvoice: vi.fn(),
    attachResourceBookingInvoice: vi.fn(),
  },
}));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload());
});

test('B2-7 — the quote of the payment typed says yes: the checkbox is offered; the quote carried the tenders', async () => {
  reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote());
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  expect(await screen.findByText('Créer la facture dans Qonto')).toBeInTheDocument();
  const asked = reservationsApi.quoteResourceVisit.mock.calls.map(([, body]) => body).find((body) => body.payment);
  expect(asked.payment.tenders).toEqual([{ method: 'card', amountCents: 12000, internal: false }]);
});

test('B2-7 — the server says no for a payment on the books: no checkbox', async () => {
  const quote = fakeQuote();
  reservationsApi.quoteResourceVisit.mockImplementation(async (id, body) => ({
    ...(await quote(id, body)), ...(body.payment ? { invoiceable: { ok: false, code: 'REFUND_OWED', reason: 'Remboursement à faire : facture après le remboursement.' } } : {}),
  }));
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  await waitFor(() => expect(reservationsApi.quoteResourceVisit.mock.calls.some(([, body]) => body.payment)).toBe(true));
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  expect(screen.queryByText('Créer la facture dans Qonto')).toBeNull();
});
