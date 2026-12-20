// specs/resources/resource-hourly-scheduling.md rule 19 (a stay's bath session is never dropped by the quote; a NEW one is judged by the planning and refused
// 400 SESSION_OUT_OF_HOURS; a stored one is kept as stored), specs/resources/session-start-after-reset.md rule 11 (the stay engine prices chained starts),
// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 44 (stay sessions are priced off the grid, never filtered by today's settings). Loop Dec r1 hourly-resources-1, bath-slots-9.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const extraSale = require('../domains/reservations/utils/extraSale');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const controller = require('../domains/reservations/controllers/reservationsController');
const { liveHourlyResources, registerHourlySlotFulfilment } = require('./hourlyResourcesFixture');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const { createScheduler } = optionalPlugin(() => require('../plugins/hourly-resources/scheduler'));
const schedulingModel = optionalPlugin(() => require('../plugins/hourly-resources/schedulingModel'));

seed();
liveHourlyResources();
// Loop Dec r2 hourly-resources-4 — the sale path is judged by the real `hourly-slot` adapter, so a regression that refuses a chained start there turns these cases red.
if (!skipWithout(['hourly-resources'])) registerHourlySlotFulfilment(db);
const now = new Date();
const bathSql = "INSERT INTO resources (name, price, priceType, quantity, heatUpMinutes, hourlyEveningStart, hourlyEveningRate, hourlyNextDayRate, openTime, closeTime, slotDuration, turnoverMinutes, showsPlanningCard, minimumUsageMinutes) VALUES (?, 30, 'per_hour', 1, 0, '18:00', 50, ?, ?, '23:00', ?, 15, 1, 60)";
function bath(name, { open = '08:00', step = 60, next = null } = {}) {
  const id = Number(db.prepare(bathSql).run(name, next, open, step).lastInsertRowid);
  for (let p = 9701; p <= 9704; p += 1) db.prepare('INSERT INTO resource_properties (propertyId, resourceId) VALUES (?, ?)').run(p, id);
  return id;
}
const stored = (id, resourceId) => db.prepare('SELECT quantity, sessions, totalPrice FROM reservation_resources WHERE reservationId = ? AND resourceId = ?').all(id, resourceId)
  .map((r) => ({ ...r, sessions: r.sessions ? JSON.parse(r.sessions) : null }));
const times = (list) => (list || []).map((s) => `${s.start}-${s.end}`);
const fresh = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const bodyOf = (id, resourceId, sessions, over = {}) => {
  const r = row(id);
  return {
    propertyId: r.propertyId, clientId: r.clientId, startDate: r.startDate, endDate: r.endDate, checkInTime: r.checkInTime, checkOutTime: '10:00', platform: 'direct',
    adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0, depositDisabled: 1, options: [],
    resources: [{ resourceId, quantity: sessions.length, sessions }], ...over,
  };
};
function createStay(resourceId, sessions, propertyId = 9701) {
  const start = row(stay({ propertyId })).startDate;
  const res = fresh();
  controller.create({ body: { ...bodyOf(stay({ propertyId }), resourceId, sessions), startDate: start, endDate: addDaysToIsoDate(start, 3) }, user: { role: 'admin' } }, res);
  return res;
}
const dayOf = (id) => addDaysToIsoDate(row(id).startDate, 1);

test('a fiche keeps a chained after start and a chained before start, priced where the price changes (rule 19)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain chaîné');
  const a = stay({ propertyId: 9701 });
  const day = dayOf(a);
  const up = controller.performUpdate(a, bodyOf(a, bathId, [
    { date: day, start: '16:00', end: '17:00' }, { date: day, start: '17:15', end: '18:15' },
    { date: day, start: '20:00', end: '21:00' }, { date: day, start: '18:45', end: '19:45' },
  ]));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const [line] = stored(a, bathId);
  assert.deepEqual(times(line.sessions), ['16:00-17:00', '17:15-18:15', '18:45-19:45', '20:00-21:00']);
  // 30 + (45 min day 22.5 + 15 min evening 12.5) + 50 + 50
  assert.equal(line.totalPrice, 165);
});

