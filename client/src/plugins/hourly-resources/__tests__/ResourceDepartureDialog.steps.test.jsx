// specs/resources/outside-booking-fiche-page.md rule 39 — the departure SAS of a session: its steps (Départ → Pendant la séance → Serviettes / peignoirs → Éléments manquants on « Non » →
// Récapitulatif), the quote-driven total, the settlement choice, the commit payload and the reception's lock.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceDepartureDialog from '../ResourceDepartureDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import {
  departurePayload, fakeDepartureQuote, goToStep, stepTitle,
} from './departureFixtures';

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
beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getResourceDeparture.mockResolvedValue({ departure: departurePayload() });
  reservationsApi.quoteResourceDeparture.mockImplementation(fakeDepartureQuote());
  reservationsApi.commitResourceDeparture.mockResolvedValue({ departure: departurePayload() });
  reservationsApi.searchResourceVisitArticles.mockResolvedValue({ groups: [] });
});

const open = (props = {}) => render(<ResourceDepartureDialog open bookingId={5} onClose={() => {}} onDone={onDone} {...props} />);
const forward = () => fireEvent.click(screen.getByRole('button', { name: /^(Commencer|Suivant)$/ }));

test('rule 39 — the intro is « Départ »: client, « Hors séjour », the end time, the participants; the wizard has the stay’s blue header', async () => {
  open();
  await goToStep('Départ');
  expect(await screen.findByText('Claire Martin')).toBeInTheDocument();
  expect(screen.getByText('Hors séjour')).toBeInTheDocument();
  expect(screen.getByText('DÉPART')).toBeInTheDocument();
  expect(screen.getByText('20:00')).toBeInTheDocument();
  expect(screen.getByText('2 participants')).toBeInTheDocument();
});

