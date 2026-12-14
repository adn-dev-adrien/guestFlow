// specs/resources/resource-booking-pricing-and-invoicing.md rules 13, 45 (R35b N1) on the mini SAS (specs/sas/outside-booking-sas.md rule 31) — a guest who paid at booking time arrives:
// « Valider l'arrivée » records the arrival and never makes a Qonto invoice nobody asked for; « Créer la facture » in the invoice block is the explicit choice (arrival, then the invoice).
// specs/tech/server-test-isolation.md rules 16, 17 — these dialog walks run under the client suite's one 30 s budget.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import { BOOKING, visitPayload, sessionLine, goToStep } from './arrivalVisitFixtures';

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

const CHEQUE = { paidAt: '2099-02-13', tenders: [{ method: 'cheque', amountCents: 12000 }], label: 'Chèque', onTheBooks: true, hasCard: false };
const CARD = { ...CHEQUE, tenders: [{ method: 'card', amountCents: 12000 }], label: 'CB', hasCard: true };
const paidBefore = (payment, arrived = false) => visitPayload({
  booking: { ...BOOKING, paid: true, payment, arrived },
  lines: [sessionLine({ status: 'paid', statusLabel: 'Payée', settledCents: 12000, legacy: true, draft: false })],
  totals: { totalCents: 12000, paidCents: 12000, remainingCents: 0, refundOwedCents: 0 },
  session: { offeredMinutes: 0, editable: false },
  invoiceable: { ok: true, code: null, reason: null },
});

beforeEach(() => { vi.clearAllMocks(); });

test.each([['cheque', CHEQUE], ['card', CARD]])('rule 45 — paid by %s before, Qonto ready: « Valider l\'arrivée » sends invoice false', async (_, payment) => {
  reservationsApi.getResourceVisit.mockResolvedValue(paidBefore(payment));
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: paidBefore(payment, true), invoice: null });
  const onDone = vi.fn();
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={onDone} />);
  await goToStep('Récapitulatif');
  // The visit shows with the sale blocks' code (plugins-phase-1-sdk rule 54, loop t20 UI20-1): the button is live once they are there.
  const validate = await screen.findByRole('button', { name: 'Valider et terminer' });
  await waitFor(() => expect(validate).toBeEnabled());
  fireEvent.click(validate);
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  const body = reservationsApi.commitResourceVisit.mock.calls[0][1];
  expect(body.invoice).toBe(false);
  expect(body.payment).toBeNull();
  expect(reservationsApi.issueResourceBookingInvoice).not.toHaveBeenCalled();
});

test('rule 45 — « Créer la facture » is the explicit choice: the commit goes with invoice true', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(paidBefore(CHEQUE));
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: paidBefore(CHEQUE, true), invoice: { ok: true, number: 'F-1' } });
  const onDone = vi.fn();
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={onDone} />);
  await goToStep('Récapitulatif');
  fireEvent.click(await screen.findByRole('button', { name: 'Créer la facture' }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(reservationsApi.commitResourceVisit).toHaveBeenCalledTimes(1);
  expect(reservationsApi.commitResourceVisit.mock.calls[0][1].invoice).toBe(true);
});