test('a session 19:15-20:15 is cut at the evening switch 20:00, the outside booking figure (session-start-after-reset rule 6)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain soir');
  db.prepare("UPDATE resources SET hourlyEveningStart = '20:00' WHERE id = ?").run(bathId);
  const a = stay({ propertyId: 9701 });
  const day = dayOf(a);
  const up = controller.performUpdate(a, bodyOf(a, bathId, [{ date: day, start: '18:00', end: '19:00' }, { date: day, start: '19:15', end: '20:15' }]));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.deepEqual(times(stored(a, bathId)[0].sessions), ['18:00-19:00', '19:15-20:15']);
  // 30 + (45 min day 22.5 + 15 min evening 12.5)
  assert.equal(stored(a, bathId)[0].totalPrice, 30 + 35);
});

test('an opening not on a multiple of the step: the grid counts from openTime, 12:30 is kept (rule 19)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain 11h30', { open: '11:30' });
  const a = stay({ propertyId: 9701 });
  const day = dayOf(a);
  const up = controller.performUpdate(a, bodyOf(a, bathId, [{ date: day, start: '12:30', end: '13:30' }, { date: day, start: '13:30', end: '14:30' }]));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.deepEqual(times(stored(a, bathId)[0].sessions), ['12:30-13:30', '13:30-14:30']);
  assert.equal(stored(a, bathId)[0].totalPrice, 60);
});

