// specs/guest-app/guest-app-arrival-time.md rules 32-38 (amends guest-app-bath-home-scheduling.md rules 21, 23) — « Changer une séance » keeps its move-check, then
// opens the later-only shift: the session to move when several are to come, the starts the server lists, the contacts still reachable; a start that owes the evening
// difference goes through the payment step (the card first, the terms when owed).
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OFFLINE, SHOP, baseRoutes, renderApp, stubApi,
} from './guestFixtures';
import { SHOP_BATH, SLOTS, card, meWith } from './bathPlanFixtures';
import { CONTACT } from './arrivalTimeFixtures';

afterEach(() => vi.unstubAllGlobals());

const SESSION = { date: '2099-07-07', start: '18:00', end: '19:00', label: 'mar. 7 juil., 18 h – 19 h' };
const OTHER = { date: '2099-07-08', start: '11:00', end: '12:00', label: 'mer. 8 juil., 11 h – 12 h' };
const scheduled = (upcoming = [SESSION]) => card({
  state: 'scheduled', title: 'Vos séances', detail: null, upcoming, actions: [{ key: 'add', label: 'Ajouter une heure' }, { key: 'change', label: 'Changer une séance' }],
});
const dayOf = (slots, date = '2099-07-07') => ({
  date, label: 'mar. 7 juil.', available: slots.length > 0, ...(slots.length ? {} : { reasonLabel: 'Complet' }), slots,
});
const TARGETS = {
  movable: true,
  regime: 'free',
  message: null,
  notice: null,
  days: [dayOf([{
    start: '19:00', end: '20:00', label: '19 h – 20 h', state: 'free', band: 'day', priceLabel: 'Sans supplément', supplement: 0,
  }])],
};
const EVENING = {
  ...TARGETS,
  days: [dayOf([{
    start: '19:00', end: '20:00', label: '19 h – 20 h', state: 'evening', band: 'evening', priceLabel: '+ 20 € soirée', supplement: 20, supplementLabel: '20 €',
  }])],
};
const routes = (over = {}, upcoming) => baseRoutes({
  'GET /me': meWith([scheduled(upcoming)]),
  'GET /lodging': { name: 'La Granja', modules: [], contacts: [CONTACT] },
  'GET /shop': SHOP_BATH,
  'GET /shop/resources/5/slots': SLOTS,
  'GET /shop/resources/5/move-check': { movable: true, message: null },
  'GET /shop/resources/5/shifts': TARGETS,
  'POST /shop/resources/5/shifts': { time: '16:00' },
  ...over,
});
const open = async () => {
  renderApp('/');
  fireEvent.click(await screen.findByRole('button', { name: 'Changer une séance' }));
  await screen.findByRole('heading', { name: 'Changer une séance' });
};

