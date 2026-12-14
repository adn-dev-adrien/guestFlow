// specs/guest-app/guest-app-arrival-time.md rule 35 — a bath moved alone on a stay that has started: the hour is kept, the evening difference is collected where
// the engine collects a sale taken now (the end-of-stay complement, or the card); only a closed stay refuses it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const reservations = require('../domains/reservations/models/reservationsModel');
const stayClock = require('../domains/reservations/models/stayClockModel');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
const controller = require('../domains/reservations/controllers/reservationsController');
const { todayIso } = require('../shared/localDate');
const { wallClockToDate } = require('../domains/reservations/utils/stayWindow');

seed();
let lodging = 9700;
const EVENING = [{ articleRef: 'custom', label: 'Bain — supplément soirée', amount: 10, quantity: 1, fulfilmentRef: 'evening:resource:1' }];

function startedStay() {
  const today = todayIso();
  lodging += 1;
  const id = stay({ propertyId: lodging, startDate: today, checkInTime: '12:00', nights: 2 });
  const now = wallClockToDate(today, '14:30');
  stayClock.withNow(now, () => reservations.captureArrivalExtrasBaselineIfDue(id));
  return { id, now };
}

test('I5 — the evening difference of a bath moved on a started stay is quoted and written at the departure, the hour kept', () => {
  const { id, now } = startedStay();
  const quoted = atc.quote(id, { time: '12:00', requests: EVENING, now });
  assert.deepEqual([quoted.status, quoted.totalCents, quoted.collectAt], [200, 1000, 'departure'], JSON.stringify(quoted));
  const done = atc.apply(id, { time: '12:00', requests: EVENING, payment: 'note', acceptedTotalCents: 1000, now });
  assert.deepEqual([done.status, done.totalCents, done.collectAt], [200, 1000, 'departure'], JSON.stringify(done));
  const stored = row(id);
  assert.equal(stored.checkInTime, '12:00');
  assert.equal(stored.complementAmount, 0, 'nothing joins the arrival complement of a started stay');
  assert.equal(stored.endOfStayComplementAmount, 10);
  const saved = JSON.stringify({ ...stored, updatedAt: null });
  assert.equal(controller.performUpdate(id, storedBody(id)).status, 200);
  assert.equal(JSON.stringify({ ...row(id), updatedAt: null }), saved, 'an ordinary fiche save changes nothing');
});

test('I5 — by card on a started stay: the card settles the departure line', () => {
  const { id, now } = startedStay();
  const done = atc.apply(id, {
    time: '12:00', requests: EVENING, payment: 'card', paid: { amountCents: 1000, paidDate: todayIso(), ref: '5', source: 'guestOrder' }, orderRef: 'order:5', now,
  });
  assert.deepEqual([done.status, done.settledCents, done.collectAt], [200, 1000, 'departure'], JSON.stringify(done));
  assert.equal(row(id).endOfStayComplementAmount, 0, 'nothing left to collect at the departure');
});

test('I5 — a closed stay (the departure complement collected) refuses the evening difference', () => {
  const { id, now } = startedStay();
  db.prepare('UPDATE reservations SET endOfStayComplementPaid = 1 WHERE id = ?').run(id);
  const refused = atc.quote(id, { time: '12:00', requests: EVENING, now });
  assert.ok(refused.status >= 400, JSON.stringify(refused));
  assert.ok(['ARRIVAL_CLOSED', 'MID_STAY_EXTRAS_CLOSED'].includes(refused.body.code), refused.body.code);
});
