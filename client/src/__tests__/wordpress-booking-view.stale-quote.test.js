// specs/site/wordpress-connector-lean-pass.md rule 1 — the newest quote wins: an older /quote answer that
// comes back after a newer one is dropped, never drawn.
import { act, fireEvent } from '@testing-library/react';
import { bookingContainer, catalogueRoutes, loadBlock, nextMonthDays, quote } from './wordpressBookingFixtures';

const days = nextMonthDays(10, 13);

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; delete window.GFBooking; });

// Boots the drawer on fake timers; every /quote call waits for the test to settle it by hand.
async function boot() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  bookingContainer();
  const pending = [];
  const { calls } = loadBlock('blocks/booking/view.js', {
    routes: catalogueRoutes((method, p) => (p === '/quote' ? new Promise((resolve) => pending.push(resolve)) : null)),
  });
  await act(async () => {});
  fireEvent.click(document.querySelector(`[data-gf-day="${days.a.iso}"]`));
  fireEvent.click(document.querySelector(`[data-gf-day="${days.b.iso}"]`));
  await act(async () => { vi.advanceTimersByTime(500); });
  fireEvent.click(document.querySelector('button[aria-label^="Ajouter : Adultes"]'));
  await act(async () => { vi.advanceTimersByTime(500); });
  expect(calls.filter((c) => c.path === '/quote')).toHaveLength(2);
  return pending;
}
const barAmount = () => document.querySelector('.gf-bar b').textContent;

test('a late older quote does not overwrite the newer one', async () => {
  const [resolveA, resolveB] = await boot();
  await act(async () => { resolveB({ status: 200, body: { data: quote({ totalStayPrice: 999 }) } }); });
  await act(async () => { resolveA({ status: 200, body: { data: quote({ totalStayPrice: 310 }) } }); });
  expect(barAmount()).toMatch(/^999,00\s€$/);
  expect(document.body.textContent).not.toMatch(/310,00/);
});

test('a failed newer quote keeps its error when an older success arrives late', async () => {
  const [resolveA, resolveB] = await boot();
  await act(async () => { resolveB({ status: 409, body: { error: { code: 'STAY_REFUSED', message: 'Séjour impossible' } } }); });
  await act(async () => { resolveA({ status: 200, body: { data: quote({ totalStayPrice: 310 }) } }); });
  expect(document.body.textContent).toMatch(/Séjour impossible/);
  expect(document.body.textContent).not.toMatch(/310,00/);
});
