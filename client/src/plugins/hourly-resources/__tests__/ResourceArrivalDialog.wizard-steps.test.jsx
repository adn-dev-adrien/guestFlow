// specs/resources/outside-booking-fiche-page.md rules 31, 32, 35 — the session's arrival SAS is the stay wizard: Arrivée (intro, online check),
// Prestations, Options, Récapitulatif; « n sur N » counts the steps that exist; « Pas maintenant » leaves a reste.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import { BOOKING, visitPayload, fakeQuote, goToStep, stepTitle } from './arrivalVisitFixtures';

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
    updateResourceBooking: vi.fn(),
  },
}));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

const PAID = { totalCents: 12000, paidCents: 12000, remainingCents: 0, refundOwedCents: 0, optionsCents: 0 };
const renderDialog = (props = {}) => render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} {...props} />);

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload());
  reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote());
});

test('rule 31 — the steps in order, the band titled by step, « n sur N » counting the four', async () => {
  renderDialog();
  await screen.findByRole('button', { name: 'Commencer' });
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    seen.push(`${stepTitle()} ${screen.getByText(/^\d sur \d$/).textContent}`);
    const forward = screen.queryByRole('button', { name: /^(Commencer|Suivant)$/ });
    if (!forward) break;
    fireEvent.click(forward);
    await waitFor(() => expect(stepTitle()).not.toBe(seen[i].split(' ')[0]));
  }
  expect(seen).toEqual(['Arrivée 1 sur 4', 'Prestations 2 sur 4', 'Options 3 sur 4', 'Récapitulatif 4 sur 4']);
  expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeInTheDocument();
});

test('rule 31 — the intro: the resource, the client, « Hors séjour », the date and the start–end chips, the participants', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload({ booking: { ...BOOKING, people: 3 } }));
  renderDialog();
  await screen.findByRole('button', { name: 'Commencer' });
  expect(screen.getByText('Bain nordique')).toBeInTheDocument();
  expect(screen.getByText('Claire Martin')).toBeInTheDocument();
  expect(screen.getByText('Hors séjour')).toBeInTheDocument();
  expect(screen.getByText('18:00–20:00')).toBeInTheDocument();
  expect(screen.getByText('3 participants')).toBeInTheDocument();
});

test('rule 31 (one summary) — a visit paid in full: four steps, the recap says nothing is due', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload({ totals: PAID, lines: [visitPayload().lines[0]].map((l) => ({ ...l, status: 'paid', statusLabel: 'Payée', settledCents: 12000 })) }));
  renderDialog();
  await goToStep('Prestations');
  expect(screen.getByText('2 sur 4')).toBeInTheDocument();
  await goToStep('Récapitulatif');
  expect(screen.getByText('Rien à encaisser.')).toBeInTheDocument();
});

test('rule 32 — a payment found at opening: « Paiement en ligne reçu : … » on the intro, nothing to settle on the recap', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload({ totals: PAID, onlineCheck: { checked: true, found: true, failed: false } }));
  renderDialog();
  expect(await screen.findByText('Paiement en ligne reçu : 120,00 €')).toBeInTheDocument();
  await goToStep('Récapitulatif');
  expect(screen.getByText('Rien à encaisser.')).toBeInTheDocument();
});

test('rule 32 — a check that failed never blocks: « Paiement en ligne non vérifié » on the intro, the stored state owed on the recap', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload({ onlineCheck: { checked: true, found: false, failed: true } }));
  renderDialog();
  expect(await screen.findByText('Paiement en ligne non vérifié')).toBeInTheDocument();
  await goToStep('Récapitulatif');
  expect(screen.getByTestId('remaining')).toHaveTextContent('120,00 €');
});

test('rule 32 — while the visit is read the intro says the online payment is being checked', async () => {
  let release;
  reservationsApi.getResourceVisit.mockImplementation(() => new Promise((resolve) => { release = () => resolve(visitPayload()); }));
  renderDialog();
  expect(await screen.findByText('Vérification du paiement en ligne…')).toBeInTheDocument();
  release();
  await screen.findByRole('button', { name: 'Commencer' });
  expect(screen.queryByText('Vérification du paiement en ligne…')).toBeNull();
});

test('rule 31 (one summary) — no « Séance » page: the recap settles the owed amount, « Règlement de la séance », the buttons, and what each means', async () => {
  renderDialog();
  await goToStep('Prestations');
  expect(screen.queryByText('Séance à régler :')).toBeNull();
  await goToStep('Récapitulatif');
  expect(screen.queryByText('Séance à régler :')).toBeNull();
  expect(screen.getByTestId('remaining')).toHaveTextContent('120,00 €');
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
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: visitPayload({ booking: { ...BOOKING, arrived: true } }), invoice: null });
  reservationsApi.updateResourceBooking.mockResolvedValue({ ok: true });
  renderDialog();
  await goToStep('Récapitulatif');
  fireEvent.change(screen.getByLabelText('Note (optionnel)'), { target: { value: 'Client allergique' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(reservationsApi.commitResourceVisit).toHaveBeenCalled());
  expect(reservationsApi.updateResourceBooking).toHaveBeenCalledWith(5, { notes: 'Client allergique' });
});

test('rule 33 — the reception has no note field', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload({ access: { writable: true, reason: null, reception: true } }));
  renderDialog();
  await goToStep('Récapitulatif');
  expect(screen.queryByLabelText('Note (optionnel)')).toBeNull();
});
