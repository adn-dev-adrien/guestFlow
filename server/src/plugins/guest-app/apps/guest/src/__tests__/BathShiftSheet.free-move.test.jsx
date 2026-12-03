// specs/guest-app/guest-bath-session-move.md rules 1-2, 11 — before heating the sheet offers the days of the stay and their free slots (another day included, sent as `toDate`);
// while the bath heats it says so and offers the later starts only; a move to a cheaper band says what happens to the money before the confirmation.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { SHOP_BATH, SLOTS, card, meWith } from './bathPlanFixtures';
import { CONTACT } from './arrivalTimeFixtures';

afterEach(() => vi.unstubAllGlobals());

const SESSION = { date: '2099-07-07', start: '18:00', end: '19:00', label: 'mar. 7 juil., 18 h – 19 h' };
const slot = (start, end, over = {}) => ({
  start, end, state: 'free', band: 'day', priceLabel: 'Sans supplément', supplement: 0, ...over,
});
const day = (date, label, slots) => ({
  date, label, available: slots.length > 0, ...(slots.length ? {} : { reasonLabel: 'Complet' }), slots,
});
const FREE = {
  movable: true,
  regime: 'free',
  message: null,
  notice: null,
  days: [
    day('2099-07-07', 'mar. 7 juil.', [slot('16:00', '17:00'), slot('20:00', '21:00', { state: 'evening', band: 'evening', priceLabel: '+ 20 € soirée', supplement: 20, supplementLabel: '20 €' })]),
    day('2099-07-08', 'mer. 8 juil.', [slot('10:00', '11:00', { noteChangeLabel: 'Votre note baisse de 20 €' })]),
  ],
};
const routes = (shifts) => baseRoutes({
  'GET /me': meWith([card({ state: 'scheduled', title: 'Vos séances', detail: null, upcoming: [SESSION], actions: [{ key: 'change', label: 'Changer une séance' }] })]),
  'GET /lodging': { name: 'La Granja', modules: [], contacts: [CONTACT] },
  'GET /shop': SHOP_BATH,
  'GET /shop/resources/5/slots': SLOTS,
  'GET /shop/resources/5/move-check': { movable: true, message: null },
  'GET /shop/resources/5/shifts': shifts,
  'POST /shop/resources/5/shifts': { time: '16:00' },
});
const open = async () => {
  renderApp('/');
  fireEvent.click(await screen.findByRole('button', { name: 'Changer une séance' }));
  await screen.findByRole('heading', { name: 'Changer une séance' });
};

describe('« Changer une séance » — the free move', () => {
  it('rule 1 — earlier slots and another day are offered; a slot of another day is sent with its day', async () => {
    const { calls } = stubApi(routes(FREE));
    await open();
    expect(await screen.findByRole('button', { name: /^16 h – 17 h/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /mer\./ }));
    fireEvent.click(await screen.findByRole('button', { name: /^10 h – 11 h/ }));
    expect(screen.getByText('Votre note baisse de 20 €')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts')).toBe(true));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts').body).toEqual({
      date: '2099-07-07', start: '18:00', to: '10:00', toDate: '2099-07-08', acceptedTotal: 0,
    });
  });

  it('rule 2 — a heating bath says so and offers its later starts only', async () => {
    stubApi(routes({
      ...FREE, regime: 'heating', notice: 'Le bain est en chauffe : une heure plus tard au maximum.', days: [FREE.days[0]].map((d) => ({ ...d, slots: [slot('19:00', '20:00')] })),
    }));
    await open();
    expect(await screen.findByText('Le bain est en chauffe : une heure plus tard au maximum.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^19 h – 20 h/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^16 h – 17 h/ })).toBeNull();
  });

  it('rule 4 — a started session says it cannot move', async () => {
    stubApi(routes({
      movable: false, regime: 'started', message: 'La séance a commencé : elle ne peut plus être déplacée.', notice: null, days: [],
    }));
    await open();
    expect(await screen.findByText('La séance a commencé : elle ne peut plus être déplacée.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeDisabled();
  });

  it('a day chip chosen after a pick still opens that day', async () => {
    stubApi(routes(FREE));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /^16 h – 17 h/ }));
    fireEvent.click(screen.getByRole('button', { name: /mer\./ }));
    expect(await screen.findByRole('button', { name: /^10 h – 11 h/ })).toBeInTheDocument();
  });

  it('a price the server corrected does not survive the pick it was meant for', async () => {
    const post = vi.fn()
      .mockReturnValueOnce({ status: 409, error: { code: 'PRICE_CHANGED', message: 'x', details: { total: 30, totalLabel: '30 €' } } })
      .mockReturnValueOnce({ status: 409, error: { code: 'SLOT_TAKEN', message: 'Créneau pris' } })
      .mockReturnValue({ time: '16:00' });
    const { calls } = stubApi({ ...routes(FREE), 'POST /shop/resources/5/shifts': post });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /^16 h – 17 h/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('30 €')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Accepter et/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Accepter et/ }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts')).toHaveLength(2));
    fireEvent.click(await screen.findByRole('button', { name: /^16 h – 17 h/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmer' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts')).toHaveLength(3));
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/shop/resources/5/shifts')[2].body.acceptedTotal).toBe(0);
  });
});
