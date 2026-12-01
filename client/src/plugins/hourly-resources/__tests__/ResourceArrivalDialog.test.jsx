// specs/sas/outside-booking-sas.md rules 1, 9, 10, 13, 21, specs/resources/outside-booking-fiche-page.md rules 31, 35 and specs/resources/resource-booking-pricing-and-invoicing.md rules 25, 30-31 — the mini SAS of an outside client: the session and its
// price lines, the offered time, one commit with the payment and the invoice, « Pas maintenant », and a refused invoice that keeps the rest.
// specs/tech/server-test-isolation.md rules 16, 17 — these walks run under the client suite's one 30 s budget.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import api from '../../../api';
import { BOOKING, visitPayload, fakeQuote, goToStep } from './arrivalVisitFixtures';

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

test('rules 31, 35 — the session and its price lines, the offered time on « Prestations », the payment and the invoice on the recap, in the stay SAS wizard', async () => {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Prestations');
  expect(await screen.findByText('Jour · 18:00–19:00 · 1 h × 50,00 €')).toBeInTheDocument();
  expect(screen.getByText('Prestations réservées')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Plus 15 minutes' })).toBeInTheDocument();
  expect(screen.getByText('2 sur 4')).toBeInTheDocument();
  await goToStep('Récapitulatif');
  expect(screen.getByText('Reste à payer')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'CB / Chèque' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  await waitFor(() => expect(screen.getByText('Créer la facture dans Qonto')).toBeInTheDocument());
});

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

test('rules 13, 21, 31 — offering 15 minutes asks the server again; one commit carries the offered time, the payment and the invoice', async () => {
  const onDone = vi.fn();
  api.commitResourceVisit.mockResolvedValue({ visit: visitPayload({ booking: { ...BOOKING, arrived: true } }), invoice: { ok: true, number: 'F-1' } });
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={onDone} />);
  await goToStep('Prestations');
  await screen.findByText('Jour · 18:00–19:00 · 1 h × 50,00 €');
  fireEvent.click(screen.getByRole('button', { name: 'Plus 15 minutes' }));
  await waitFor(() => expect(api.quoteResourceVisit).toHaveBeenLastCalledWith(5, expect.objectContaining({ offeredMinutes: 15 }), expect.anything()));
  await goToStep('Récapitulatif');
  await screen.findAllByText(/107,50/);
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  const [id, body] = api.commitResourceVisit.mock.calls[0];
  expect(id).toBe(5);
  expect(body.offeredMinutes).toBe(15);
  expect(body.acceptedTotalCents).toBe(10750);
  expect(body.invoice).toBe(true);
  expect(body.payment.tenders).toEqual([{ method: 'card', amountCents: 10750, internal: false }]);
});

test('rules 21, 31 — « Pas maintenant » (the default) commits the arrival alone, with no payment and no invoice', async () => {
  api.commitResourceVisit.mockResolvedValue({ visit: visitPayload({ booking: { ...BOOKING, arrived: true } }), invoice: null });
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  expect(screen.getByText(/La séance reste due/)).toBeInTheDocument();
  await goToStep('Récapitulatif');
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  await waitFor(() => expect(api.commitResourceVisit).toHaveBeenCalled());
  const body = api.commitResourceVisit.mock.calls[0][1];
  expect(body.payment).toBeNull();
  expect(body.invoice).toBe(false);
});

test('rule 31 — « Payé en liquide » settles the whole remainder on the internal till, with no invoice offered', async () => {
  api.commitResourceVisit.mockResolvedValue({ visit: visitPayload({ booking: { ...BOOKING, arrived: true } }), invoice: null });
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  fireEvent.click(screen.getByRole('button', { name: 'Payé en liquide' }));
  expect(screen.getByText('Encaissé en caisse interne (hors comptabilité).')).toBeInTheDocument();
  await goToStep('Récapitulatif');
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  await waitFor(() => expect(api.commitResourceVisit).toHaveBeenCalled());
  const body = api.commitResourceVisit.mock.calls[0][1];
  expect(body.payment.tenders).toEqual([{ method: 'cash', amountCents: 12000, internal: true }]);
  expect(body.invoice).toBe(false);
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