test('rule 39 — the steps in order; « Oui » skips « Éléments manquants », « Non » opens the priced list', async () => {
  open();
  await goToStep('Départ');
  forward();
  await waitFor(() => expect(stepTitle()).toBe('Pendant la séance'));
  forward();
  await waitFor(() => expect(stepTitle()).toBe('Serviettes / peignoirs'));
  expect(screen.getByText(/tous rendus/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Non' }));
  await waitFor(() => expect(stepTitle()).toBe('Éléments manquants'));
  expect(screen.getByText('Serviette de bain')).toBeInTheDocument();
  expect(screen.getByText('Peignoir')).toBeInTheDocument();
  expect(screen.getByText('3,00 € l’unité')).toBeInTheDocument();
});

test('rule 39 — « Oui » goes straight to the recap: nothing to bill, nothing to collect, no settlement', async () => {
  open();
  await goToStep('Serviettes / peignoirs');
  fireEvent.click(screen.getByRole('button', { name: 'Oui' }));
  await waitFor(() => expect(stepTitle()).toBe('Récapitulatif'));
  expect(screen.getByText('Rien à facturer en fin de séance.')).toBeInTheDocument();
  expect(screen.getByText('Rien à encaisser.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'CB / Chèque' })).toBeNull();
});

test('rule 39 — an option and a missing item are quoted by the server: the recap lines and the total are its answer, the commit carries them and the card payment', async () => {
  open();
  await goToStep('Pendant la séance');
  fireEvent.click(await screen.findByLabelText('Bière locale'));
  await waitFor(() => expect(reservationsApi.quoteResourceDeparture).toHaveBeenLastCalledWith(5, { options: [{ articleRef: 'option:7', quantity: 1, offered: false }], missing: [] }, expect.anything()));
  forward();
  await waitFor(() => expect(stepTitle()).toBe('Serviettes / peignoirs'));
  fireEvent.click(screen.getByRole('button', { name: 'Non' }));
  await waitFor(() => expect(stepTitle()).toBe('Éléments manquants'));
  fireEvent.click(within(screen.getByText('Peignoir').closest('div').parentElement).getByRole('button', { name: '+' }));
  await waitFor(() => expect(reservationsApi.quoteResourceDeparture).toHaveBeenLastCalledWith(5, expect.objectContaining({ missing: [{ itemId: 32, quantity: 1 }] }), expect.anything()));
  forward();
  await waitFor(() => expect(stepTitle()).toBe('Récapitulatif'));
  await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('18,50'));
  expect(screen.getByText('Bière locale')).toBeInTheDocument();
  expect(screen.getByText('Peignoir')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(reservationsApi.commitResourceDeparture).toHaveBeenCalled());
  const body = reservationsApi.commitResourceDeparture.mock.calls[0][1];
  expect(body.options).toEqual([{ articleRef: 'option:7', quantity: 1, offered: false }]);
  expect(body.missing).toEqual([{ itemId: 32, quantity: 1 }]);
  expect(body.version).toBe(3);
  expect(body.acceptedTotalCents).toBe(12000 + 650 + 1200);
  expect(body.payment.tenders).toEqual([expect.objectContaining({ method: 'card', amountCents: 1850 })]);
  await waitFor(() => expect(onDone).toHaveBeenCalled());
});

test('rule 39 — « Pas maintenant » commits no payment; the departure is recorded with what stays owed', async () => {
  open();
  await goToStep('Pendant la séance');
  fireEvent.click(await screen.findByLabelText('Limonade'));
  forward();
  await waitFor(() => expect(stepTitle()).toBe('Serviettes / peignoirs'));
  fireEvent.click(screen.getByRole('button', { name: 'Oui' }));
  await waitFor(() => expect(stepTitle()).toBe('Récapitulatif'));
  await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('4,00'));
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(reservationsApi.commitResourceDeparture).toHaveBeenCalled());
  expect(reservationsApi.commitResourceDeparture.mock.calls[0][1].payment).toBeUndefined();
});

test('rule 39 — a session and an arrival complement still owed are recalled first and collected with the end, the total being the server’s `collect.totalCents`', async () => {
  const owed = departurePayload({ sessionOwedCents: 5000, collect: { sessionCents: 5000, arrivalCents: 400, endCents: 0, totalCents: 5400 } });
  reservationsApi.getResourceDeparture.mockResolvedValue({ departure: owed });
  reservationsApi.quoteResourceDeparture.mockImplementation(fakeDepartureQuote(owed));
  open();
  await goToStep('Serviettes / peignoirs');
  fireEvent.click(screen.getByRole('button', { name: 'Oui' }));
  await waitFor(() => expect(stepTitle()).toBe('Récapitulatif'));
  expect(screen.getByText('Séance (non réglée)')).toBeInTheDocument();
  expect(screen.getByText('Complément d’arrivée (non réglé)')).toBeInTheDocument();
  expect(screen.getByTestId('remaining')).toHaveTextContent('54,00');
  fireEvent.click(screen.getByRole('button', { name: 'Payé en liquide' }));
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(reservationsApi.commitResourceDeparture).toHaveBeenCalled());
  expect(reservationsApi.commitResourceDeparture.mock.calls[0][1].payment.tenders).toEqual([expect.objectContaining({ method: 'cash', amountCents: 5400, internal: true })]);
});

test('rule 40 — locked for the reception: the intro says why and offers « Fermer » only; no commit', async () => {
  reservationsApi.getResourceDeparture.mockResolvedValue({ departure: departurePayload({ departure: { done: true, departedAt: 'x', arrived: true, due: false, lock: 'done' } }) });
  open();
  await goToStep('Départ');
  expect(await screen.findByText('Départ déjà fait — modification réservée à l\'administrateur')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Commencer' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Fermer' })).toBeInTheDocument();
});

test('rule 39 — a refused commit keeps the SAS open and says the server’s reason', async () => {
  reservationsApi.commitResourceDeparture.mockRejectedValue(Object.assign(new Error('Facturée : le départ ne se modifie plus.'), { code: 'BOOKING_INVOICED' }));
  open();
  await goToStep('Serviettes / peignoirs');
  fireEvent.click(screen.getByRole('button', { name: 'Oui' }));
  await waitFor(() => expect(stepTitle()).toBe('Récapitulatif'));
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  expect(await screen.findByText('Facturée : le départ ne se modifie plus.')).toBeInTheDocument();
  expect(onDone).not.toHaveBeenCalled();
});
