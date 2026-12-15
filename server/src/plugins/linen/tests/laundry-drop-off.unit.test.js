const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

// specs/linen/laundry-inline-quantities.md §3 rules 4-10, §4.3 — PUT /api/laundry/drop-off/:date derives the
// signed manual line from the quantity the operator types.
const manualAdditionsModel = require('../manualAdditionsModel');
const dropOffController = require('../dropOffController');
const { fakeScheduleModel } = require('./laundry-schedule-fixtures');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

const DDL = `
  CREATE TABLE laundry_trip_manual_additions (
    tripDate TEXT PRIMARY KEY NOT NULL CHECK (length(tripDate) = 10),
    singleBeds INTEGER NOT NULL DEFAULT 0, doubleBeds INTEGER NOT NULL DEFAULT 0, babyBeds INTEGER NOT NULL DEFAULT 0,
    largeTowels INTEGER NOT NULL DEFAULT 0, mediumTowels INTEGER NOT NULL DEFAULT 0, smallTowels INTEGER NOT NULL DEFAULT 0,
    bathMats INTEGER NOT NULL DEFAULT 0, bathrobes INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
  )`;

const TRIP = addDaysToIsoDate(todayIso(), -30);
const PREV = addDaysToIsoDate(TRIP, -7);
const WEEKDAY = new Date(`${TRIP}T12:00:00Z`).getUTCDay();
const day = (iso, n) => addDaysToIsoDate(iso, n);

