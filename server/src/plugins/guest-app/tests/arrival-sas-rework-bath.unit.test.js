// specs/sas/arrival-sas-rework.md rules 22-25 — the « Bain nordique » page of the arrival SAS plans the bath through the guest app's own engine: the same days, slots and prices
// as the guest's « Changer une séance » (rule 23), the same move-and-price rules (guest-bath-session-move rules 10-12), the slot and the price judged again on write (rule 24),
// a first session for a stay that sold the bath and has none, and the arrival commit that never rewrites a session the page wrote (rule 25).
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const fx = require('./guestArrivalFixtures');

const { db, openArrival, row } = fx;
const extraSale = require('../../../utils/extraSale');
const sasCommitHooks = require('../../../utils/sasCommitHooks');
const { createSasStep } = require('../../hourly-resources/sasStep');
const reservationsModel = require('../../../models/reservationsModel');

const BATH = fx.addBath({ id: 377, price: 30 });
db.prepare("UPDATE resources SET showsPlanningCard = 1, hourlyEveningStart = '19:00', hourlyEveningRate = 40, heatUpMinutes = 0, openTime = '08:00', closeTime = '22:00' WHERE id = ?").run(BATH);
fx.sell('resource', BATH);
for (let p = 9701; p <= 9720; p += 1) db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, ?)').run(BATH, p);

const GUEST = `/public/v1/guest/shop/resources/${BATH}/shifts`;
const end = (start) => `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:00`;
const sessionsOf = (id) => JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions || '[]');
const supplementLines = (id) => db.prepare('SELECT * FROM reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ?').all(id, `evening:resource:${BATH}`);
const billedOf = (id) => supplementLines(id).reduce((sum, line) => sum + Number(line.amount), 0);

// A stay arriving in three days, the bath sold with `start` on its first day (none: the hours are sold and not placed).
async function withStay(start, run, options = {}) {
  const ctx = await openArrival({ daysAhead: 3, ...options });
  try {
    const session = start ? [{ date: ctx.startDate, start, end: end(start) }] : [];
    const sold = extraSale.sell(ctx.stayId, [{ articleRef: `resource:${BATH}`, quantity: 1, sessions: session }], { source: 'shop', now: ctx.at });
    assert.equal(sold.status, 200, JSON.stringify(sold.body));
    const admin = (suffix, method = 'GET', body) => ctx.call(method, `/api/guest-app/reservations/${ctx.stayId}/bath/${suffix}`, body);
    await run({ ...ctx, admin });
  } finally {
    db.prepare('DELETE FROM reservation_resources WHERE resourceId = ?').run(BATH);
    db.prepare('DELETE FROM reservation_custom_options WHERE fulfilmentRef = ?').run(`evening:resource:${BATH}`);
    await ctx.close();
  }
}

const slotAt = (days, date, start) => days.find((day) => day.date === date).slots.find((slot) => slot.start === start);
const open = (days) => days.map((day) => ({ date: day.date, slots: day.slots.filter((slot) => !slot.unavailable) }));

test('rule 23 — the operator reads the guest app’s days, slots and prices for the same stay, and also the slots that cannot be chosen, with their reason', () => withStay('17:00', async (s) => {
  const guest = await s.call('GET', `${GUEST}?date=${s.startDate}&start=17:00`);
  const admin = await s.admin(`shifts?resourceId=${BATH}&date=${s.startDate}&start=17:00`);
  assert.equal(admin.status, 200, JSON.stringify(admin.body));
  assert.equal(admin.body.mode, 'move');
  assert.deepEqual(open(admin.body.days).map((day) => day.slots.map(({ start, end: to, priceLabel, supplement }) => [start, to, priceLabel, supplement])),
    guest.body.data.days.map((day) => day.slots.map(({ start, end: to, priceLabel, supplement }) => [start, to, priceLabel, supplement])),
    'the bookable slots and their price labels are the guest app’s');
  assert.match(slotAt(admin.body.days, s.startDate, '20:00').pickLabel, /^Soirée · \+10\s€$/);
  assert.equal(slotAt(admin.body.days, s.startDate, '18:00').pickLabel, 'Inclus');
  assert.equal(slotAt(admin.body.days, s.startDate, '20:00').supplement, 10);
  const off = admin.body.days.flatMap((day) => day.slots).filter((slot) => slot.unavailable);
  assert.ok(off.length > 0 && off.every((slot) => typeof slot.reasonLabel === 'string' && slot.reasonLabel.length > 0), 'a slot out of reach is greyed with its reason');
  assert.equal(guest.body.data.days.flatMap((day) => day.slots).some((slot) => slot.unavailable), false, 'the guest never sees them');
  const refused = await s.admin('move', 'POST', {
    resourceId: BATH, date: s.startDate, start: '17:00', to: off[0].start, toDate: admin.body.days.find((day) => day.slots.includes(off[0])).date,
  });
  assert.deepEqual([refused.status, refused.body.code], [409, 'SLOT_UNAVAILABLE'], 'a greyed slot cannot be chosen');
}));

