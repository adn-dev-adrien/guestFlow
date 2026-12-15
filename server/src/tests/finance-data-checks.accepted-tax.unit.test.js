// specs/accounting/finance-data-checks.md rule 24 (loop r3 prod-data-r3-2) — « Taxe de séjour manquante » can be accepted for one stay: it
// leaves the check (and the pending count) for the info check « acceptée », reversibly, and no other stay is touched.
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, seed, createStay, mark, rowOf } = require('./ledgerFixture');
const dataChecks = require('../domains/finance/models/financeDataChecksModel');
const controller = require('../domains/finance/controllers/financeDataChecksController');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

seed();
const lastNight = (id) => addDaysToIsoDate(rowOf(id).endDate, -1);
const at = (t, iso, run) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${iso}T12:00:00`).getTime() });
  try { return run(); } finally { t.mock.timers.reset(); }
};
const check = (data, key) => data.checks.find((c) => c.key === key);

// Anchored on the first of a month so every stay of a test falls in one fiscal year whatever the real date
// (a +500/+520 offset straddled 31 December on 20 days a year).
const firstOfMonth = `${inDays(500).slice(0, 7)}-01`;
function missingStay(t, offset) {
  const id = createStay({ startDate: addDaysToIsoDate(firstOfMonth, offset), endDate: addDaysToIsoDate(firstOfMonth, offset + 3) });
  db.prepare('UPDATE reservations SET touristTaxTotal = 0 WHERE id = ?').run(id);
  const day = addDaysToIsoDate(rowOf(id).endDate, 1);
  at(t, day, () => mark(id, { balancePaid: true, balancePaidDate: lastNight(id) }));
  return { id, day };
}

function patch(id, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  controller.setTouristTaxMissingAccepted({ params: { reservationId: String(id) }, body }, res);
  return res;
}

test('rule 24: accepting a stay moves it to the info check, restoring brings it back, the other stay stays listed', (t) => {
  const a = missingStay(t, 2);
  const b = missingStay(t, 15);
  const day = addDaysToIsoDate(rowOf(b.id).endDate, 1);
  const read = () => at(t, day, () => dataChecks.getDataChecks({ fiscalYear: Number(lastNight(a.id).slice(0, 4)) }).data);
  const ids = (data, key) => check(data, key).items.map((i) => i.reservationId);

  assert.deepEqual(ids(read(), 'tourist-tax-missing').sort(), [a.id, b.id].sort());
  assert.equal(patch(a.id, { accepted: true }).statusCode, 200);
  const accepted = read();
  assert.deepEqual(ids(accepted, 'tourist-tax-missing'), [b.id]);
  assert.deepEqual(ids(accepted, 'tourist-tax-missing-accepted'), [a.id]);
  assert.equal(check(accepted, 'tourist-tax-missing-accepted').items[0].actionLabel, 'Rétablir');
  assert.equal(check(accepted, 'tourist-tax-missing').items[0].actionLabel, 'Accepter');
  assert.equal(rowOf(b.id).touristTaxMissingAcknowledgedAt, null);

  assert.equal(patch(a.id, { accepted: false }).statusCode, 200);
  const restored = read();
  assert.deepEqual(ids(restored, 'tourist-tax-missing').sort(), [a.id, b.id].sort());
  assert.equal(check(restored, 'tourist-tax-missing-accepted').count, 0);
});

test('rule 24: the accepted check is information: it does not count as pending', (t) => {
  const a = missingStay(t, 60);
  const day = addDaysToIsoDate(rowOf(a.id).endDate, 1);
  const read = () => at(t, day, () => dataChecks.getDataChecks({ fiscalYear: Number(lastNight(a.id).slice(0, 4)) }).data);
  const pendingBefore = read().pendingCount;
  patch(a.id, { accepted: true });
  assert.ok(read().pendingCount <= pendingBefore);
  assert.equal(check(read(), 'tourist-tax-missing-accepted').severity, 'info');
  assert.equal(read().pendingCount, read().checks.filter((c) => c.count > 0 && c.severity !== 'info').length);
});

test('rule 24: a non-boolean choice is 400, an unknown stay is 404', () => {
  assert.equal(patch(1, { accepted: 'yes' }).statusCode, 400);
  assert.equal(patch(999999, { accepted: true }).statusCode, 404);
});