test('fiche create: a chained session is stored, never answered 200 with sessions null', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain create');
  const first = stay({ propertyId: 9702 });
  const day = dayOf(first);
  const start = row(first).startDate;
  const res = fresh();
  controller.create({ body: { ...bodyOf(first, bathId, [{ date: day, start: '16:00', end: '17:00' }, { date: day, start: '17:15', end: '18:15' }]), startDate: start, endDate: addDaysToIsoDate(start, 3), propertyId: 9703 }, user: { role: 'admin' } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(times(stored(res.body.id, bathId)[0].sessions), ['16:00-17:00', '17:15-18:15']);
});

test('a NEW session the planning would not offer is refused 400 SESSION_OUT_OF_HOURS, nothing written (rule 19)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain refus');
  const a = stay({ propertyId: 9701 });
  const day = dayOf(a);
  for (const bad of [
    { start: '07:00', end: '08:00' }, // before the opening
    { start: '22:30', end: '23:30' }, // past the closing
    { start: '16:10', end: '17:10' }, // neither grid nor chained
    { start: '16:00', end: '16:30' }, // shorter than the minimum
    { start: '16:00', end: '17:30' }, // not a multiple of the step
  ]) {
    const res = controller.performUpdate(a, bodyOf(a, bathId, [{ date: day, ...bad }]));
    assert.equal(res.status, 400, `${bad.start}-${bad.end}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.code, 'SESSION_OUT_OF_HOURS');
    assert.deepEqual(stored(a, bathId), []);
  }
  const created = fresh();
  controller.create({ body: { ...bodyOf(a, bathId, [{ date: day, start: '07:00', end: '08:00' }]), startDate: row(a).startDate, endDate: row(a).endDate, propertyId: 9704 }, user: { role: 'admin' } }, created);
  assert.equal(created.statusCode, 400);
  assert.equal(created.body.code, 'SESSION_OUT_OF_HOURS');
});

test('a stored session today\'s settings would refuse is kept unchanged by a save that rewrites the lines (bath-slots-9)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain réglages');
  const a = stay({ propertyId: 9701 });
  const day = dayOf(a);
  const keep = [{ date: day, start: '16:15', end: '17:15' }];
  assert.equal(controller.performUpdate(a, bodyOf(a, bathId, [{ date: day, start: '16:00', end: '17:00' }])).status, 200);
  db.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ? AND resourceId = ?').run(JSON.stringify(keep), a, bathId);
  db.prepare("UPDATE resources SET openTime = '18:00', closeTime = '21:00', slotDuration = 90, minimumUsageMinutes = 180 WHERE id = ?").run(bathId);
  const r = row(a);
  const longer = bodyOf(a, bathId, keep, { endDate: addDaysToIsoDate(r.endDate, 1) });
  const up = controller.performUpdate(a, longer);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.deepEqual(stored(a, bathId)[0].sessions, keep);
  assert.equal(stored(a, bathId)[0].totalPrice, 30);
  db.prepare("UPDATE resources SET openTime = '08:00', closeTime = '23:00', slotDuration = 60, minimumUsageMinutes = 60 WHERE id = ?").run(bathId);
});

test('a guest app order of a chained slot is stored on the stay, not billed and lost (extraSale, rule 19)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain app');
  const a = stay({ propertyId: 9701 });
  const day = dayOf(a);
  const sell = (start, end) => extraSale.sell(a, [{ articleRef: `resource:${bathId}`, quantity: 1, sessions: [{ date: day, start, end }] }], { source: 'shop', now });
  assert.equal(sell('16:00', '17:00').status, 200);
  assert.equal(sell('17:15', '18:15').status, 200);
  assert.equal(sell('14:45', '15:45').status, 200);
  const all = stored(a, bathId).flatMap((r) => r.sessions || []);
  assert.deepEqual(times(all).sort(), ['14:45-15:45', '16:00-17:00', '17:15-18:15']);
});

test('a guest move of a session to a chained start keeps the hours placed (arrivalTimeChange, rule 19)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain move');
  const a = stay({ propertyId: 9701 });
  const day = dayOf(a);
  extraSale.sell(a, [{ articleRef: `resource:${bathId}`, quantity: 2, sessions: [{ date: day, start: '10:00', end: '11:00' }, { date: day, start: '13:00', end: '14:00' }] }], { source: 'shop', now });
  const scheduling = schedulingModel.create(db);
  const evening = {
    need: (resourceId, sessions) => Math.round(scheduling.eveningNeed({ resourceId, propertyId: row(a).propertyId, sessions }) * 100),
    lines: (reservationId, resourceId) => scheduling.eveningLines({ reservation: row(reservationId), resourceId }).map((l) => ({ lineId: l.lineId, cents: Math.round(l.amount * 100) })),
  };
  const time = row(a).checkInTime;
  const moves = [{ resourceId: bathId, date: day, start: '13:00', to: '11:15' }];
  const q = atc.quote(a, { time, sessionMoves: moves, evening, now });
  assert.equal(q.status, 200, JSON.stringify(q.body || q.error));
  const d = atc.apply(a, { time, sessionMoves: moves, evening, now, payment: q.totalCents > 0 ? 'note' : 'none', acceptedTotalCents: q.totalCents });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  const all = stored(a, bathId).flatMap((r) => r.sessions || []);
  assert.deepEqual(times(all).sort(), ['10:00-11:00', '11:15-12:15']);
});

test('the evening an order owes prices an off-grid session as the line did, not as a plain quantity (orderSupplement)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain soirée', { next: 20 });
  const day = dayOf(stay({ propertyId: 9701 }));
  const scheduler = createScheduler(db);
  const supplement = scheduler.orderSupplement({
    resourceId: bathId, propertyId: 9701, lineGain: { amount: 70, hours: 2 },
    sessions: [{ date: day, start: '17:15', end: '18:15' }, { date: day, start: '19:15', end: '20:15' }],
  });
  // banded 35 + 50 = 85, day only 30 + 30 = 60: evening 25; the line bills 70, so 10 above its own sessions in the day band: 25 - 10.
  assert.equal(supplement, 15);
});

test('a NEW session chained to a session of the same stay on ANOTHER line of the same resource is accepted (rule 19)', { skip: skipWithout(['hourly-resources']) }, () => {
  const bathId = bath('Bain deux lignes');
  const a = stay({ propertyId: 9701 });
  const day = dayOf(a);
  assert.equal(extraSale.sell(a, [{ articleRef: `resource:${bathId}`, quantity: 1, sessions: [{ date: day, start: '16:00', end: '17:00' }] }], { source: 'shop', now }).status, 200);
  const body = storedBody(a);
  const up = controller.performUpdate(a, { ...body, resources: [...body.resources, { resourceId: bathId, quantity: 1, sessions: [{ date: day, start: '17:15', end: '18:15' }] }] });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const all = stored(a, bathId).flatMap((r) => r.sessions || []);
  assert.deepEqual(times(all).sort(), ['16:00-17:00', '17:15-18:15']);
});
