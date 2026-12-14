// specs/payments/direct-installments.md rules 53, 58, 63, 65 (loop r1 C14, second pass) — a plan is « closed » when none of its installments
// adjusts, and it stays closed once every installment is paid (its last one pinned): its rest keeps the name « Reste de l'échéancier »
// at the moment the arrival complement asks it. A plan that never closed (the last installment unpinned) is open: a rise on it is the plain
// complement. The engine, the stored reader (fiche, SAS, J-2 mail) and the split agree.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const fs = require('node:fs');
const path = require('node:path');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { engineDb, STAY } = require('./directInstallmentsEngineFixtures');
const { localIsoDate } = require('../shared/localDate');
const { recordInstallmentPayment } = require('../domains/payments/utils/installmentPayment');
const { readInstallmentSummary } = require('../domains/payments/utils/installmentSummary');
const { isClosed } = require('../domains/payments/utils/installmentPlan');

const TODAY = localIsoDate(new Date());
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localIsoDate(d); };

test('rule 65 — engine: a closed plan fully paid, its rest asked at arrival, keeps the name', () => {
  const closedPaid = engineDb([[8000, true, true], [8000, true, true], [8000, true, true]]);
  assert.deepEqual(calculateReservationQuote({ ...STAY, db: closedPaid }).complementDetailLines.map((l) => [l.kind, l.amount]), [['installmentRest', 60]]);
  const twoOfThree = engineDb([[8000, true, true], [8000, true, true], [8000, false, true]]);
  assert.deepEqual(calculateReservationQuote({ ...STAY, db: twoOfThree }).complementDetailLines.map((l) => l.kind), ['installmentRest']);
  const open = engineDb([[10000, true, false], [10000, true, false], [10000, true, false]]);
  assert.deepEqual(calculateReservationQuote({ ...STAY, db: open, endDate: '2027-07-14' }).complementDetailLines.map((l) => l.kind), ['remainder']); // date-literal-ok: engine input
});

test('rule 53 — closed = no floating installment, and the last one pinned once all are paid', () => {
  const row = (number, paid, pinned) => ({ number, paid: paid ? 1 : 0, amountEdited: pinned ? 1 : 0 });
  assert.equal(isClosed([row(1, true, false), row(2, true, true)]), true);
  assert.equal(isClosed([row(1, true, true), row(2, true, false)]), false);
  assert.equal(isClosed([row(1, true, false), row(2, false, true)]), true);
  assert.equal(isClosed([row(1, false, true), row(2, false, false)]), false);
  assert.equal(isClosed([]), false);
  assert.equal(readInstallmentSummary(engineDb([[8000, true, true], [8000, true, true]]), 42).closed, true);
});

function storedStay({ pinLast }) {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  require('../domains/pricing/models/pricingLinesMigration').runPricingLinesMigration(db);
  require('../migrations/installmentsMigration').migrateInstallmentsSchema(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'G')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'A', 'B')").run();
  db.prepare("INSERT INTO options (id, title, price, priceType) VALUES (1, 'Dîner', 200, 'fixed')").run();
  db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, finalPrice, totalPrice, touristTaxTotal)
    VALUES (10, 'reservation', 1, 1, ?, ?, 'direct', 1200, 1200, 0)`).run(inDays(30), inDays(37));
  const model = require('../domains/payments/models/installmentsModel').buildModel(db);
  const plan = model.replacePlan(10, [1, 2].map((n) => ({ number: n, dueDate: inDays(n), amountCents: 60000 })), 120000);
  if (pinLast) plan.forEach((p) => model.updateRow(p.id, { amountEdited: 1 }));
  for (const installment of plan) recordInstallmentPayment({ db }, { installmentId: installment.id, paidDate: TODAY, method: 'transfer' });
  return { db, model };
}

test('rules 58, 63 — the stored reader (fiche, SAS, J-2 mail) agrees with the engine: a rise on an open fully-paid plan is the plain complement', () => {
  const { db } = storedStay({ pinLast: false });
  db.prepare('UPDATE reservations SET finalPrice = 1400, totalPrice = 1400, installmentsTarget = 1400, complementAmount = 200 WHERE id = 10').run();
  const detail = require('../domains/reservations/models/reservationsModel').create(db).buildArrivalComplementDetail(10).detail;
  assert.deepEqual(detail.map((l) => [l.kind, l.amount]), [['remainder', 200]]);
});

test('rules 58, 63 — the stored reader names the rest of a closed plan, fully paid or not', () => {
  const { db } = storedStay({ pinLast: true });
  assert.equal(db.prepare('SELECT installmentsClosed AS c FROM reservations WHERE id = 10').get().c, 1, 'the closed flag survives full payment');
  db.prepare('UPDATE reservations SET finalPrice = 1400, totalPrice = 1400, installmentsTarget = 1400, complementAmount = 200 WHERE id = 10').run();
  const detail = require('../domains/reservations/models/reservationsModel').create(db).buildArrivalComplementDetail(10).detail;
  assert.deepEqual(detail.map((l) => [l.kind, l.amount]), [['installmentRest', 200]]);
});

test('rule 53 — the migration backfills the closed flag of the plans already stored', () => {
  const { db } = storedStay({ pinLast: true });
  db.prepare('UPDATE reservations SET installmentsClosed = 0 WHERE id = 10').run();
  db.exec('ALTER TABLE reservations DROP COLUMN installmentsClosed');
  require('../migrations/installmentsMigration').migrateInstallmentsSchema(db);
  assert.equal(db.prepare('SELECT installmentsClosed AS c FROM reservations WHERE id = 10').get().c, 1);
});
