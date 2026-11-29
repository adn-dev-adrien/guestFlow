// specs/guest-app/guest-app-bath-home-scheduling.md rule 22 (loop R4, guest-demo-bath-9) — when a slot refusal empties the picks and the
// held hours drop under the page, no paid hour is pre-set and the « créneau pris » message stays on screen.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import {
  SHOP_BATH, SLOTS, card, meWith, quoteOf,
} from './bathPlanFixtures';

const free = quoteOf(0, [{ key: 'offered', label: 'Offerte · 2 h', amount: 0, amountLabel: '0 €' }]);
const taken = { status: 409, error: { code: 'SLOT_TAKEN', message: 'Ce créneau vient d’être pris.' } };

async function confirmTwoPicks() {
  fireEvent.click(await screen.findByRole('button', { name: /Réparties/ }));
  fireEvent.click(await screen.findByText('16 h – 17 h'));
  fireEvent.click(await screen.findByText('17 h – 18 h'));
  const confirm = await screen.findByRole('button', { name: 'Confirmer mes séances' });
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
}

function stub(heldAfter) {
  let refused = false;
  stubApi(baseRoutes({
    'GET /me': () => meWith([card(refused ? { ownedMinutes: heldAfter * 60, offeredMinutes: 0 } : { ownedMinutes: 120, offeredMinutes: 0 })]),
    'GET /shop': SHOP_BATH,
    'GET /shop/resources/5/slots': SLOTS,
    'POST /orders/quote': free,
    'POST /orders': () => { refused = true; return taken; },
  }));
}

describe('bath scheduling — a slot refusal while the held hours drop', () => {
  it('2 h → 1 h: no paid hour pre-set (0 sur 1, stepper 0) and the refusal message stays', async () => {
    stub(1);
    renderApp('/bain/programmer/5');
    await confirmTwoPicks();
    expect(await screen.findByText(/Ce créneau vient d’être pris/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/0 sur 1/)).toBeInTheDocument());
    expect(screen.queryByText(/0 sur 2/)).toBeNull();
    expect(screen.getByText(/Ce créneau vient d’être pris/)).toBeInTheDocument();
  });

  it('2 h → 0 h: the stepper sits at its floor (0 sur 1), not at the 2 lost hours', async () => {
    stub(0);
    renderApp('/bain/programmer/5');
    await confirmTwoPicks();
    expect(await screen.findByText(/Ce créneau vient d’être pris/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/0 sur 1/)).toBeInTheDocument());
    expect(screen.queryByText(/0 sur 2/)).toBeNull();
  });
});
