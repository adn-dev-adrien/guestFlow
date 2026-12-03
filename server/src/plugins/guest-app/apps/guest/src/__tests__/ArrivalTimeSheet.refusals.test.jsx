// specs/guest-app/guest-app-arrival-time.md §3 edge cases and §4.3 errors — every refusal names its next step: PRICE_CHANGED shows the new amount to accept again,
// TIME_UNAVAILABLE and SLOT_TAKEN reload what was listed and drop a stale choice, ARRIVAL_DONE closes the sheet and reads /me, TERMS_OUTDATED asks again, CARD_UNAVAILABLE
// leaves the note, a lost network keeps the Idempotency-Key, the others say why with the lodging's contacts.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OFFLINE, stubApi } from './guestFixtures';
import {
  BATH_QUOTE, BATH_SESSION, FREE_QUOTE, LISTING, PAID_QUOTE, arrivalRoutes, bodiesOf, openSheet,
} from './arrivalTimeFixtures';

const refusal = (status, code, message, details) => ({ status, error: { code, message, ...(details ? { details } : {}) } });
const toPay = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^14 h.*48,33 €/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
  await screen.findByRole('heading', { name: 'Arrivée anticipée' });
};
const accept = () => fireEvent.click(screen.getByRole('button', { name: /^Accepter et payer/ }));

