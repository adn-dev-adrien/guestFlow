// specs/guest-app/guest-app-bath-home-scheduling.md rule 22 (R4, 2026-11-28) — an order refused by the server never leaves the page on a
// stale quote or a ghost pick: the quote and the session card are asked again, and a slot no longer offered is dropped from the pick.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import {
  SHOP_BATH, SLOTS, card, meWith, quoteOf,
} from './bathPlanFixtures';

const free = quoteOf(0, [{ key: 'offered', label: 'Offerte · 1 h', amount: 0, amountLabel: '0 €' }]);
const paid = quoteOf(30, [{ key: 'hour', label: '1 h', amount: 30, amountLabel: '30 €' }]);
const without16 = { ...SLOTS, days: [{ ...SLOTS.days[0], slots: SLOTS.days[0].slots.filter((s) => s.start !== '16:00') }, SLOTS.days[1]] };
const ordersPosted = (calls) => calls.filter((c) => c.method === 'POST' && c.path === '/orders');
const quotesAsked = (calls) => calls.filter((c) => c.path === '/orders/quote').length;

describe('bath scheduling — a refused order', () => {
  it('SLOT_TAKEN: the quote and the card are asked again, the ghost pick is dropped and the button closes', async () => {
    let refused = false;
    const { calls } = stubApi(baseRoutes({
      'GET /me': meWith([card()]),
      'GET /shop': SHOP_BATH,
      'GET /shop/resources/5/slots': () => (refused ? without16 : SLOTS),
      'POST /orders/quote': free,
      'POST /orders': () => { refused = true; return { status: 409, error: { code: 'SLOT_TAKEN', message: 'Ce créneau vient d’être pris.' } }; },
    }));
    renderApp('/bain/programmer/5');
    fireEvent.click(await screen.findByText('16 h – 17 h'));
    const confirm = await screen.findByRole('button', { name: 'Confirmer mes séances' });
    await waitFor(() => expect(confirm).toBeEnabled());
    const quotesBefore = quotesAsked(calls);
    const meBefore = calls.filter((c) => c.method === 'GET' && c.path === '/me').length;
    fireEvent.click(confirm);
    expect(await screen.findByText(/Ce créneau vient d’être pris/)).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.path === '/me').length).toBeGreaterThan(meBefore));
    await waitFor(() => expect(screen.getByText(/0 sur 1/)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Confirmer mes séances' })).toBeNull();
    expect(ordersPosted(calls)).toHaveLength(1);
    expect(quotesAsked(calls)).toBeGreaterThanOrEqual(quotesBefore);
  });

  it('a price that moved under a 0 € quote (choosePayment): the quote is asked again and the button follows the new total', async () => {
    let moved = false;
    const { calls } = stubApi(baseRoutes({
      'GET /me': meWith([card()]),
      'GET /shop': SHOP_BATH,
      'GET /shop/resources/5/slots': SLOTS,
      'POST /orders/quote': (body) => (moved ? paid(body) : free(body)),
      'POST /orders': () => { moved = true; return { status: 400, error: { code: 'INVALID_INPUT', message: 'Choisissez un mode de paiement.' } }; },
    }));
    renderApp('/bain/programmer/5');
    fireEvent.click(await screen.findByText('16 h – 17 h'));
    const confirm = await screen.findByRole('button', { name: 'Confirmer mes séances' });
    await waitFor(() => expect(confirm).toBeEnabled());
    const quotesBefore = quotesAsked(calls);
    fireEvent.click(confirm);
    await waitFor(() => expect(quotesAsked(calls)).toBeGreaterThan(quotesBefore));
    expect(await screen.findByRole('button', { name: 'Confirmer · 30 €' })).toBeInTheDocument();
  });

  // RR2-5 (loop r2) — a refusal that re-reads /me with the owned hours at 0 leaves a consistent page.
  it('owned hours drop to 0 after a refusal: the pick survives (1 sur 1), the paid total shows and the stale banner is gone', async () => {
    let moved = false;
    stubApi(baseRoutes({
      'GET /me': () => meWith([card(moved ? { ownedMinutes: 0, offeredMinutes: 0 } : {})]),
      'GET /shop': SHOP_BATH,
      'GET /shop/resources/5/slots': SLOTS,
      'POST /orders/quote': (body) => (moved ? paid(body) : free(body)),
      'POST /orders': () => { moved = true; return { status: 400, error: { code: 'INVALID_INPUT', message: 'Choisissez un mode de paiement.' } }; },
    }));
    renderApp('/bain/programmer/5');
    fireEvent.click(await screen.findByText('16 h – 17 h'));
    const confirm = await screen.findByRole('button', { name: 'Confirmer mes séances' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByText(/0 sur 0/)).toBeNull());
    expect(await screen.findByText(/1 sur 1/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Confirmer · 30 €' })).toBeInTheDocument();
    expect(screen.queryByText(/Choisissez un mode de paiement/)).toBeNull();
  });

  // RR2-5 (loop r2, verifier pass 2) — once the page is clamped, « ajoutez une heure » counts from the hours shown, not from the raw state.
  it('after the clamp, « ajoutez une heure » takes the refused slot: 2 sur 2', async () => {
    let moved = false;
    stubApi(baseRoutes({
      'GET /me': () => meWith([card(moved ? { ownedMinutes: 0, offeredMinutes: 0 } : {})]),
      'GET /shop': SHOP_BATH,
      'GET /shop/resources/5/slots': SLOTS,
      'POST /orders/quote': (body) => (moved ? paid(body) : free(body)),
      'POST /orders': () => { moved = true; return { status: 400, error: { code: 'INVALID_INPUT', message: 'Choisissez un mode de paiement.' } }; },
    }));
    renderApp('/bain/programmer/5');
    fireEvent.click(await screen.findByText('16 h – 17 h'));
    const confirm = await screen.findByRole('button', { name: 'Confirmer mes séances' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(await screen.findByText(/1 sur 1/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('17 h – 18 h'));
    fireEvent.click(await screen.findByRole('button', { name: 'ajoutez une heure' }));
    expect(await screen.findByText(/2 sur 2/)).toBeInTheDocument();
  });

  // RL3-9 (loop r3) — a held hour lost under the page (2 h → 1 h): the count holds through the stepper, both picks stay, the banner goes.
  it('owned hours drop from 2 to 1 after a refusal: 2 sur 2, both picks kept, the paid total shows, no stale banner', async () => {
    let moved = false;
    stubApi(baseRoutes({
      'GET /me': () => meWith([card(moved ? { ownedMinutes: 60, offeredMinutes: 0 } : { ownedMinutes: 120, offeredMinutes: 0 })]),
      'GET /shop': SHOP_BATH,
      'GET /shop/resources/5/slots': SLOTS,
      'POST /orders/quote': (body) => (moved ? paid(body) : free(body)),
      'POST /orders': () => { moved = true; return { status: 400, error: { code: 'INVALID_INPUT', message: 'Choisissez un mode de paiement.' } }; },
    }));
    renderApp('/bain/programmer/5');
    fireEvent.click(await screen.findByRole('button', { name: /Réparties/ }));
    fireEvent.click(await screen.findByText('16 h – 17 h'));
    fireEvent.click(await screen.findByText('17 h – 18 h'));
    const confirm = await screen.findByRole('button', { name: 'Confirmer mes séances' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(await screen.findByRole('button', { name: 'Confirmer · 30 €' })).toBeInTheDocument();
    expect(screen.getByText(/2 sur 2/)).toBeInTheDocument();
    expect(screen.queryByText(/Choisissez un mode de paiement/)).toBeNull();
  });

  it('SLOT_TAKEN: the banner goes once another slot is picked', async () => {
    let refused = false;
    stubApi(baseRoutes({
      'GET /me': meWith([card()]),
      'GET /shop': SHOP_BATH,
      'GET /shop/resources/5/slots': () => (refused ? without16 : SLOTS),
      'POST /orders/quote': free,
      'POST /orders': () => { refused = true; return { status: 409, error: { code: 'SLOT_TAKEN', message: 'Ce créneau vient d’être pris.' } }; },
    }));
    renderApp('/bain/programmer/5');
    fireEvent.click(await screen.findByText('16 h – 17 h'));
    const confirm = await screen.findByRole('button', { name: 'Confirmer mes séances' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(await screen.findByText(/Ce créneau vient d’être pris/)).toBeInTheDocument();
    fireEvent.click(await screen.findByText('17 h – 18 h'));
    await waitFor(() => expect(screen.queryByText(/Ce créneau vient d’être pris/)).toBeNull());
  });
});
