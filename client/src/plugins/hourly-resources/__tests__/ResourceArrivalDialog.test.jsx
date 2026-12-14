// specs/sas/outside-booking-sas.md rule 9 and specs/resources/resource-booking-pricing-and-invoicing.md rule 25 — the mini SAS of an outside client asks nothing of the client,
// and a refused invoice keeps the rest. The stay SAS wizard walk lives in ResourceArrivalDialog.stay-sas-wizard.test.jsx.
// specs/tech/server-test-isolation.md rules 16, 17 — these walks run under the client suite's one 30 s budget.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import { BOOKING, visitPayload, fakeQuote, goToStep } from './arrivalVisitFixtures';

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
  reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote());
});

const finish = () => screen.getByRole('button', { name: 'Valider et terminer' });

test('rule 9 — the mini SAS asks nothing of the client: no name, phone, e-mail or address field, the invoice takes the client record’s address', async () => {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Arrivée');
  expect(await screen.findByText('Claire Martin')).toBeInTheDocument();
  expect(screen.queryByLabelText(/téléphone|nom|prénom|adresse e-mail/i)).toBeNull();
  await goToStep('Récapitulatif');
  // The invoice's address is the client record's (outside-booking-client-record rule 20): no address field, with or without an invoice.
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  await screen.findByText('Créer la facture dans Qonto');
  expect(screen.queryByLabelText('Code postal')).toBeNull();
});

test('rule 25 — Qonto asks for the address: the commit stays, the client’s address is asked on his card, « Créer la facture » retries', async () => {
  const onDone = vi.fn();
  const paid = visitPayload({
    booking: { ...BOOKING, arrived: true, paid: true, payment: { paidAt: '2099-02-13', label: 'CB', onTheBooks: true, hasCard: true, tenders: [] } },
    totals: { totalCents: 12000, paidCents: 12000, remainingCents: 0, refundOwedCents: 0, optionsCents: 0 },
  });
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: paid, invoice: { ok: false, code: 'QONTO_NEEDS_ADDRESS', error: 'adresse' } });
  reservationsApi.issueResourceBookingInvoice.mockResolvedValue({});
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={onDone} />);
  await goToStep('Récapitulatif');
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  expect(await screen.findByText('Paiement enregistré. La facture n\'a pas été créée : Qonto demande l\'adresse du client (à compléter sur sa fiche).')).toBeInTheDocument();
  expect(onDone).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole('button', { name: 'Créer la facture' }).pop());
  await waitFor(() => expect(reservationsApi.issueResourceBookingInvoice).toHaveBeenCalledWith(5));
  expect(onDone).toHaveBeenCalled();
});