describe('« Changer une séance » — the later-only shift', () => {
  it('a movable session opens the shift sheet with the starts the server lists (the session read with its date and start)', async () => {
    const { calls } = stubApi(routes());
    await open();
    expect(await screen.findByRole('button', { name: /^19 h – 20 h/ })).toBeInTheDocument();
    expect(screen.getByText('Choisissez le nouvel horaire de la séance.')).toBeInTheDocument();
    const read = calls.find((c) => c.path === '/shop/resources/5/shifts');
    expect(read.url).toContain('date=2099-07-07');
    expect(read.url).toContain('start=18%3A00');
    expect(screen.getByRole('button', { name: 'Confirmer' })).toBeDisabled();
  });

  it('a free start is written at once; /me is read again', async () => {
    const { calls } = stubApi(routes());
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /^19 h – 20 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect((await screen.findAllByText('Séance déplacée')).length).toBeGreaterThan(0);
    expect(calls.find((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts').body).toEqual({
      date: '2099-07-07', start: '18:00', to: '19:00', acceptedTotal: 0,
    });
    expect(calls.filter((c) => c.path === '/me').length).toBeGreaterThan(1);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Changer une séance' })).toBeNull());
  });

  it('several sessions to come: the guest picks the one to move first', async () => {
    const { calls } = stubApi(routes({}, [SESSION, OTHER]));
    await open();
    expect(screen.getByText('Quelle séance souhaitez-vous déplacer ?')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/shop/resources/5/shifts')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'mer. 8 juil., 11 h – 12 h' }));
    expect(await screen.findByRole('button', { name: /^19 h – 20 h/ })).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/shop/resources/5/shifts').url).toContain('date=2099-07-08');
    fireEvent.click(screen.getByRole('button', { name: 'Revenir' }));
    expect(screen.getByText('Quelle séance souhaitez-vous déplacer ?')).toBeInTheDocument();
  });

  it('a session that cannot move says why, and the contacts stay reachable', async () => {
    stubApi(routes({ 'GET /shop/resources/5/shifts': { movable: false, message: 'Votre bain ne peut être décalé que d’une heure au plus.', days: [] } }));
    await open();
    expect(await screen.findByText('Votre bain ne peut être décalé que d’une heure au plus.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Nous contacter' }));
    expect(screen.getByText('Claire Morel')).toBeInTheDocument();
  });

  it('a check that cannot be read still opens the shift: the server refuses a move anyway', async () => {
    stubApi(routes({ 'GET /shop/resources/5/move-check': OFFLINE }));
    await open();
    expect(await screen.findByRole('button', { name: /^19 h – 20 h/ })).toBeInTheDocument();
  });

  it('an evening start owes the difference: the payment step with the card first, the amount the server sent', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { calls } = stubApi(routes({
      'GET /shop/resources/5/shifts': EVENING,
      'GET /shop': { ...SHOP, ...SHOP_BATH },
      'POST /shop/resources/5/shifts': { orderId: 52, paymentUrl: 'https://pay.example.test/l/shift' },
    }));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /^19 h – 20 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(await screen.findByRole('button', { name: 'Accepter et payer · 20 €' })).toBeEnabled();
    expect(screen.getAllByRole('radio')[0]).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Accepter et payer · 20 €' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example.test/l/shift'));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts').body).toEqual({
      date: '2099-07-07', start: '18:00', to: '19:00', payment: 'card', acceptedTotal: 20,
    });
  });

  it('the terms owed: refused once, read, ticked, sent again', async () => {
    let posts = 0;
    const { calls } = stubApi(routes({
      'POST /shop/resources/5/shifts': () => { posts += 1; return posts === 1 ? { status: 422, error: { code: 'TERMS_NOT_ACCEPTED', message: 'Acceptez les conditions générales pour commander.' } } : { time: '16:00' }; },
      'GET /terms/resource': { activity: 'resource', label: 'Bain nordique et activités', version: 2, versionId: 9, html: '<p>x</p>' },
    }));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /^19 h – 20 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    const accept = await screen.findByRole('checkbox');
    const confirm = screen.getByRole('button', { name: 'Confirmer' });
    expect(confirm).toBeDisabled();
    fireEvent.click(accept);
    fireEvent.click(confirm);
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts')).toHaveLength(2));
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts')[1].body.acceptedTerms).toEqual([{ activity: 'resource', versionId: 9 }]);
  });

  it('a start taken meanwhile: the starts are read again and the choice dropped', async () => {
    let reads = 0;
    stubApi(routes({
      'GET /shop/resources/5/shifts': () => { reads += 1; return reads === 1 ? TARGETS : { ...TARGETS, days: [], movable: false, message: 'Aucun autre créneau n’est libre à cette heure.' }; },
      'POST /shop/resources/5/shifts': { status: 409, error: { code: 'SLOT_TAKEN', message: 'Ce créneau vient d’être pris.' } },
    }));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /^19 h – 20 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('Ce créneau vient d’être pris.')).toBeInTheDocument();
    expect(await screen.findByText('Aucun autre créneau n’est libre à cette heure.')).toBeInTheDocument();
    expect(reads).toBe(2);
  });
});
