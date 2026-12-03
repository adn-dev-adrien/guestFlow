// specs/linen/bathrobe-stay-option.md rules 6-7 — the drawer adjusts the count of the bath linen (people served) and of the bathrobe (units):
// default, minimum and maximum come from the quote's `optionCounts`; an untouched count sends no `persons`; an older GuestFlow (no
// `optionCounts`) leaves the row a plain option.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { bookingContainer, catalogueRoutes, loadBlock, nextMonthDays, quote } from './wordpressBookingFixtures';

const days = nextMonthDays(10, 13);
const OPTIONS = { ungrouped: [{ id: 7, title: 'Peignoir', price: 5, priceUnitLabel: 'par séjour' }, { id: 8, title: 'Linge de toilette', price: 8, priceUnitLabel: 'par personne' }], groups: [] };
const counts = (robe, linen) => [
  { optionId: 7, kind: 'bathrobes', selected: robe, default: 3, min: 1, max: 4 },
  { optionId: 8, kind: 'persons', selected: linen, default: 4, min: 1, max: 6 },
];

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; });

async function open({ withCounts = true } = {}) {
  bookingContainer();
  const routes = catalogueRoutes((method, p, body) => {
    if (p === '/properties/1/options') return { status: 200, body: { data: OPTIONS } };
    if (p === '/quote') {
      const sent = Object.fromEntries((body.options || []).map((o) => [o.optionId, o]));
      const robe = sent[7] ? (sent[7].persons ?? 3) : null;
      const linen = sent[8] ? (sent[8].persons ?? 4) : null;
      return {
        status: 200,
        body: {
          data: quote({
            options: (body.options || []).map((o) => ({ optionId: o.optionId, title: 'x', quantity: o.optionId === 7 ? robe : 1, total: 10 })),
            ...(withCounts ? { optionCounts: counts(robe, linen) } : {}),
          }),
        },
      };
    }
    return null;
  });
  const loaded = loadBlock('blocks/booking/view.js', { routes });
  await userEvent.click(await screen.findByRole('button', { name: days.a.label }));
  await userEvent.click(screen.getByRole('button', { name: days.b.label }));
  await waitFor(() => expect(loaded.calls.some((c) => c.path === '/quote')).toBe(true));
  return loaded;
}

const quotesOf = (calls) => calls.filter((c) => c.path === '/quote');
const lastBody = (calls) => quotesOf(calls).at(-1).body;
const countRows = () => [...document.querySelectorAll('.gf-line-count')].filter((r) => r.style.display !== 'none');

test('a taken bathrobe shows its count from the quote, and an untouched count sends no persons', async () => {
  const { calls } = await open();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter : Peignoir' }));
  await waitFor(() => expect(countRows()).toHaveLength(1));
  expect(countRows()[0].textContent).toContain('Nombre de peignoirs');
  expect(countRows()[0].querySelector('.gf-step-val').textContent).toBe('3');
  expect(lastBody(calls).options).toEqual([{ optionId: 7, quantity: 1 }]);
});

test('− / + move the count within the quote\'s bounds and send it as persons', async () => {
  const { calls } = await open();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter : Peignoir' }));
  await waitFor(() => expect(countRows()).toHaveLength(1));
  const [minus, plus] = countRows()[0].querySelectorAll('.gf-step-btn');
  await userEvent.click(plus);
  await waitFor(() => expect(lastBody(calls).options).toEqual([{ optionId: 7, quantity: 1, persons: 4 }]));
  await waitFor(() => expect(plus.disabled).toBe(true));
  await userEvent.click(minus);
  await userEvent.click(minus);
  await userEvent.click(minus);
  await waitFor(() => expect(lastBody(calls).options[0].persons).toBe(1));
  expect(minus.disabled).toBe(true);
});

test('the bath linen has the same count (people served), default the party', async () => {
  const { calls } = await open();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter : Linge de toilette' }));
  await waitFor(() => expect(countRows()).toHaveLength(1));
  expect(countRows()[0].textContent).toContain('Nombre de personnes servies');
  expect(countRows()[0].querySelector('.gf-step-val').textContent).toBe('4');
  await userEvent.click(countRows()[0].querySelectorAll('.gf-step-btn')[0]);
  await waitFor(() => expect(lastBody(calls).options).toEqual([{ optionId: 8, quantity: 1, persons: 3 }]));
});

test('removing the option forgets the count: the next time is untouched again', async () => {
  const { calls } = await open();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter : Peignoir' }));
  await waitFor(() => expect(countRows()).toHaveLength(1));
  await userEvent.click(countRows()[0].querySelectorAll('.gf-step-btn')[0]);
  await waitFor(() => expect(lastBody(calls).options[0].persons).toBe(2));
  await userEvent.click(screen.getByRole('button', { name: 'Retirer : Peignoir' }));
  await waitFor(() => expect(countRows()).toHaveLength(0));
  await userEvent.click(screen.getByRole('button', { name: 'Ajouter : Peignoir' }));
  await waitFor(() => expect(lastBody(calls).options).toEqual([{ optionId: 7, quantity: 1 }]));
});

test('against an older GuestFlow (no optionCounts) the row stays a plain option', async () => {
  const { calls } = await open({ withCounts: false });
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter : Peignoir' }));
  await waitFor(() => expect(quotesOf(calls).some((c) => (c.body.options || []).length === 1)).toBe(true));
  expect(countRows()).toHaveLength(0);
  expect(lastBody(calls).options).toEqual([{ optionId: 7, quantity: 1 }]);
});
