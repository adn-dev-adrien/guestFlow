// specs/resources/hourly-resource-booking-notice.md rules 1-8 — the notice a customer gives to book a cold hourly resource, apart from the heat-up:
// customer channels only, cold slots only, never undone for a held block, the ignition untouched, a whole number of hours from 0 to 48.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('../plugins/hourly-resources/tests/outsideBookingFixture');
const { buildDays, validateBlock, toAbsMinutes } = require('../plugins/hourly-resources/availability');
const { createScheduler } = require('../plugins/hourly-resources/scheduler');
const { seed } = require('../plugins/hourly-resources/tests/hourlySchedulingFixture');
const { ignitionMoment } = require('../plugins/hourly-resources/ignition');
const resourcesController = require('../domains/catalogue/controllers/resourcesController');
const resourcesModel = require('../domains/catalogue/models/resourcesModel');

const TODAY = '2026-11-15'; // date-literal-ok: the suite runs on its own clock (fixture NOW = 11:00 Paris)
const stateAt = (days, start) => days[0].slots.find((slot) => slot.start === start).state;

// --- availability: the pure rule -------------------------------------------------------------------------------------------------------------------------

const resource = (over = {}) => ({
  slotDuration: 60, minimumUsageMinutes: 60, openTime: '08:00', closeTime: '22:00', heatUpMinutes: 0, heatRetentionMinutes: 0, ...over,
});
const NOW = toAbsMinutes('2026-09-12', '10:00'); // date-literal-ok: pinned day
const days = (over = {}, extra = {}) => buildDays({
  resource: resource(over), stayDates: ['2026-09-12'], notBefore: NOW, ...extra, // date-literal-ok: pinned day
});

test('rule 1 — notice 0: the slots are those of today, with or without a customer', () => {
  const plain = days({ bookingNoticeHours: 0 });
  assert.deepEqual(days({ bookingNoticeHours: 0 }, { noticeFrom: NOW }), plain);
  assert.deepEqual(days({}, { noticeFrom: NOW }), days({ bookingNoticeHours: 0 }));
  assert.equal(stateAt(plain, '10:00'), 'free');
});

test('rules 3-4 — a customer, cold, notice 5 h and heat-up 0: slots before now + 5 h are heating, the first one after is free', () => {
  const slots = days({ bookingNoticeHours: 5 }, { noticeFrom: NOW });
  assert.equal(stateAt(slots, '10:00'), 'heating');
  assert.equal(stateAt(slots, '14:00'), 'heating');
  assert.equal(stateAt(slots, '15:00'), 'free');
});

test('rule 4 — the stricter wins: a heat-up of 480 min beats a notice of 5 h, a notice of 12 h beats a heat-up of 480 min', () => {
  assert.equal(stateAt(days({ bookingNoticeHours: 5, heatUpMinutes: 480 }, { noticeFrom: NOW }), '17:00'), 'heating');
  assert.equal(stateAt(days({ bookingNoticeHours: 5, heatUpMinutes: 480 }, { noticeFrom: NOW }), '18:00'), 'free');
  assert.equal(stateAt(days({ bookingNoticeHours: 12, heatUpMinutes: 480 }, { noticeFrom: NOW }), '21:00'), 'heating');
});

test('rule 3 — a warm slot (a use ended within the retention) ignores the notice', () => {
  const occupancy = [{ date: '2026-09-12', start: '10:00', end: '11:00' }]; // date-literal-ok: pinned day
  const slots = days({ bookingNoticeHours: 5, heatRetentionMinutes: 480 }, { noticeFrom: NOW, occupancy });
  const slot = slots[0].slots.find((s) => s.start === '12:00');
  assert.equal(slot.warm, true);
  assert.equal(slot.state, 'free');
  const cold = days({ bookingNoticeHours: 5, heatRetentionMinutes: 0 }, { noticeFrom: NOW, occupancy });
  assert.equal(stateAt(cold, '12:00'), 'heating');
});