describe('arrival sheet — the refusals', () => {
  it('PRICE_CHANGED: the quote is asked again — the new amount and the means of payment are the server\'s of now — and nothing is sent until it is accepted again', async () => {
    let saves = 0;
    const { calls } = stubApi(arrivalRoutes({
      'POST /arrival-time/quote': () => (saves === 0 ? PAID_QUOTE : { ...PAID_QUOTE, total: 52, totalLabel: '52 €', canCard: false }),
      'POST /arrival-time': () => { saves += 1; return saves === 1 ? refusal(409, 'PRICE_CHANGED', 'Le prix a changé.', { total: 52, totalLabel: '52 €' }) : { time: '14:00' }; },
    }));
    await openSheet();
    await toPay();
    accept();
    expect(await screen.findByText('Le montant a changé : 52 €. Vérifiez-le, puis acceptez à nouveau.')).toBeInTheDocument();
    expect(bodiesOf(calls, 'POST', '/arrival-time')).toHaveLength(1);
    expect(bodiesOf(calls, 'POST', '/arrival-time/quote')).toHaveLength(2);
    fireEvent.click(await screen.findByRole('button', { name: 'Accepter · 52 €' }));
    await waitFor(() => expect(bodiesOf(calls, 'POST', '/arrival-time')).toHaveLength(2));
    const [, second] = bodiesOf(calls, 'POST', '/arrival-time');
    expect([second.acceptedTotal, second.payment]).toEqual([52, 'note']);
  });

  it('CURRENT_CHANGED: the hour on the fiche moved since the list was read — the list is read again and the sheet starts over from the new hour', async () => {
    let reads = 0;
    const { calls } = stubApi(arrivalRoutes({
      'GET /arrival-time': () => { reads += 1; return reads === 1 ? LISTING : { ...LISTING, current: '17:00', currentLabel: '17 h' }; },
      'POST /arrival-time/quote': FREE_QUOTE,
      'POST /arrival-time': refusal(409, 'CURRENT_CHANGED', 'L’heure d’arrivée a été modifiée entre-temps : vérifiez-la.', { current: '17:00' }),
    }));
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^20 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer 20 h' }));
    expect(await screen.findByText('L’heure d’arrivée a été modifiée entre-temps : vérifiez-la.')).toBeInTheDocument();
    expect(bodiesOf(calls, 'POST', '/arrival-time')[0].expectedCurrent).toBe('16:00');
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.path === '/arrival-time')).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole('button', { name: /^17 h/ })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('TIME_UNAVAILABLE: the list is read again, the stale choice dropped, the server’s sentence shown', async () => {
    let reads = 0;
    const { calls } = stubApi(arrivalRoutes({
      'GET /arrival-time': () => { reads += 1; return reads === 1 ? LISTING : { ...LISTING, times: LISTING.times.filter((e) => e.time !== '14:00') }; },
      'POST /arrival-time/quote': PAID_QUOTE,
      'POST /arrival-time': refusal(409, 'TIME_UNAVAILABLE', 'Cette heure n’est plus disponible.', { times: [], availableFromLabel: '15 h' }),
    }));
    await openSheet();
    await toPay();
    accept();
    expect(await screen.findByText('Cette heure n’est plus disponible.')).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.path === '/arrival-time')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^14 h/ })).toBeNull());
    expect(screen.getByRole('button', { name: 'Choisir une heure' }) || true).toBeTruthy();
  });

  it('ARRIVAL_DONE: the sheet closes and /me is read again', async () => {
    const { calls } = stubApi(arrivalRoutes({ 'POST /arrival-time/quote': FREE_QUOTE, 'POST /arrival-time': refusal(409, 'ARRIVAL_DONE', 'Votre arrivée est déjà enregistrée.') }));
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^17 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer 17 h' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Heure d’arrivée' })).toBeNull());
    expect(calls.filter((c) => c.path === '/me').length).toBeGreaterThan(1);
  });

  it('ARRIVAL_CLOSED: the sentence and the lodging’s contacts', async () => {
    stubApi(arrivalRoutes({ 'POST /arrival-time/quote': refusal(409, 'ARRIVAL_CLOSED', 'L’heure d’arrivée ne peut plus être changée dans l’application.') }));
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^17 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer 17 h' }));
    expect(await screen.findByText('L’heure d’arrivée ne peut plus être changée dans l’application.')).toBeInTheDocument();
    expect(screen.getByText('Claire Morel')).toBeInTheDocument();
  });

  it('SLOT_TAKEN on the bath: the bath is quoted again, the old choice dropped', async () => {
    let quotes = 0;
    const { calls } = stubApi(arrivalRoutes({
      'GET /arrival-time': { ...LISTING, times: [...LISTING.times, { time: '18:30', label: '18 h 30', state: 'included', surcharge: 0, surchargeLabel: null, fullSurcharge: 0 }] },
      'POST /arrival-time/quote': () => { quotes += 1; return quotes === 3 ? { ...BATH_QUOTE, bath: { sessions: [{ ...BATH_SESSION, days: [{ ...BATH_SESSION.days[0], slots: [{ ...BATH_SESSION.days[0].slots[0], start: '18:30', end: '19:30', label: '18 h 30 – 19 h 30' }] }] }] } } : BATH_QUOTE; },
      'POST /arrival-time': refusal(409, 'SLOT_TAKEN', 'Ce créneau vient d’être pris.'),
    }));
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^18 h 30/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer 18 h 30' }));
    fireEvent.click(await screen.findByRole('button', { name: /^18 h – 19 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer les deux' }));
    expect(await screen.findByText('Ce créneau vient d’être pris.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^18 h 30 – 19 h 30/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Confirmer les deux' })).toBeDisabled();
    expect(bodiesOf(calls, 'POST', '/arrival-time/quote')).toHaveLength(3);
  });

  it('TERMS_OUTDATED: the quote is read again and the terms asked again', async () => {
    let quotes = 0;
    const terms = (versionId) => ({ activity: 'resource', label: 'Bain nordique', versionId, url: '/terms/resource' });
    const { calls } = stubApi(arrivalRoutes({
      'POST /arrival-time/quote': () => { quotes += 1; return { ...PAID_QUOTE, termsRequired: [terms(quotes === 1 ? 7 : 8)] }; },
      'POST /arrival-time': refusal(409, 'TERMS_OUTDATED', 'Les conditions générales ont changé.'),
    }));
    await openSheet();
    await toPay();
    fireEvent.click(screen.getByRole('checkbox'));
    accept();
    await waitFor(() => expect(quotes).toBe(2));
    await waitFor(() => expect(screen.getByRole('checkbox')).not.toBeChecked());
    expect(screen.getByRole('button', { name: /^Accepter et payer/ })).toBeDisabled();
    expect(bodiesOf(calls, 'POST', '/arrival-time')[0].acceptedTerms).toEqual([{ activity: 'resource', versionId: 7 }]);
  });

  it('CARD_UNAVAILABLE: the card goes, the note stays', async () => {
    stubApi(arrivalRoutes({
      'POST /arrival-time/quote': PAID_QUOTE,
      'POST /arrival-time': refusal(409, 'CARD_UNAVAILABLE', 'Le paiement par carte est indisponible : ajoutez la commande à votre note.'),
    }));
    await openSheet();
    await toPay();
    accept();
    expect(await screen.findByText(/Le paiement par carte est indisponible/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('button', { name: 'Accepter · 48,33 €' })).toBeEnabled();
  });

  it('a network failure keeps the Idempotency-Key: the next tap is the same request', async () => {
    let saves = 0;
    const { fetchStub } = stubApi(arrivalRoutes({
      'POST /arrival-time/quote': FREE_QUOTE,
      'POST /arrival-time': () => { saves += 1; return saves === 1 ? OFFLINE : { time: '17:00' }; },
    }));
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: /^17 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer 17 h' }));
    expect(await screen.findByText('Pas de réseau. Réessayez dans un instant.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer 17 h' }));
    await waitFor(() => expect(saves).toBe(2));
    const keys = fetchStub.mock.calls.filter(([url, init]) => String(url).endsWith('/arrival-time') && init.method === 'POST').map(([, init]) => init.headers['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('another refusal (COMPLEMENT_OVERRIDDEN) says why and shows the contacts', async () => {
    stubApi(arrivalRoutes({
      'POST /arrival-time/quote': PAID_QUOTE,
      'POST /arrival-time': refusal(409, 'COMPLEMENT_OVERRIDDEN', 'Ce supplément ne peut pas être ajouté depuis l’application : contactez-nous.'),
    }));
    await openSheet();
    await toPay();
    accept();
    expect(await screen.findByText(/contactez-nous/)).toBeInTheDocument();
    expect(screen.getByText('Claire Morel')).toBeInTheDocument();
  });
});
