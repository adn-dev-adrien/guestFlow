// specs/tourist-tax/tourist-tax-declared-checkbox.md rule 12 (round 4 loop 2, 2026-12-10: tourist-tax-e6; completes rule 11, D-L2-8) — a tax REFUND made after the stay
// was ticked « Déclarée » is a change of the tax like a rise: the row keeps the figure told to the commune, shown as declared, and the refunded part is a
// separate SIGNED row to declare (negative), with its own tick and reminder. A lower amount is never shown as declared.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const { mock } = test;
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, S, fiche, pay, rowOf, r2, register, refund,
} = require('./touristTaxLoopFixture');
const finance = require('../domains/finance/models/financeModel');
const report = require('../domains/pricing/models/touristTaxReportModel');

const atDay = (stay, offsetDays, fn) => {
  mock.timers.enable({ apis: ['Date'], now: new Date(`${rowOf(stay.id).endDate}T12:00:00`).getTime() + offsetDays * 86400000 });
  try { return fn(); } finally { mock.timers.reset(); }
};
const monthOf = (stay) => new Date(new Date(`${rowOf(stay.id).endDate}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 7);
const rowsOf = (stay, offset = 40) => atDay(stay, offset, () => report.getReport({ period: 'month', month: monthOf(stay) }).data.stays.filter((row) => row.reservationId === stay.id));
// What the reminder still counts of THIS stay: the rows of its month the operator has not ticked.
const dueOf = (stay) => atDay(stay, 40, () => report.getReport({ period: 'month', month: monthOf(stay), today: new Date(Date.now()).toISOString().slice(0, 10) }, { dueOnly: true })
  .data.stays.filter((row) => row.reservationId === stay.id && !row.declared).map((row) => row.taxAmount));
const taxLine = (id) => register(id).refundableLines.find((l) => /axe/i.test(l.label));

function declaredStay(adults = 3) {
  db.prepare('UPDATE properties SET touristTaxPerDayPerPerson = 1.2 WHERE id = ?').run(NO_ACOMPTE);
  const stay = fiche(NO_ACOMPTE, 'direct', { adults });
  pay(stay.id, S);
  assert.equal(atDay(stay, 3, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true })).ok, true);
  return stay;
}
function refundAfterTick(stay, amount, method = 'transfer') {
  const res = refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: amount }], method);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  // The refund is made on the last night, after the tick (the tick is stamped by SQLite's clock, today): the signed row attaches to the stay's month.
  db.prepare("UPDATE reservation_refunds SET refundDate = DATE((SELECT endDate FROM reservations WHERE id = ?), '-1 day') WHERE reservationId = ?").run(stay.id, stay.id);
}

test('e6 — 7,20 declared, then one night (3,60) refunded: the row still reads 7,20 declared, the 3,60 is its own negative row to declare', () => {
  const stay = declaredStay();
  refundAfterTick(stay, 3.6);
  const rows = rowsOf(stay);
  const main = rows.find((row) => !row.addedGuestsRow);
  const fall = rows.find((row) => row.addedGuestsRow);
  assert.equal(main.taxAmount, 7.2, 'what the commune was told');
  assert.equal(main.taxedPersonNights, 6);
  assert.ok(fall, 'the refunded part is a row of its own');
  assert.equal(fall.taxAmount, -3.6);
  assert.equal(fall.touristTaxDeclaredAt, null);
  assert.equal(r2(rows.reduce((sum, row) => sum + row.taxAmount, 0)), 3.6, 'the rows add up to the tax owed once the refund is counted');
  assert.deepEqual(dueOf(stay), [-3.6], 'the reminder counts the signed row');
});

test('e6 — ticking the signed row clears the reminder and keeps both rows', () => {
  const stay = declaredStay();
  refundAfterTick(stay, 3.6);
  assert.equal(atDay(stay, 40, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true, addedGuests: true })).ok, true);
  assert.deepEqual(dueOf(stay), []);
  const rows = rowsOf(stay);
  assert.equal(rows.find((row) => !row.addedGuestsRow).taxAmount, 7.2);
  assert.equal(rows.find((row) => row.addedGuestsRow).taxAmount, -3.6);
  assert.ok(rows.find((row) => row.addedGuestsRow).touristTaxDeclaredAt);
});

test('e6 — a refund made in the caisse interne reads the same (the commune counts every means)', () => {
  const stay = declaredStay();
  refundAfterTick(stay, 3.6, 'internal');
  const rows = rowsOf(stay);
  assert.equal(rows.find((row) => !row.addedGuestsRow).taxAmount, 7.2);
  assert.equal(rows.find((row) => row.addedGuestsRow).taxAmount, -3.6);
});

test('e6 — a refund made BEFORE the tick is part of what was declared: one row, nothing to add', () => {
  db.prepare('UPDATE properties SET touristTaxPerDayPerPerson = 1.2 WHERE id = ?').run(NO_ACOMPTE);
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  assert.equal(refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: 3.6 }]).statusCode, 201);
  assert.equal(atDay(stay, 3, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true })).ok, true);
  const rows = rowsOf(stay);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].taxAmount, 3.6);
});
