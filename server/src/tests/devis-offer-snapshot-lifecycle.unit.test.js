// specs/payments/quote-full-or-installments.md rule 16 — the printed offer is recorded when the devis is SENT (never rewritten by a PDF download, which only guarantees a first one),
// and a plan converted after its printed Acompte date keeps its amounts but takes dates drawn again from the conversion day.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');
const { confirmDevisPayment } = require('../domains/devis/utils/devisPaymentConfirmation');
const { datesAtConversion } = require('../domains/pricing/utils/quoteInstallmentOffer');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { daysBetween } = require('../domains/pricing/utils/paymentSchedule');
const { todayIso } = require('../shared/localDate');

const { db, inDays } = f;
f.seed();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

let week = 0;
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
const snapshotOf = (id) => JSON.parse(rowOf(id).quoteOfferSnapshot);
function openDevis() {
  week += 1;
  const created = devisModel.create(f.stayBody({ startDate: inDays(150 + 7 * week), endDate: inDays(153 + 7 * week) }));
  assert.ok(created.data, JSON.stringify(created));
  return created.data.id;
}
const noDeps = { emit: () => {}, notifyOperator: null, sendConfirmation: null };

test('rule 16 — a PDF download records a first snapshot only; it never rewrites the one the guest holds', () => {
  const id = openDevis();
  assert.equal(rowOf(id).quoteOfferSnapshot, null);
  assert.ok(devisModel.ensureOfferSnapshot(id), 'first download records');
  const first = rowOf(id).quoteOfferSnapshot;
  db.prepare("UPDATE reservations SET quoteOfferSnapshot = ? WHERE id = ?").run(JSON.stringify({ ...JSON.parse(first), printedAt: '2020-01-01T00:00:00.000Z' }), id);
  assert.equal(devisModel.ensureOfferSnapshot(id), null);
  assert.equal(snapshotOf(id).printedAt, '2020-01-01T00:00:00.000Z', 'kept');
});

test('rule 16 — marking the devis sent records the offer as it stands', () => {
  const id = openDevis();
  devisModel.ensureOfferSnapshot(id);
  db.prepare("UPDATE reservations SET quoteOfferSnapshot = ? WHERE id = ?").run(JSON.stringify({ ...snapshotOf(id), printedAt: '2020-01-01T00:00:00.000Z' }), id);
  assert.ok(devisModel.updateStatus(id, 'sent').ok);
  assert.notEqual(snapshotOf(id).printedAt, '2020-01-01T00:00:00.000Z');
});

test('rule 16 — a stale printed Acompte date: amounts kept, dates drawn again from the conversion day', () => {
  const id = openDevis();
  const snapshot = devisModel.recordOfferSnapshot(id);
  const stale = { ...snapshot, installments: snapshot.installments.map((i, k) => ({ ...i, dueDate: addDaysToIsoDate(todayIso(), -20 + k * 5) })) };
  db.prepare('UPDATE reservations SET quoteOfferSnapshot = ? WHERE id = ?').run(JSON.stringify(stale), id);
  const done = confirmDevisPayment(db, { devisId: id, amountCents: Math.round(snapshot.installments[0].amount * 100), source: 'transfer' }, noDeps);
  assert.equal(done.ok, true, JSON.stringify(done));
  const plan = installmentsModel.listFor(done.reservationId);
  const span = daysBetween(todayIso(), rowOf(id).startDate);
  assert.deepEqual(plan.map((p) => p.dueDate), [0, Math.round(span / 3), Math.round((2 * span) / 3)].map((n) => addDaysToIsoDate(todayIso(), n)));
  assert.deepEqual(plan.map((p) => p.amountCents), snapshot.installments.map((i) => Math.round(i.amount * 100)));
  assert.ok(plan.every((p) => p.dueDate >= todayIso()), 'none born overdue');
});

test('rule 16 — a printed plan still in the future keeps its dates', () => {
  assert.deepEqual(datesAtConversion({ printedDates: ['2026-12-20', '2027-01-10', '2027-02-01'], startDate: '2027-03-01', today: '2026-12-13' }), ['2026-12-20', '2027-01-10', '2027-02-01']); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.deepEqual(datesAtConversion({ printedDates: ['2026-12-13', '2027-01-10', '2027-02-01'], startDate: '2027-03-01', today: '2026-12-13' }), ['2026-12-13', '2027-01-10', '2027-02-01']); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.deepEqual(datesAtConversion({ printedDates: ['2026-12-01', '2027-01-01', '2027-02-01'], startDate: '2027-03-14', today: '2026-12-13' }), ['2026-12-13', '2027-01-12', '2027-02-12']); // date-literal-ok: pure date arithmetic, nothing compares with today
});
