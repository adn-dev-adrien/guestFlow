// specs/resources/outside-booking-fiche-page.md rule 39 (amended 2026-12-01) — the departure SAS of an invoiced visit shows the steps read-only (no adds, no settlement) yet offers
// « Valider et terminer » (the departure mark alone); and « Envoyer un lien de paiement » first writes the added lines WITHOUT stamping the departure, then mints the link.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceDepartureDialog from '../ResourceDepartureDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import { departurePayload, fakeDepartureQuote, goToStep, stepTitle } from './departureFixtures';

vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getResourceDeparture: vi.fn(),
    quoteResourceDeparture: vi.fn(),
    commitResourceDeparture: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
    mintVisitPaymentLink: vi.fn(),
    emailVisitPaymentLink: vi.fn(),
    withdrawVisitPaymentLink: vi.fn(),
  },
}));

const onDone = vi.fn();
const open = () => render(<ResourceDepartureDialog open bookingId={5} onClose={() => {}} onDone={onDone} />);

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getResourceDeparture.mockResolvedValue({ departure: departurePayload() });
  reservationsApi.quoteResourceDeparture.mockImplementation(fakeDepartureQuote());
  reservationsApi.commitResourceDeparture.mockResolvedValue({ departure: departurePayload() });
  reservationsApi.searchResourceVisitArticles.mockResolvedValue({ groups: [] });
  reservationsApi.mintVisitPaymentLink.mockResolvedValue({});
});

test('rule 39 — invoiced visit: no « Pendant la séance » step, the reason is shown, « Valider et terminer » commits the mark alone', async () => {
  const access = { writable: false, reason: 'Facturée : nouvelle vente séparée.', reception: false, departureMark: true };
  reservationsApi.getResourceDeparture.mockResolvedValue({ departure: departurePayload({ access, invoice: { number: 'F-1', cancelled: false } }) });
  open();
  await goToStep('Départ');
  fireEvent.click(await screen.findByRole('button', { name: 'Commencer' }));
  await waitFor(() => expect(stepTitle()).toBe('Récapitulatif'));
  expect(await screen.findByText('Facturée : nouvelle vente séparée.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'CB / Chèque' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(reservationsApi.commitResourceDeparture).toHaveBeenCalled());
  const body = reservationsApi.commitResourceDeparture.mock.calls[0][1];
  expect([body.options, body.missing, body.payment]).toEqual([undefined, undefined, undefined]);
  await waitFor(() => expect(onDone).toHaveBeenCalled());
});

test('rule 39 — the payment link with lines added: the lines are written with stamp:false, then the link is minted; the departure is not stamped', async () => {
  const owed = departurePayload({ paymentLink: { available: true, reason: null, email: null, open: null } });
  reservationsApi.getResourceDeparture.mockResolvedValue({ departure: owed });
  reservationsApi.quoteResourceDeparture.mockImplementation(fakeDepartureQuote(owed));
  open();
  await goToStep('Pendant la séance');
  fireEvent.click(await screen.findByLabelText('Bière locale'));
  await waitFor(() => expect(reservationsApi.quoteResourceDeparture).toHaveBeenCalled());
  await goToStep('Serviettes / peignoirs');
  fireEvent.click(screen.getByRole('button', { name: 'Oui' }));
  await waitFor(() => expect(stepTitle()).toBe('Récapitulatif'));
  await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('6,50'));
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer un lien de paiement' }));
  await waitFor(() => expect(reservationsApi.mintVisitPaymentLink).toHaveBeenCalled());
  expect(reservationsApi.commitResourceDeparture).toHaveBeenCalledTimes(1);
  expect(reservationsApi.commitResourceDeparture.mock.calls[0][1]).toEqual(expect.objectContaining({ stamp: false, options: [{ articleRef: 'option:7', quantity: 1, offered: false }] }));
  expect(reservationsApi.commitResourceDeparture.mock.invocationCallOrder[0]).toBeLessThan(reservationsApi.mintVisitPaymentLink.mock.invocationCallOrder[0]);
  expect(onDone).not.toHaveBeenCalled();
});
