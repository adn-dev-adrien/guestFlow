// specs/guest-app/guest-app-bath-home-scheduling.md — a free booking whose answer was lost keeps its Idempotency-Key: the retry is the
// same order, not a second one the server would refuse as « créneau pris » (like the cart, whose key survives NETWORK and ORDER_IN_PROGRESS).
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OFFLINE, baseRoutes, renderApp, stubApi } from './guestFixtures';
import {
  SHOP_BATH, SLOTS, card, meWith, quoteOf,
} from './bathPlanFixtures';

const free = quoteOf(0, [{ key: 'offered', label: 'Offerte · 2 h', amount: 0, amountLabel: '0 €' }]);
const orderKeys = (fetchStub) => fetchStub.mock.calls
  .filter(([url, init]) => String(url).endsWith('/orders') && (init || {}).method === 'POST')
  .map(([, init]) => init.headers['Idempotency-Key']);

async function confirm() {
  fireEvent.click(await screen.findByRole('button', { name: /Réparties/ }));
  fireEvent.click(await screen.findByText('16 h – 17 h'));
  fireEvent.click(await screen.findByText('17 h – 18 h'));
  const button = await screen.findByRole('button', { name: 'Confirmer mes séances' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

function stub(answers) {
  return stubApi(baseRoutes({
    'GET /me': () => meWith([card({ ownedMinutes: 120, offeredMinutes: 0 })]),
    'GET /shop': SHOP_BATH,
    'GET /shop/resources/5/slots': SLOTS,
    'POST /orders/quote': free,
    'POST /orders': () => answers.shift(),
  }));
}

describe('bath scheduling — a free booking retried after a lost answer', () => {
  it('a network failure keeps the key: the second tap sends the same one', async () => {
    const { fetchStub } = stub([OFFLINE, { status: 409, error: { code: 'SLOT_TAKEN', message: 'Ce créneau vient d’être pris.' } }]);
    renderApp('/bain/programmer/5');
    await confirm();
    await waitFor(() => expect(orderKeys(fetchStub)).toHaveLength(1));
    await screen.findByRole('alert');
    const again = await screen.findByRole('button', { name: 'Confirmer mes séances' });
    await waitFor(() => expect(again).toBeEnabled());
    fireEvent.click(again);
    await waitFor(() => expect(orderKeys(fetchStub)).toHaveLength(2));
    const [first, second] = orderKeys(fetchStub);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });
});
