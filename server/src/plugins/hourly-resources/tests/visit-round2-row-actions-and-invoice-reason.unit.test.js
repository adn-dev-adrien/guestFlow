// specs/sas/outside-booking-sas.md rule 51 (rules 6, 27, 48; loop t2 UI2-5, UI2-6, UI2-7) — every booking payload carries its `actions` ({ noShow }) and the state of its mini SAS (`arrivalSasDone`, `arrivalSasLock` for the reception — outside-booking-fiche-page rules 15-16) judged on the server's clock:
// the rows of the resource planning and of the planning's cards (the reception's projection keeps them), and the answer of « Client absent »; the screens compare no
// date and read the booking again for nothing. The invoiceability marks `silent` the refusals that state no step for the operator (no Qonto, nothing to invoice).
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./visitFixture');
const { createController } = require('../controller');
const { createVisitController } = require('../visitController');
const { todayIso } = require('../../../shared/localDate');
const { FAR_YEAR } = require('../../../tests/farYearFixture');

const controller = createController({ bookings: () => f.bookings, invoicing: () => f.invoicing });
const visitController = createVisitController({
  bookings: () => f.bookings, visits: () => f.visits, invoicing: () => f.invoicing, bookingPayload: (booking, req) => controller.bookingPayload(booking, req),
});
async function run(handler, req, on = controller) {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await on[handler]({ params: {}, query: {}, body: {}, ...req }, res);
  return res;
}
const resourceOf = (id) => f.row(id).resourceId;

test('UI2-6 — the resource planning rows carry `actions`: today « Client absent » for the administrator, a later day none; the mini SAS state rides along (rules 15-16)', async () => {
  const today = f.book({ date: todayIso() });
  const later = f.book({ date: `${FAR_YEAR}-03-20` });
  const rowsOf = async (id, date, user = f.ADMIN) => (await run('list', { query: { resourceId: String(resourceOf(id)), date }, user })).body.filter((r) => r.kind === 'booking');
  const adminToday = (await rowsOf(today, todayIso()))[0];
  assert.deepEqual(adminToday.actions, { noShow: true });
  assert.equal(adminToday.arrivalSasDone, false);
  assert.ok(!('arrivalSasLock' in adminToday), 'an administrator is never locked: the payload carries no lock');
  const receptionToday = (await rowsOf(today, todayIso(), f.RECEPTION))[0];
  assert.deepEqual(receptionToday.actions, { noShow: false }, 'the reception never marks a guest absent');
  assert.equal(receptionToday.arrivalSasLock, null, 'the reception opens the mini SAS of the day');
  assert.deepEqual((await rowsOf(later, `${FAR_YEAR}-03-20`))[0].actions, { noShow: false });
  assert.equal((await rowsOf(later, `${FAR_YEAR}-03-20`, f.RECEPTION))[0].arrivalSasLock, 'future');
});

test('rules 15-16 — the planning cards carry `arrivalSasDone` (everyone) and `arrivalSasLock` (reception only); an arrived or absent visit is locked to the reception', async () => {
  const id = f.book({ date: todayIso() });
  const eventOf = async (user) => (await run('planningEvents', { query: { from: todayIso(), to: todayIso() }, user })).body.find((e) => e.id === id);
  assert.equal((await eventOf(f.ADMIN)).arrivalSasDone, false);
  assert.deepEqual((await eventOf(f.RECEPTION)).actions, { noShow: false });
  assert.equal((await eventOf(f.RECEPTION)).arrivalSasLock, null);
  f.db.prepare("UPDATE resource_bookings SET arrivedAt = datetime('now') WHERE id = ?").run(id);
  assert.equal((await eventOf(f.ADMIN)).arrivalSasDone, true);
  assert.equal((await eventOf(f.RECEPTION)).arrivalSasLock, 'done');
});

test('UI2-6 — « Client absent » answers the booking with its `actions`: nothing is offered any more', async () => {
  const id = f.book({ date: todayIso() });
  const out = await run('noShow', { params: { id: String(id) }, user: f.ADMIN }, visitController);
  assert.equal(out.code, 200);
  assert.ok(out.body.booking.noShowAt);
  assert.deepEqual(out.body.booking.actions, { noShow: false });
});

test('UI2-5 — a paid visit on an install without Qonto: the refusal is silent; a reste still due is not', async () => {
  f.setIssuer(null);
  const paid = f.book();
  const quiet = (await f.call('commit', { id: paid, body: { extras: [f.extra(f.beer, 2)], payment: { tenders: f.card(6300) } } })).body.visit.invoiceable;
  assert.deepEqual([quiet.ok, quiet.code, quiet.silent], [false, 'ISSUER_UNAVAILABLE', true]);
  const due = f.book();
  const owing = (await f.call('commit', { id: due, body: { extras: [f.extra(f.beer, 2)] } })).body.visit.invoiceable;
  assert.deepEqual([owing.ok, owing.code, owing.silent], [false, 'REMAINING_DUE', false]);
});

// specs/resources/outside-booking-fiche-page.md rules 15-16 — the state of an outside visit's mini SAS on every booking payload: `arrivalSasLock` on the reception's payload (a booking whose day is past is
// locked `past`, a client marked absent `done`), the reception's planning projection keeps `arrivalSasDone` and the lock and carries no finance, `actions.arrive` gone (`actions.noShow` kept).
const onDay = (iso) => `${iso}T12:00:00Z`;
async function atDay(iso, fn) {
  const before = f.now();
  f.setNow(onDay(iso));
  try {
    return await fn();
  } finally {
    f.setNow(before.toISOString());
  }
}

test('rule 15 — getOne as the reception of a booking whose day is past is locked `past`', async () => {
  const id = f.book({ date: new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10) });
  assert.equal((await run('getOne', { params: { id: String(id) }, user: f.RECEPTION })).body.arrivalSasLock, 'past');
});

test('rule 15 — a client marked absent closes the mini SAS for the reception (`done`)', () => atDay(f.DAY, async () => {
  const id = f.book();
  assert.equal((await f.call('noShow', { id })).code, 200);
  assert.equal((await run('getOne', { params: { id: String(id) }, user: f.RECEPTION })).body.arrivalSasLock, 'done');
}));

test('rule 15 — a done visit: the reception planning projection keeps arrivalSasDone and the lock, and carries no finance', () => atDay(f.DAY, async () => {
  const id = f.book();
  assert.equal((await f.call('commit', { id, body: {}, user: f.RECEPTION })).code, 200);
  const projected = (await run('planningEvents', { query: { from: f.DAY, to: f.DAY }, user: f.RECEPTION })).body.find((b) => b.id === id);
  assert.equal(projected.arrivalSasDone, true);
  assert.equal(projected.arrivalSasLock, 'done');
  assert.ok(!('totalPrice' in projected), 'the reception projection still carries no finance');
}));

test('rule 16 — every booking payload (one booking, a list, the planning events) carries no actions.arrive; actions.noShow stays', () => atDay(f.DAY, async () => {
  const id = f.book();
  const one = (await run('getOne', { params: { id: String(id) } })).body;
  assert.deepEqual(Object.keys(one.actions), ['noShow']);
  const listed = (await run('list', { query: { resourceId: String(one.resourceId), date: f.DAY } })).body.find((b) => b.id === id);
  assert.ok(!('arrive' in listed.actions));
  const events = (await run('planningEvents', { query: { from: f.DAY, to: f.DAY } })).body.find((b) => b.id === id);
  assert.ok(!('arrive' in events.actions));
}));