test('rule 2 — an operator (no noticeFrom) is never held by the notice', () => {
  assert.equal(stateAt(days({ bookingNoticeHours: 5 }), '10:00'), 'free');
  const block = { date: '2026-09-12', start: '10:00', end: '11:00' }; // date-literal-ok: pinned day
  assert.equal(validateBlock({ resource: resource({ bookingNoticeHours: 5 }), block, notBefore: NOW }).ok, true);
  assert.deepEqual(validateBlock({ resource: resource({ bookingNoticeHours: 5 }), block, notBefore: NOW, noticeFrom: NOW }), { ok: false, reason: 'heating' });
});

test('rule 6 — a held start is never refused by the notice', () => {
  const block = { date: '2026-09-12', start: '10:00', end: '11:00' }; // date-literal-ok: pinned day
  const held = validateBlock({
    resource: resource({ bookingNoticeHours: 5 }), block, notBefore: NOW, noticeFrom: NOW, heldStart: true,
  });
  assert.equal(held.ok, true);
});

test('rule 5 — a slot held by the notice reads « heating », as one held by the heat-up', () => {
  const byNotice = days({ bookingNoticeHours: 5 }, { noticeFrom: NOW });
  const byHeatUp = days({ heatUpMinutes: 300 }, { notBefore: NOW, heatFrom: NOW });
  assert.deepEqual(byNotice[0].slots.map((s) => s.state), byHeatUp[0].slots.map((s) => s.state));
});

// --- the offer: website, « Mon bain », vouchers -----------------------------------------------------------------------------------------------------------

const bath = fx.newResource({ openTime: '10:00', closeTime: '22:00', heatUpMinutes: 0 });
const noticeOf = (hours, heatUp = 0) => fx.db.prepare('UPDATE resources SET bookingNoticeHours = ?, heatUpMinutes = ? WHERE id = ?').run(hours, heatUp, bath);
const offered = (extra = {}) => fx.offer.freeSlots({
  resourceId: bath, from: TODAY, to: TODAY, minutes: 60, now: fx.NOW, ...extra,
}).days.flatMap((day) => day.slots.map((slot) => slot.start));

test('rules 2-4 — the offer: a customer channel starts 5 h after now (11:00 Paris), the operator-style call is unchanged', () => {
  noticeOf(5);
  assert.equal(offered({ customerChannel: true })[0], '16:00');
  assert.equal(offered()[0], '11:00');
  noticeOf(0);
  assert.equal(offered({ customerChannel: true })[0], '11:00');
});

test('rule 4 — the offer: a heat-up of 480 min wins over a notice of 5 h', () => {
  noticeOf(5, 480);
  assert.equal(offered({ customerChannel: true })[0], '19:00');
  noticeOf(0, 0);
});

test('rules 2, 6 — a hold on a customer channel is refused within the notice; without the flag, or on the buyer’s own hold, it is not', () => {
  noticeOf(5);
  const hold = (start, end, extra = {}) => fx.offer.hold({
    resourceId: bath, date: TODAY, start, end, ref: 'notice-hold', now: fx.NOW, ...extra,
  });
  assert.equal(hold('12:00', '13:00', { customerChannel: true }).ok, false);
  assert.equal(hold('12:00', '13:00').ok, true, 'no customer flag: no notice');
  assert.equal(hold('12:00', '13:00', { customerChannel: true }).ok, true, 'the buyer’s own hold is never refused by the notice');
  fx.offer.release('notice-hold');
  assert.equal(hold('16:00', '17:00', { customerChannel: true }).ok, true);
  fx.offer.release('notice-hold');
  noticeOf(0);
});

// --- the scheduler: guest app and shop extras ---------------------------------------------------------------------------------------------------------

const scheduled = (over = {}, settings = {}) => {
  const ctx = seed({ hoursSold: 3, sessions: [], resource: { openTime: '08:00', closeTime: '22:00', ...settings } });
  ctx.db.exec('ALTER TABLE resources ADD COLUMN bookingNoticeHours INTEGER DEFAULT 0');
  ctx.db.prepare('UPDATE resources SET bookingNoticeHours = 5 WHERE id = ?').run(ctx.resourceId);
  const scheduler = createScheduler(ctx.db);
  const stay = { id: 500, ...ctx.reservation };
  const at = new Date('2026-09-12T10:00:00+02:00'); // date-literal-ok: pinned clock
  const ask = (sessions, extra = {}) => scheduler.validateSessions({
    resourceId: ctx.resourceId, propertyId: 1, stay, now: at, heatFrom: at, sessions, ...extra, ...over,
  });
  const slots = (extra = {}) => scheduler.slotsForStay({
    resourceId: ctx.resourceId, propertyId: 1, stay, now: at, heatFrom: at, ...extra, ...over,
  }).days.find((day) => day.date === '2026-09-12').slots; // date-literal-ok: pinned day
  return { ctx, ask, slots };
};
const session = (start, end) => ({ date: '2026-09-12', start, end }); // date-literal-ok: pinned day