test('rule 23 — a move to the dearer band owes the difference, which becomes a line of the arrival complement', () => withStay('17:00', async (s) => {
  const before = Math.round(row(s.stayId).finalPrice * 100);
  const move = { resourceId: BATH, date: s.startDate, start: '17:00', to: '20:00' };
  const quote = await s.admin('move/quote', 'POST', move);
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  assert.equal(quote.body.total, 10);
  assert.match(quote.body.supplementNotice, /complément d’arrivée/);
  assert.equal(sessionsOf(s.stayId)[0].start, '17:00', 'the quote writes nothing');
  const done = await s.admin('move', 'POST', { ...move, acceptedTotal: 10 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(sessionsOf(s.stayId)[0].start, '20:00');
  assert.equal(billedOf(s.stayId), 10);
  assert.equal(supplementLines(s.stayId)[0].inComplement, 1);
  assert.equal(Math.round(row(s.stayId).finalPrice * 100), before + 1000);
  const history = JSON.stringify(db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id DESC').all(s.stayId));
  assert.match(history, /SAS d’arrivée/, 'the history names the arrival SAS, not the guest');
}));

test('rule 23 — a move to the cheaper band lowers only what is not collected, and never refunds what is', () => withStay('17:00', async (s) => {
  const up = { resourceId: BATH, date: s.startDate, start: '17:00', to: '20:00' };
  assert.equal((await s.admin('move', 'POST', { ...up, acceptedTotal: 10 })).status, 200);
  const down = { resourceId: BATH, date: s.startDate, start: '20:00', to: '17:00' };
  const lowered = await s.admin('move/quote', 'POST', down);
  assert.equal(lowered.body.total, 0, 'a lowered note asks nothing');
  assert.match(lowered.body.bathNotice, /baisse de 10/);
  assert.equal((await s.admin('move', 'POST', { ...down, acceptedTotal: 0 })).status, 200);
  assert.equal(billedOf(s.stayId), 0, 'what was not collected goes down');
  assert.equal((await s.admin('move', 'POST', { ...up, acceptedTotal: 10 })).status, 200);
  db.prepare('UPDATE reservations SET complementPaid = 1 WHERE id = ?').run(s.stayId);
  const kept = await s.admin('move/quote', 'POST', down);
  assert.match(kept.body.bathNotice, /pas remboursable/);
  assert.equal((await s.admin('move', 'POST', { ...down, acceptedTotal: 0 })).status, 200);
  assert.equal(billedOf(s.stayId), 10, 'what was collected stays billed: never refunded');
}));

test('rule 24 — the price is judged again on write: PRICE_CHANGED answers the fresh price and writes nothing', () => withStay('17:00', async (s) => {
  const stale = await s.admin('move', 'POST', {
    resourceId: BATH, date: s.startDate, start: '17:00', to: '20:00', acceptedTotal: 0,
  });
  assert.deepEqual([stale.status, stale.body.code, stale.body.total, stale.body.totalLabel], [409, 'PRICE_CHANGED', 10, stale.body.totalLabel]);
  assert.match(stale.body.totalLabel, /^10\s€$/);
  assert.equal(sessionsOf(s.stayId)[0].start, '17:00');
  assert.equal(billedOf(s.stayId), 0);
}));

test('rule 24 — a slot taken meanwhile answers 409 and the session stays where it was', () => withStay('17:00', async (s) => {
  const listed = await s.admin(`shifts?resourceId=${BATH}&date=${s.startDate}&start=17:00`);
  assert.equal(slotAt(listed.body.days, s.startDate, '18:00').unavailable, undefined, 'free when the page listed it');
  // Another stay takes it before the operator confirms.
  const other = await openArrival({ daysAhead: 3 });
  try {
    const sold = extraSale.sell(other.stayId, [{ articleRef: `resource:${BATH}`, quantity: 1, sessions: [{ date: s.startDate, start: '18:00', end: '19:00' }] }], { source: 'shop', now: s.at });
    assert.equal(sold.status, 200, JSON.stringify(sold.body));
    const refused = await s.admin('move', 'POST', {
      resourceId: BATH, date: s.startDate, start: '17:00', to: '18:00', acceptedTotal: 0,
    });
    assert.deepEqual([refused.status, refused.body.code], [409, 'SLOT_UNAVAILABLE']);
    assert.equal(sessionsOf(s.stayId)[0].start, '17:00');
  } finally {
    db.prepare('DELETE FROM reservation_resources WHERE reservationId = ?').run(other.stayId);
    await other.close();
  }
}));

test('rule 23 — a bath sold or offered and not planned is planned through the same engine and prices', () => withStay(null, async (s) => {
  const listed = await s.admin(`shifts?resourceId=${BATH}`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.mode, 'plan');
  assert.equal(slotAt(listed.body.days, s.startDate, '17:00').pickLabel, 'Inclus');
  assert.match(slotAt(listed.body.days, s.startDate, '20:00').pickLabel, /^Soirée · \+10\s€$/);
  const first = { resourceId: BATH, toDate: s.startDate, to: '20:00' };
  const quote = await s.admin('move/quote', 'POST', first);
  assert.equal(quote.body.total, 10);
  assert.deepEqual([(await s.admin('move', 'POST', { ...first, acceptedTotal: 0 })).body.code], ['PRICE_CHANGED']);
  assert.equal(sessionsOf(s.stayId).length, 0);
  const done = await s.admin('move', 'POST', { ...first, acceptedTotal: 10 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(sessionsOf(s.stayId).map((x) => [x.date, x.start, x.end]), [[s.startDate, '20:00', '21:00']]);
  assert.equal(billedOf(s.stayId), 10);
  const again = await s.admin(`shifts?resourceId=${BATH}`);
  assert.deepEqual([again.body.movable, again.body.message], [false, 'Toutes les heures du bain sont planifiées.']);
}));

test('rule 25 — the arrival commit does not rewrite the session the page wrote, nor bill its evening again', () => withStay('17:00', async (s) => {
  assert.equal((await s.admin('move', 'POST', {
    resourceId: BATH, date: s.startDate, start: '17:00', to: '20:00', acceptedTotal: 10,
  })).status, 200);
  const reservation = reservationsModel.getByIdWithDetails(s.stayId);
  const step = createSasStep({ db, scheduling: () => require('../../hourly-resources/schedulingModel').create(db), reservations: reservationsModel });
  assert.equal(step.data(s.stayId).persons >= 0, true);
  const prepared = sasCommitHooks.prepare({ reservation, pluginSteps: {}, db });
  assert.equal(prepared.writes.length, 0, 'no step payload: nothing is written to the sessions');
  assert.equal(prepared.items.filter((item) => /supplément soirée/.test(item.label)).length, 0, 'the supplement already on the complement is not billed twice');
  assert.equal(sessionsOf(s.stayId)[0].start, '20:00');
}));

test('rule 22 — a stay without the bath has nothing to plan: no resource in the step, the planning answers 404', async () => {
  const ctx = await openArrival({ daysAhead: 3 });
  try {
    const step = createSasStep({ db, scheduling: () => require('../../hourly-resources/schedulingModel').create(db), reservations: reservationsModel });
    assert.deepEqual(step.data(ctx.stayId).resources, []);
    const none = await ctx.call('GET', `/api/guest-app/reservations/${ctx.stayId}/bath/shifts?resourceId=${BATH}`);
    assert.equal(none.status, 404);
  } finally {
    await ctx.close();
  }
});

test('rule 22 — the reception plans the bath on the arrival day only, as it amends the SAS orders', () => withStay('17:00', async (s) => {
  s.staff.user = { roles: ['reception'] };
  const outside = await s.admin(`shifts?resourceId=${BATH}&date=${s.startDate}&start=17:00`);
  assert.equal(outside.status, 403, 'the arrival is three days ahead: outside the reception’s window');
  s.staff.user = null;
}));
