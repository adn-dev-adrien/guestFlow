// specs/resources/outside-booking-fiche-page.md rules 31, 35, specs/sas/outside-booking-sas.md rules 1, 10, 13, 21 and specs/resources/resource-booking-pricing-and-invoicing.md rules 30-31 — the outside client's arrival in the stay SAS wizard:
// the session and its price lines, the offered time on « Prestations », the payment and the invoice on the recap, « Pas maintenant » and « Payé en liquide ».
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

test('rules 13, 21, 31 — offering 15 minutes asks the server again; one commit carries the offered time, the payment and the invoice', async () => {
  const onDone = vi.fn();
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: visitPayload({ booking: { ...BOOKING, arrived: true } }), invoice: { ok: true, number: 'F-1' } });
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={onDone} />);
  await goToStep('Prestations');
  await screen.findByText('Jour · 18:00–19:00 · 1 h × 50,00 €');
  fireEvent.click(screen.getByRole('button', { name: 'Plus 15 minutes' }));
  await waitFor(() => expect(reservationsApi.quoteResourceVisit).toHaveBeenLastCalledWith(5, expect.objectContaining({ offeredMinutes: 15 }), expect.anything()));
  await goToStep('Récapitulatif');
  await screen.findAllByText(/107,50/);
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  const [id, body] = reservationsApi.commitResourceVisit.mock.calls[0];
  expect(id).toBe(5);
  expect(body.offeredMinutes).toBe(15);
  expect(body.acceptedTotalCents).toBe(10750);
  expect(body.invoice).toBe(true);
  expect(body.payment.tenders).toEqual([{ method: 'card', amountCents: 10750, internal: false }]);
});

test('rules 21, 31 — « Pas maintenant » (the default) commits the arrival alone, with no payment and no invoice', async () => {
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: visitPayload({ booking: { ...BOOKING, arrived: true } }), invoice: null });
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  expect(screen.getByText(/La séance reste due/)).toBeInTheDocument();
  await goToStep('Récapitulatif');
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  await waitFor(() => expect(reservationsApi.commitResourceVisit).toHaveBeenCalled());
  const body = reservationsApi.commitResourceVisit.mock.calls[0][1];
  expect(body.payment).toBeNull();
  expect(body.invoice).toBe(false);
});

test('rule 31 — « Payé en liquide » settles the whole remainder on the internal till, with no invoice offered', async () => {
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: visitPayload({ booking: { ...BOOKING, arrived: true } }), invoice: null });
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  fireEvent.click(screen.getByRole('button', { name: 'Payé en liquide' }));
  expect(screen.getByText('Encaissé en caisse interne (hors comptabilité).')).toBeInTheDocument();
  await goToStep('Récapitulatif');
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  await waitFor(() => expect(reservationsApi.commitResourceVisit).toHaveBeenCalled());
  const body = reservationsApi.commitResourceVisit.mock.calls[0][1];
  expect(body.payment.tenders).toEqual([{ method: 'cash', amountCents: 12000, internal: true }]);
  expect(body.invoice).toBe(false);
});
