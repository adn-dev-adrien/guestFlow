// specs/guest-app/guest-app-ev-charging.md rule 4 — no page and no menu entry: a line of the home and an icon of the fiche, shown for a stay that
// can pay or that pays.
import guestApp from '../index';
import guestAppApi from '../guestAppApi';

vi.mock('../guestAppApi', () => ({ default: { getEvCharging: vi.fn() } }));

const { contributes } = guestApp;
const action = contributes['reservation.barActions'].find((a) => a.key === 'ev-charge');

it('« Prise VE » has no route and no menu entry; it is a `dashboard.status` line', () => {
  expect(contributes.routes.map((r) => r.path)).toEqual(['/commandes-app']);
  expect(contributes['nav.items'].map((i) => i.path)).toEqual(['/commandes-app']);
  expect(contributes['dashboard.status']).toHaveLength(1);
});

it.each([
  ['a stay in residence', { configured: true, payer: null, candidates: [{ reservationId: 7 }] }, true],
  ['the payer past its dates', { configured: true, payer: { reservationId: 7 }, candidates: [] }, true],
  ['another stay', { configured: true, payer: { reservationId: 9 }, candidates: [{ reservationId: 9 }] }, false],
  ['no socket chosen', { configured: false, payer: null, candidates: [] }, false],
])('the fiche icon for %s → %s', async (_, view, shown) => {
  guestAppApi.getEvCharging.mockResolvedValue(view);
  expect(await action.load('7')).toBe(shown);
});
