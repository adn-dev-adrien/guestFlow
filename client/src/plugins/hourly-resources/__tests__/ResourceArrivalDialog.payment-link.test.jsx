// specs/resources/outside-booking-fiche-page.md rule 34 (and specs/sas/outside-booking-sas.md rules 39-42) — « Envoyer un lien de paiement » in the session SAS: the click mints and shows the link
// with « Copier le lien » and « Envoyer par e-mail »; the e-mail leaves only on that click; then « Lien envoyé — en attente du paiement » and the operator goes on as with « Pas maintenant ».
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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
    mintVisitPaymentLink: vi.fn(),
    emailVisitPaymentLink: vi.fn(),
    withdrawVisitPaymentLink: vi.fn(),
  },
}));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

// date-literal-ok: the link's end is printed from the payload, the dialog compares it with no clock
const OPEN = { id: 9, url: 'https://pay.example/9', amountCents: 12000, expiresAt: '2099-02-20T10:00:00Z', expiresLabel: '20/02 à 10:00' };
const ready = { available: true, reason: null, email: 'claire@exemple.fr', hasEmail: true, open: null };
const withLink = (open) => visitPayload({ paymentLink: { ...ready, open } });

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getResourceVisit.mockResolvedValue(withLink(null));
  reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote());
  reservationsApi.mintVisitPaymentLink.mockResolvedValue({ visit: withLink(OPEN) });
  reservationsApi.emailVisitPaymentLink.mockResolvedValue({ visit: withLink(OPEN), recipientEmail: 'claire@exemple.fr' });
});

test('rule 34 — « Envoyer un lien de paiement » mints and shows the link; no e-mail leaves until « Envoyer par e-mail »', async () => {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer un lien de paiement' }));
  expect(await screen.findByText('https://pay.example/9')).toBeInTheDocument();
  expect(reservationsApi.mintVisitPaymentLink).toHaveBeenCalledWith(5);
  expect(screen.getByRole('button', { name: 'Copier le lien' })).toBeInTheDocument();
  expect(reservationsApi.emailVisitPaymentLink).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer par e-mail' }));
  await waitFor(() => expect(reservationsApi.emailVisitPaymentLink).toHaveBeenCalledWith(5, 9));
  expect(await screen.findByText('Lien envoyé — en attente du paiement')).toBeInTheDocument();
  // The operator goes on as with « Pas maintenant »: the reste stays owed, nothing is collected.
  expect(screen.getByText('La séance reste due (rien n’est encaissé).')).toBeInTheDocument();
});

test('rule 34 — the recap carries the same action; a settled choice and the link are kept apart', async () => {
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: visitPayload(), invoice: null });
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  expect(await screen.findByRole('button', { name: 'Envoyer un lien de paiement' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer un lien de paiement' }));
  await screen.findByText('https://pay.example/9');
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(reservationsApi.commitResourceVisit).toHaveBeenCalled());
  expect(reservationsApi.commitResourceVisit.mock.calls[0][1].payment).toBeNull();
});

test('rule 34 — an unavailable provider draws no link action', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload());
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  expect(screen.queryByRole('button', { name: 'Envoyer un lien de paiement' })).toBeNull();
});
