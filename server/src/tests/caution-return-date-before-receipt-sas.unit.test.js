// specs/payments/reservation-payment-ledger.md rule 75, 2026-11-28 (and rule 12) (loop r1, prod-data-8) — a caution is never returned before
// it was received: the departure SAS stamps today when the stored return date is missing OR precedes the receipt (a fiche save had
// written a stale date without the tick; the SAS used to keep it with COALESCE).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./reservationSaveFixture');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const model = require('../domains/reservations/models/reservationsModel');

const TODAY = todayIso();
test.before(() => f.seed());

function stayWith(receivedOn, returnedOn) {
  const id = f.createStay();
  f.db.prepare('UPDATE reservations SET startDate = ?, endDate = ?, cautionReceived = 1, cautionReceivedDate = ?, cautionReturned = 0, cautionReturnedDate = ? WHERE id = ?')
    .run(f.inDays(-10), f.inDays(-7), receivedOn, returnedOn, id);
  return id;
}
const caution = (id) => { const r = f.rowOf(id); return { returned: Number(r.cautionReturned), on: r.cautionReturnedDate }; };

test('the departure SAS replaces a return date that precedes the receipt with today', () => {
  const id = stayWith(addDaysToIsoDate(TODAY, -8), addDaysToIsoDate(TODAY, -40));
  model.create(f.db).commitDepartureSas(id, { cautionReturned: true });
  assert.deepEqual(caution(id), { returned: 1, on: TODAY });
});

test('a return date on or after the receipt, or none, is kept / stamped as before', () => {
  const kept = stayWith(addDaysToIsoDate(TODAY, -8), addDaysToIsoDate(TODAY, -5));
  model.create(f.db).commitDepartureSas(kept, { cautionReturned: true });
  assert.deepEqual(caution(kept), { returned: 1, on: addDaysToIsoDate(TODAY, -5) });
  const none = stayWith(addDaysToIsoDate(TODAY, -8), null);
  model.create(f.db).commitDepartureSas(none, { cautionReturned: true });
  assert.deepEqual(caution(none), { returned: 1, on: TODAY });
});
