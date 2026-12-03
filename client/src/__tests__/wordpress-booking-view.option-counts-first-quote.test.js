// specs/linen/bathrobe-stay-option.md §10 (M5) — a stepper raised before the quote announced the count (`optionCounts`) must not send its quantity with `persons`:
// the moment the id is announced the row is the 0/1 « taken » toggle, so the next quote carries quantity 1.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { bookingContainer, catalogueRoutes, loadBlock, nextMonthDays, quote } from './wordpressBookingFixtures';

const days = nextMonthDays(10, 13);
const OPTIONS = { ungrouped: [{ id: 8, title: 'Linge de toilette', price: 8, priceUnitLabel: 'par personne' }], groups: [] };

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; });

test('a count raised to 3 before the first quote is sent as quantity 1 once the id is announced', async () => {
  bookingContainer();
  const routes = catalogueRoutes((method, p, body) => {
    if (p === '/properties/1/options') return { status: 200, body: { data: OPTIONS } };
    if (p === '/quote') {
      return {
        status: 200,
        body: {
          data: quote({
            options: (body.options || []).map((o) => ({ optionId: o.optionId, title: 'x', quantity: o.quantity, total: 10 })),
            optionCounts: [{ optionId: 8, kind: 'persons', selected: 4, default: 4, min: 1, max: 6 }],
          }),
        },
      };
    }
    return null;
  });
  const { calls } = loadBlock('blocks/booking/view.js', { routes });
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter : Linge de toilette' }));
  const plus = await screen.findByRole('button', { name: 'Ajouter : Linge de toilette' });
  await userEvent.click(plus);
  await userEvent.click(plus);
  await userEvent.click(await screen.findByRole('button', { name: days.a.label }));
  await userEvent.click(screen.getByRole('button', { name: days.b.label }));
  await waitFor(() => expect(calls.some((c) => c.path === '/quote')).toBe(true));
  await waitFor(() => expect(calls.filter((c) => c.path === '/quote').at(-1).body.options).toEqual([{ optionId: 8, quantity: 1 }]), { timeout: 4000 });
  const bodies = calls.filter((c) => c.path === '/quote').map((c) => c.body.options);
  expect(bodies.every((o) => (o || []).every((l) => l.persons === undefined || l.quantity === 1))).toBe(true);
});
