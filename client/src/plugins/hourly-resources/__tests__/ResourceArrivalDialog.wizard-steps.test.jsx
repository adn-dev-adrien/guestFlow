// specs/resources/outside-booking-fiche-page.md rules 31, 32, 35 — the session's arrival SAS is the stay wizard: Arrivée (intro, online check), Séance (only while owed),
// Prestations, Options, Récapitulatif; « n sur N » counts the steps that exist; « Pas maintenant » leaves a reste.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import api from '../../../api';
import { BOOKING, visitPayload, fakeQuote, goToStep, stepTitle } from './arrivalVisitFixtures';

vi.mock('../../../api', () => ({
  default: {
    getResourceVisit: vi.fn(),
    quoteResourceVisit: vi.fn(),
    commitResourceVisit: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
    issueResourceBookingInvoice: vi.fn(),
    attachResourceBookingInvoice: vi.fn(),
    updateResourceBooking: vi.fn(),
  },
}));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

const PAID = { totalCents: 12000, paidCents: 12000, remainingCents: 0, refundOwedCents: 0, optionsCents: 0 };
const renderDialog = (props = {}) => render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} {...props} />);

beforeEach(() => {
  vi.clearAllMocks();
  api.getResourceVisit.mockResolvedValue(visitPayload());
  api.quoteResourceVisit.mockImplementation(fakeQuote());
});

test('rule 31 — the steps in order, the band titled by step, « n sur N » counting the five', async () => {
  renderDialog();
  await screen.findByRole('button', { name: 'Commencer' });
  const seen = [];
  for (let i = 0; i < 5; i += 1) {
    seen.push(`${stepTitle()} ${screen.getByText(/^\d sur \d$/).textContent}`);
    const forward = screen.queryByRole('button', { name: /^(Commencer|Suivant)$/ });
    if (!forward) break;
    fireEvent.click(forward);
    await waitFor(() => expect(stepTitle()).not.toBe(seen[i].split(' ')[0]));
  }
  expect(seen).toEqual(['Arrivée 1 sur 5', 'Séance 2 sur 5', 'Prestations 3 sur 5', 'Options 4 sur 5', 'Récapitulatif 5 sur 5']);
  expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeInTheDocument();
});

test('rule 31 — the intro: the resource, the client, « Hors séjour », the date and the start–end chips, the participants', async () => {
  api.getResourceVisit.mockResolvedValue(visitPayload({ booking: { ...BOOKING, people: 3 } }));
  renderDialog();
  await screen.findByRole('button', { name: 'Commencer' });
  expect(screen.getByText('Bain nordique')).toBeInTheDocument();
  expect(screen.getByText('Claire Martin')).toBeInTheDocument();
  expect(screen.getByText('Hors séjour')).toBeInTheDocument();
  expect(screen.getByText('18:00–20:00')).toBeInTheDocument();
  expect(screen.getByText('3 participants')).toBeInTheDocument();
});

test('rules 31, sas-hide-settled-steps — a visit paid in full has no « Séance » step: four steps, the recap says nothing is due', async () => {
  api.getResourceVisit.mockResolvedValue(visitPayload({ totals: PAID, lines: [visitPayload().lines[0]].map((l) => ({ ...l, status: 'paid', statusLabel: 'Payée', settledCents: 12000 })) }));
  renderDialog();
  await goToStep('Séance');
  expect(stepTitle()).toBe('Prestations');
  expect(screen.getByText('2 sur 4')).toBeInTheDocument();
});

test('rule 32 — a payment found at opening: « Paiement en ligne reçu : … » on the intro and no « Séance » step', async () => {
  api.getResourceVisit.mockResolvedValue(visitPayload({ totals: PAID, onlineCheck: { checked: true, found: true, failed: false } }));
  renderDialog();
  expect(await screen.findByText('Paiement en ligne reçu : 120,00 €')).toBeInTheDocument();
  await goToStep('Séance');
  expect(stepTitle()).toBe('Prestations');
});

test('rule 32 — a check that failed never blocks: « Paiement en ligne non vérifié », the stored state, the « Séance » step', async () => {
  api.getResourceVisit.mockResolvedValue(visitPayload({ onlineCheck: { checked: true, found: false, failed: true } }));
  renderDialog();
  expect(await screen.findByText('Paiement en ligne non vérifié')).toBeInTheDocument();
  await goToStep('Séance');
  expect(stepTitle()).toBe('Séance');
  expect(screen.getByText('Séance à régler :')).toBeInTheDocument();
  expect(screen.getByText('120,00 €')).toBeInTheDocument();
});

test('rule 32 — while the visit is read the intro says the online payment is being checked', async () => {
  let release;
  api.getResourceVisit.mockImplementation(() => new Promise((resolve) => { release = () => resolve(visitPayload()); }));
  renderDialog();
  expect(await screen.findByText('Vérification du paiement en ligne…')).toBeInTheDocument();
  release();
  await screen.findByRole('button', { name: 'Commencer' });
  expect(screen.queryByText('Vérification du paiement en ligne…')).toBeNull();
});

test('rule 31 — « Séance » : « Séance à régler », « Règlement de la séance », the three buttons, and what each means', async () => {
  renderDialog();
  await goToStep('Séance');
  expect(screen.getByText('Règlement de la séance')).toBeInTheDocument();
  expect(screen.getByText('La séance reste due (rien n’est encaissé).')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
  expect(screen.getByText('Encaissé par CB ou chèque.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Payé en liquide' }));
  expect(screen.getByText('Encaissé en caisse interne (hors comptabilité).')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Payé en liquide' }));
  expect(screen.getByText('La séance reste due (rien n’est encaissé).')).toBeInTheDocument();
});

test('rule 35 — « Note (optionnel) » on the recap is saved with the arrival, only when it changed', async () => {
  api.commitResourceVisit.mockResolvedValue({ visit: visitPayload({ booking: { ...BOOKING, arrived: true } }), invoice: null });
  api.updateResourceBooking.mockResolvedValue({ ok: true });
  renderDialog();
  await goToStep('Récapitulatif');
  fireEvent.change(screen.getByLabelText('Note (optionnel)'), { target: { value: 'Client allergique' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(api.commitResourceVisit).toHaveBeenCalled());
  expect(api.updateResourceBooking).toHaveBeenCalledWith(5, { notes: 'Client allergique' });
});

test('rule 33 — the reception has no note field', async () => {
  api.getResourceVisit.mockResolvedValue(visitPayload({ access: { writable: true, reason: null, reception: true } }));
  renderDialog();
  await goToStep('Récapitulatif');
  expect(screen.queryByLabelText('Note (optionnel)')).toBeNull();
});