test('rule 2 — the guest app: a customer reads « heating » within the notice; the arrival SAS (no flag) does not', () => {
  const { slots } = scheduled();
  const state = (list, start) => list.find((slot) => slot.start === start).state;
  const customer = slots({ customerChannel: true });
  assert.equal(state(customer, '14:00'), 'heating');
  assert.notEqual(state(customer, '16:00'), 'heating');
  assert.notEqual(state(slots(), '14:00'), 'heating');
});

test('rules 2, 6 — validation: refused within the notice for a customer, accepted without the flag, and never when alreadyHeating', () => {
  const { ask } = scheduled();
  const first = (verdict) => verdict.results[0];
  assert.equal(first(ask([session('14:00', '15:00')], { customerChannel: true })).reason, 'heating');
  assert.equal(ask([session('14:00', '15:00')]).ok, true);
  assert.equal(ask([session('14:00', '15:00')], { customerChannel: true, alreadyHeating: true }).ok, true);
  assert.equal(ask([session('16:00', '17:00')], { customerChannel: true }).ok, true);
});

test('rule 3 — validation: a session warm thanks to an earlier use of the request is not held by the notice', () => {
  const { ask } = scheduled({}, { heatRetentionMinutes: 480 });
  const verdict = ask([session('16:00', '17:00'), session('17:15', '18:15')], { customerChannel: true });
  assert.equal(verdict.ok, true, JSON.stringify(verdict));
});

test('rule 7 — the ignition reads the heat-up only: the staff check is asked at start − heatUp, the notice moves nothing', () => {
  const asked = [];
  const { ask } = scheduled({}, { heatUpMinutes: 120 });
  ask([session('17:00', '18:00')], {
    customerChannel: true, canIgnite: ({ date, time }) => { asked.push(`${date} ${time}`); return true; },
  });
  assert.deepEqual(asked, ['2026-09-12 15:00']); // date-literal-ok: pinned day
  assert.equal(ignitionMoment({ start: '17:00' }, 120), ignitionMoment({ start: '17:00', bookingNoticeHours: 48 }, 120));
});

// --- the resource form: validation ----------------------------------------------------------------------------------------------------------------------

function respond() {
  return {
    statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; },
  };
}
const call = (handler, params, body) => {
  const res = respond();
  handler({ params, body, query: {}, user: { role: 'admin' } }, res);
  return res;
};
const storedNotice = (id) => fx.db.prepare('SELECT bookingNoticeHours FROM resources WHERE id = ?').get(Number(id)).bookingNoticeHours;
const body = (over = {}) => ({
  name: 'Bain', quantity: 1, price: 0, priceType: 'per_hour', ...over,
});

test('rule 8 — a notice of −1, 2.5, 49 or « abc » is refused with a French message; 0 and 5 are accepted and stored', () => {
  const id = String(resourcesModel.insert(body()));
  for (const value of [-1, 2.5, 49, 'abc']) {
    const res = call(resourcesController.update, { id }, body({ bookingNoticeHours: value }));
    assert.equal(res.statusCode, 422, String(value));
    assert.deepEqual(res.body.details, [{ field: 'bookingNoticeHours', message: 'Nombre entier d’heures entre 0 et 48' }]);
  }
  for (const value of [0, 5, 48]) {
    const res = call(resourcesController.update, { id }, body({ bookingNoticeHours: value }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(storedNotice(id), value);
  }
});

test('rule 1 — a save that does not send the notice keeps the stored one', () => {
  const id = String(resourcesModel.insert(body({ bookingNoticeHours: 7 })));
  assert.equal(storedNotice(id), 7);
  call(resourcesController.update, { id }, body());
  assert.equal(storedNotice(id), 7);
});
