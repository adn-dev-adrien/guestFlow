// specs/sas/outside-booking-sas.md rule 9 and specs/resources/resource-booking-pricing-and-invoicing.md rule 25 — the mini SAS of an outside client asks nothing of the client,
// and a refused invoice keeps the rest. The stay SAS wizard walk lives in ResourceArrivalDialog.stay-sas-wizard.test.jsx.
// specs/tech/server-test-isolation.md rules 16, 17 — these walks run under the client suite's one 30 s budget.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import api from '../../../api';
import { BOOKING, visitPayload, fakeQuote, goToStep } from './arrivalVisitFixtures';

// The arrival dialog reads the plugins' arrival steps (`useSlot`); with no AuthProvider here, no plugin contributes.
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../../api', () => ({
  default: {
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
  api.getResourceVisit.mockResolvedValue(visitPayload());
  api.quoteResourceVisit.mockImplementation(fakeQuote());
});

const finish = () => screen.getByRole('button', { name: 'Valider et terminer' });

test('rule 9 — the mini SAS asks nothing of the client: no name, phone or address field, only the optional billing address of an invoice', async () => {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Arrivée');
  expect(await screen.findByText('Claire Martin')).toBeInTheDocument();
  expect(screen.queryByLabelText(/téléphone|nom|prénom|adresse e-mail/i)).toBeNull();
  await goToStep('Récapitulatif');
  // The billing address belongs to the invoice (checked for a card): without an invoice, no address is asked. The checkbox follows the
  // server's answer to the quote carrying the payment (outside-booking-sas rule 54), so it is awaited.
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  expect(await screen.findByLabelText('Code postal')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Pas maintenant' }));
  expect(screen.queryByLabelText('Code postal')).toBeNull();
});

test('rule 25 — Qonto asks for the address: the commit stays, the address opens, « Créer la facture » retries', async () => {
  const onDone = vi.fn();
  const paid = visitPayload({
    booking: { ...BOOKING, arrived: true, paid: true, payment: { paidAt: '2099-02-13', label: 'CB', onTheBooks: true, hasCard: true, tenders: [] } },
    totals: { totalCents: 12000, paidCents: 12000, remainingCents: 0, refundOwedCents: 0, optionsCents: 0 },
  });
  api.commitResourceVisit.mockResolvedValue({ visit: paid, invoice: { ok: false, code: 'QONTO_NEEDS_ADDRESS', error: 'adresse' } });
  api.issueResourceBookingInvoice.mockResolvedValue({});
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={onDone} />);
  await goToStep('Récapitulatif');
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  expect(await screen.findByText('Paiement enregistré. La facture n\'a pas été créée : Qonto demande l\'adresse de facturation.')).toBeInTheDocument();
  expect(onDone).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Code postal'), { target: { value: '07000' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Créer la facture' }).pop());
  await waitFor(() => expect(api.issueResourceBookingInvoice).toHaveBeenCalledWith(5, { billing: { street: '', postcode: '07000', city: '' } }));
  expect(onDone).toHaveBeenCalled();
});
