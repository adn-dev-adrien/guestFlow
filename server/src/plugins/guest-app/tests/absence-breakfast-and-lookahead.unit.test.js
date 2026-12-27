// specs/pricing/hourly-absences.md rules 12ter, 13, 14 and 16 — the breakfast (its hour lives on its line, prepared by the team or not), a reopening further than the
// usual lookahead, « Dès que possible » just before an absence, and a card order paid once its delivery time can no longer be kept.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');
const { deliveryAfterPayment, deliveryPicker, serviceState } = require('../serviceHours');
const createServiceHoursModel = require('../models/serviceHoursModel');
const { toParisIso, wallClockToDate } = require('../../../domains/reservations/utils/stayWindow');

const {
  addOption, db, isoPlus, openOrdering, seedStay, sell,
} = fx;

const D = isoPlus(1);
const NEXT = isoPlus(2);
const WEEK = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, [{ from: '08:00', to: '19:00' }]]));
const at = (date, time) => wallClockToDate(date, time);
const schedule = (over = {}) => ({
  unconstrained: false, weekly: WEEK, exceptions: [], closures: [], absences: [{ startAt: `${D}T11:00`, endAt: `${D}T22:00` }], ...over,
});
const stay = { startDate: isoPlus(-1), endDate: isoPlus(4) };

const BREAKFAST = addOption({ id: 451, title: 'Petit-déjeuner', price: 12, priceType: 'per_person_per_night', autoOptionType: 'breakfast' });
createServiceHoursModel(db).save(null, { weekly: WEEK, exceptions: [] });

for (const needsStaff of [0, 1]) {
  test(`rules 13, 16 — breakfast (needsStaff ${needsStaff}): no morning inside the absence is offered nor taken, and one already ordered is listed to the operator`, async () => {
    sell('option', BREAKFAST, { needsStaff, leadMinutes: 30 });
    const stayId = seedStay({ start: -1, end: 4 });
    const ctx = await openOrdering(stayId, { guestHost: 'sejour.example.test', now: at(D, '12:00') });
    const line = (mornings) => ({ lines: [{ kind: 'breakfast', id: BREAKFAST, mornings, time: '09:00', persons: 2 }], payment: 'note' });
    const mornings = async () => (await ctx.call('GET', '/public/v1/guest/shop')).body.data.categories.flatMap((c) => c.items).find((i) => i.id === BREAKFAST).mornings.map((m) => m.date);
    try {
      assert.ok((await mornings()).includes(NEXT));
      const before = await ctx.call('POST', '/public/v1/guest/orders', line([NEXT]));
      assert.equal(before.status, 200, JSON.stringify(before.body));
      db.prepare('INSERT INTO operator_absences (startAt, endAt) VALUES (?, ?)').run(`${D}T11:00`, `${NEXT}T14:00`);
      assert.ok(!(await mornings()).includes(NEXT));
      assert.ok((await mornings()).includes(isoPlus(3)));
      const refused = await ctx.call('POST', '/public/v1/guest/orders', line([NEXT]));
      assert.equal(refused.status, 409, JSON.stringify(refused.body));
      const due = (range) => ctx.api.absenceImpact(range).orders.filter((o) => o.key === `order-${before.body.data.orderId}`);
      const [listed] = due({ startAt: `${D}T11:00`, endAt: `${NEXT}T14:00` });
      assert.match(listed.label, / 9 h · /);
      assert.deepEqual(due({ startAt: `${D}T11:00`, endAt: `${D}T22:00` }), []);
    } finally {
      await ctx.close();
      db.prepare('DELETE FROM operator_absences').run();
    }
  });
}

test('rule 12ter — an absence followed by a long closure: a stay after it keeps its shop, one that ends inside it finds it closed', () => {
  const holidays = schedule({ closures: [{ startDate: NEXT, endDate: isoPlus(20) }] });
  const state = (start, end) => serviceState({
    now: at(D, '12:00'), stay: { startDate: isoPlus(start), endDate: isoPlus(end) }, schedule: holidays, lang: 'fr',
  });
  assert.equal(state(40, 43).closed, undefined);
  assert.equal(state(-1, 25).nextOpening.slice(0, 16), `${isoPlus(20)}T08:00`);
  assert.equal(state(-1, 18).closed, true);
});

test('rule 13 — « Dès que possible » is not said of a time that comes after the absence', () => {
  const asap = (time) => deliveryPicker({ now: at(D, time), stay, leadMinutes: 30, schedule: schedule(), lang: 'fr' }).asap;
  assert.match(asap('10:00').label, /vers 10 h 30$/);
  assert.equal(asap('10:45'), null);
});

test('rule 14 — an order paid too late for its time moves past the absence', () => {
  const moved = deliveryAfterPayment({
    deliverAt: at(D, '11:00').toISOString(), leadMinutes: 30, at: at(D, '10:50'), stay, schedule: schedule(),
  });
  assert.equal(moved.moved, true);
  assert.equal(toParisIso(new Date(moved.deliverAt)).slice(0, 16), `${NEXT}T08:30`);
});
