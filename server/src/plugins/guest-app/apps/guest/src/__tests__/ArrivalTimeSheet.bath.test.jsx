// specs/guest-app/guest-app-arrival-time.md rules 32-40 — a bath placed before the chosen hour is said before anything is saved, and offered one hour later at most: the
// server lists what it allows; a bath that cannot move says why (and the contacts), the hour is still given; both are saved together.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { stubApi } from './guestFixtures';
import {
  BATH_QUOTE, BATH_SESSION, FREE_QUOTE, LISTING, arrivalRoutes, bodiesOf, chooseHour, openSheet,
} from './arrivalTimeFixtures';

const LATE = { ...LISTING, arrival: { ...LISTING.arrival, times: [...LISTING.arrival.times, { time: '18:30', label: '18 h 30', priceLabel: 'Incluse', included: true }] } };
const BATH = [{ resourceId: 5, date: '2099-07-06', start: '17:00', to: '18:00' }];
const routes = (quote, over = {}) => arrivalRoutes({
  'GET /arrival-time': LATE,
  'POST /arrival-time/quote': (body) => (body.bathShifts ? { ...FREE_QUOTE, time: '18:30', timeLabel: '18 h 30', bath: BATH_QUOTE.bath } : quote),
  'POST /arrival-time': { time: '18:30' },
  ...over,
});
const toBath = async () => {
  await chooseHour('Arrivée', '18 h 30');
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
  await screen.findByRole('heading', { name: 'Votre bain nordique' });
};

describe('arrival sheet — the bath before the arrival', () => {
  it('says the bath is before the arrival, lists the server’s later starts and moves both in one save', async () => {
    const { calls } = stubApi(routes(BATH_QUOTE));
    await openSheet();
    await toBath();
    expect(screen.getByText('Votre bain nordique est prévu à 17 h, avant votre arrivée.')).toBeInTheDocument();
    const both = screen.getByRole('button', { name: 'Confirmer les deux' });
    expect(both).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^18 h – 19 h/ }));
    expect(both).toBeEnabled();
    fireEvent.click(both);
    await waitFor(() => expect(bodiesOf(calls, 'POST', '/arrival-time')).toHaveLength(1));
    expect(bodiesOf(calls, 'POST', '/arrival-time/quote').at(-1)).toEqual({ time: '18:30', bathShifts: BATH });
    expect(bodiesOf(calls, 'POST', '/arrival-time')[0]).toEqual({
      time: '18:30', bathShifts: BATH, payment: 'none', acceptedTotal: 0, expectedCurrent: { time: '16:00' },
    });
  });

  it('a bath that cannot move: the reason, the contacts, and the hour is still given with the bath unchanged', async () => {
    const stuck = {
      ...BATH_SESSION, movable: false, reason: 'started', reasonMessage: 'La séance a commencé : elle ne peut plus être déplacée.', days: [],
    };
    const { calls } = stubApi(routes({ ...BATH_QUOTE, bath: { sessions: [stuck] } }));
    await openSheet();
    await toBath();
    expect(screen.getByText('La séance a commencé : elle ne peut plus être déplacée.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Nous contacter' }));
    expect(screen.getByText('Claire Morel')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Garder le bain et confirmer 18 h 30' }));
    await waitFor(() => expect(bodiesOf(calls, 'POST', '/arrival-time')).toEqual([{ time: '18:30', expectedCurrent: { time: '16:00' }, payment: 'none', acceptedTotal: 0 }]));
  });

  it('a shift into the evening band owes the difference: the surcharge step shows the moved session and the amount', async () => {
    const evening = {
      ...BATH_SESSION,
      days: [{
        date: '2099-07-06', label: 'sam. 6 juil.', available: true, slots: [{
          start: '19:00', end: '20:00', label: '19 h – 20 h', state: 'evening', band: 'evening', priceLabel: '+ 20 € soirée', supplement: 20,
        }],
      }],
    };
    stubApi(routes({ ...BATH_QUOTE, bath: { sessions: [evening] } }, {
      'POST /arrival-time/quote': (body) => (body.bathShifts
        ? {
          ...BATH_QUOTE, total: 20, totalLabel: '20 €', canCard: true, canNote: true, bath: { sessions: [evening] }, nonRefundableNotice: null,
        } : { ...BATH_QUOTE, bath: { sessions: [evening] } }),
    }));
    await openSheet();
    await toBath();
    fireEvent.click(screen.getByRole('button', { name: /^19 h – 20 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer les deux' }));
    expect(await screen.findByRole('button', { name: 'Accepter et payer · 20 €' })).toBeEnabled();
    expect(screen.getByText(BATH_SESSION.label)).toBeInTheDocument();
    expect(screen.getByText('19 h – 20 h')).toBeInTheDocument();
  });

  it('the surcharge step names the day of a shift to another day', async () => {
    const other = {
      ...BATH_SESSION,
      days: [{
        date: '2099-07-07', label: 'dim. 7 juil.', available: true, slots: [{
          start: '19:00', end: '20:00', label: '19 h – 20 h', state: 'evening', band: 'evening', priceLabel: '+ 20 € soirée', supplement: 20,
        }],
      }],
    };
    stubApi(routes({ ...BATH_QUOTE, bath: { sessions: [other] } }, {
      'POST /arrival-time/quote': (body) => (body.bathShifts
        ? {
          ...BATH_QUOTE, total: 20, totalLabel: '20 €', canCard: true, canNote: true, bath: { sessions: [other] }, nonRefundableNotice: null,
        } : { ...BATH_QUOTE, bath: { sessions: [other] } }),
    }));
    await openSheet();
    await toBath();
    fireEvent.click(screen.getByRole('button', { name: /^19 h – 20 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer les deux' }));
    expect(await screen.findByText('dim. 7 juil., 19 h – 20 h')).toBeInTheDocument();
  });

  it('the way back from the bath step returns to the hours', async () => {
    stubApi(routes(BATH_QUOTE));
    await openSheet();
    await toBath();
    fireEvent.click(screen.getByRole('button', { name: 'Revenir' }));
    expect(await screen.findByRole('button', { name: 'Enregistrer' })).toBeInTheDocument();
  });
});