function res() {
  return { statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

// `stays` = [{ date, doubleBeds?, largeTowels? }]: linen released on `date`, counted by every window that holds it.
function fresh({ stays = [], skipped = [], extra = [] } = {}) {
  const db = new Database(':memory:');
  db.exec(DDL);
  const manual = manualAdditionsModel.create(db);
  const inWindow = (start, end, key) => stays.filter((s) => s.date > start && s.date <= end).reduce((n, s) => n + (s[key] || 0), 0);
  const laundryModel = {
    dropOffForWindow: (s, e) => ({ singleBeds: inWindow(s, e, 'singleBeds'), doubleBeds: inWindow(s, e, 'doubleBeds'), babyBeds: 0 }),
    dropOffBathroomForWindow: (s, e) => ({ largeTowels: inWindow(s, e, 'largeTowels'), mediumTowels: 0, smallTowels: 0 }),
    dropOffBathMatForWindow: () => ({ bathMats: 0 }),
    dropOffBathrobeForWindow: () => ({ bathrobes: 0 }),
  };
  const ctrl = dropOffController.create({
    manualAdditionsModel: manual,
    scheduleModel: fakeScheduleModel(WEEKDAY),
    extraTripsModel: { listAll: () => extra },
    skipsModel: { listAll: () => skipped },
    laundryModel,
  });
  const put = (date, counts) => { const r = res(); ctrl.set({ params: { date }, body: { counts } }, r); return r; };
  return { manual, stays, put };
}

test('rule 4: more than computed stores the difference, and the card then shows the figure typed', () => {
  const { put, manual } = fresh({ stays: [{ date: day(TRIP, -2), doubleBeds: 3 }] });
  const r = put(TRIP, { doubleBeds: 5 });
  assert.equal(r.statusCode, 200);
  assert.equal(manual.get(TRIP).doubleBeds, 2);
  assert.equal(r.body.dropOff.doubleBeds, 5);
  assert.equal(r.body.dropOffComputed.doubleBeds, 3);
  assert.equal(r.body.manualAddition.doubleBeds, 2);
});

test('rules 4, 8: less than computed stores a negative difference; 0 withdraws everything', () => {
  const { put, manual } = fresh({ stays: [{ date: day(TRIP, -2), doubleBeds: 3 }] });
  assert.equal(put(TRIP, { doubleBeds: 1 }).body.dropOff.doubleBeds, 1);
  assert.equal(manual.get(TRIP).doubleBeds, -2);
  const zero = put(TRIP, { doubleBeds: 0 });
  assert.equal(zero.body.dropOff.doubleBeds, 0);
  assert.equal(manual.get(TRIP).doubleBeds, -3);
});

test('rule 6: null goes back to the computed quantity and removes the row once the line is empty', () => {
  const { put, manual } = fresh({ stays: [{ date: day(TRIP, -2), doubleBeds: 3 }] });
  put(TRIP, { doubleBeds: 5 });
  const r = put(TRIP, { doubleBeds: null });
  assert.equal(r.body.dropOff.doubleBeds, 3);
  assert.equal(r.body.manualAddition, null);
  assert.deepEqual(manual.listAll(), {});
});

test('rule 5: only the types sent change, the others keep their line', () => {
  const { put, manual } = fresh({ stays: [{ date: day(TRIP, -2), doubleBeds: 3, largeTowels: 4 }] });
  put(TRIP, { doubleBeds: 5 });
  put(TRIP, { largeTowels: 1 });
  assert.equal(manual.get(TRIP).doubleBeds, 2);
  assert.equal(manual.get(TRIP).largeTowels, -3);
});

test('a target equal to the figure displayed leaves the type untouched', () => {
  const { put, manual } = fresh({ stays: [{ date: day(TRIP, -2), doubleBeds: 3 }] });
  const r = put(TRIP, { doubleBeds: 3, singleBeds: 0 });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(manual.listAll(), {});
  put(TRIP, { doubleBeds: 6 });
  put(TRIP, { doubleBeds: 6 });
  assert.equal(manual.get(TRIP).doubleBeds, 3);
});

test('rule 7: a stay booked later still counts: 3 set to 5 becomes 7 when 2 more are booked', () => {
  const f = fresh({ stays: [{ date: day(TRIP, -2), doubleBeds: 3 }] });
  f.put(TRIP, { doubleBeds: 5 });
  f.stays.push({ date: day(TRIP, -1), doubleBeds: 2 });
  const again = f.put(TRIP, { doubleBeds: null });
  assert.equal(again.body.dropOffComputed.doubleBeds, 5);
  f.put(TRIP, { doubleBeds: 7 });
  assert.equal(f.manual.get(TRIP).doubleBeds, 2);
});

test('edge: lines of an earlier skipped trip pushing the raw sum under 0 — 0 stores nothing, above 0 compensates', () => {
  const skippedDate = day(TRIP, -7);
  const f = fresh({ stays: [{ date: day(TRIP, -9), doubleBeds: 2 }], skipped: [skippedDate] });
  f.manual.set(skippedDate, { doubleBeds: -5 });
  const zero = f.put(TRIP, { doubleBeds: 0 });
  assert.equal(zero.body.dropOff.doubleBeds, 0);
  assert.deepEqual(f.manual.get(TRIP), f.manual.get(day(TRIP, 100)), 'no line on the trip');
  const four = f.put(TRIP, { doubleBeds: 4 });
  assert.equal(four.body.dropOff.doubleBeds, 4);
  assert.equal(four.body.dropOffComputed.doubleBeds, 0);
  assert.equal(f.manual.get(TRIP).doubleBeds, 7);
});

test('rule 10: an extra trip is editable, a skipped trip and a plain day answer 409', () => {
  const extraDate = day(TRIP, 2);
  const f = fresh({ stays: [{ date: day(extraDate, -1), singleBeds: 1 }], skipped: [day(TRIP, -7)], extra: [{ date: extraDate, pickUpAll: true, pickUp: {} }] });
  assert.equal(f.put(extraDate, { singleBeds: 3 }).statusCode, 200);
  const skipped = f.put(day(TRIP, -7), { singleBeds: 3 });
  assert.equal(skipped.statusCode, 409);
  assert.equal(skipped.body.code, 'LAUNDRY_TRIP_SKIPPED');
  const plain = f.put(day(TRIP, 1), { singleBeds: 3 });
  assert.equal(plain.statusCode, 409);
  assert.equal(plain.body.code, 'NOT_A_LAUNDRY_TRIP');
  assert.equal(PREV, day(TRIP, -7));
});

test('validation: the date, the counts object and every target are checked, nothing is written on a refusal', () => {
  const { put, manual } = fresh();
  assert.equal(put('2026-13-99', { doubleBeds: 1 }).body.code, 'INVALID_DATE');
  assert.equal(put('2000-01-01', { doubleBeds: 1 }).body.code, 'DATE_OUTSIDE_WINDOW');
  for (const bad of [undefined, null, [], {}, 'x', 3, { cats: 1 }, { doubleBeds: 1000 }, { doubleBeds: -1 }, { doubleBeds: 1.5 }, { doubleBeds: '3' }, { doubleBeds: NaN }, { doubleBeds: undefined }]) {
    const r = put(TRIP, bad);
    assert.equal(r.statusCode, 400, JSON.stringify(bad));
    assert.equal(r.body.code, 'INVALID_COUNTS');
    assert.match(r.body.error, /entier de 0 à 999/);
  }
  const noBody = res();
  dropOffController.create({ manualAdditionsModel: manual, scheduleModel: fakeScheduleModel(WEEKDAY), extraTripsModel: { listAll: () => [] }, skipsModel: { listAll: () => [] }, laundryModel: {} })
    .set({ params: { date: TRIP } }, noBody);
  assert.equal(noBody.statusCode, 400);
  assert.deepEqual(manual.listAll(), {});
});

test('validation: 0 and 999 are accepted bounds', () => {
  const { put } = fresh();
  assert.equal(put(TRIP, { doubleBeds: 999 }).body.dropOff.doubleBeds, 999);
  assert.equal(put(TRIP, { doubleBeds: 0 }).statusCode, 200);
});

test('model.merge overlays the named types in one transaction and deletes an emptied line', () => {
  const { manual } = fresh();
  manual.set(TRIP, { doubleBeds: 2, largeTowels: 1 });
  assert.deepEqual({ d: manual.merge(TRIP, { doubleBeds: -1 }).doubleBeds, l: manual.get(TRIP).largeTowels }, { d: -1, l: 1 });
  manual.merge(TRIP, { doubleBeds: 0, largeTowels: 0 });
  assert.deepEqual(manual.listAll(), {});
});
