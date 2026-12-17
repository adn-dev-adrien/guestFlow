// specs/payments/deposit-blocks-the-dates.md rule 25 (amended 2026-12-17). A devis past its validity reads its solde on
// today, a date that moves daily: re-storing it wrote one history entry per expired devis at every boot. An expired
// devis is now compared on its amounts only; a non-expired one keeps the full comparison.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const propertiesModel = require('../domains/catalogue/models/propertiesModel');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { todayIso } = require('../shared/localDate');

const { db, inDays } = f;
f.seed();
db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPerDayPerPerson, depositEnabled,
    depositPercent, defaultCautionAmount, balanceDaysBefore)
  VALUES (3, 'Cabane', 8, 'per_day_per_person', 1.2, 0, 30, 0, 30)`).run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (3, 'Standard', 100)").run();

const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
const historyCount = (id) => db.prepare('SELECT COUNT(*) AS n FROM reservation_history WHERE reservationId = ?').get(id).n;
const create = (startIn, propertyId) => devisModel.create(f.stayBody({
  propertyId, platform: 'direct', startDate: inDays(startIn), endDate: inDays(startIn + 2),
})).data.id;
const atDay = (shift, fn) => {
  const realToday = todayIso();
  const frozen = new Date(`${addDaysToIsoDate(realToday, shift)}T12:00:00`).getTime();
  test.mock.timers.enable({ apis: ['Date'], now: frozen });
  try { return fn(); } finally { test.mock.timers.reset(); }
};

test.beforeEach(() => {
  db.prepare("DELETE FROM reservation_nights WHERE reservationId IN (SELECT id FROM reservations WHERE kind != 'devis')").run();
  db.prepare("DELETE FROM reservations WHERE kind != 'devis'").run();
  db.prepare("UPDATE reservations SET devisStatus = 'converted', convertedReservationId = -1 WHERE kind = 'devis'").run();
  propertiesModel.update(1, { balanceDaysBefore: 30 });
});

const setGeneralDeposit = (on) => db.prepare('UPDATE app_settings SET directDepositEnabled = ? WHERE id = 1').run(on ? 1 : 0);

test('an expired devis whose solde reads on today is never re-stored when only that moving date differs', () => {
  setGeneralDeposit(false);
  try {
    const id = create(100, 3);
    db.prepare('UPDATE reservations SET validUntil = ?, balanceDueDate = ? WHERE id = ?').run(inDays(-10), inDays(-10), id);
    // The first boot after the fix may align the row once; every later day, only the moving date differs.
    devisModel.restoreSinglePayments();
    const history = historyCount(id);
    const stored = rowOf(id).balanceDueDate;
    for (const shift of [1, 2, 3]) {
      atDay(shift, () => {
        assert.equal(devisModel.findById(id).balanceDueDate, todayIso(), 'the read moves with the day');
        assert.deepEqual(devisModel.restoreSinglePayments(), []);
      });
    }
    assert.equal(historyCount(id), history, 'no history row');
    assert.equal(rowOf(id).balanceDueDate, stored, 'stored date untouched');
  } finally {
    setGeneralDeposit(true);
  }
});

test('an expired devis keeping an acompte still follows a change of the solde delay (rule 25)', () => {
  setGeneralDeposit(true);
  const id = create(150, 1);
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(inDays(-5), id);
  devisModel.restoreSinglePayments();
  assert.ok(Number(rowOf(id).depositAmount) > 0, 'the devis holds an acompte');
  const before = rowOf(id).balanceDueDate;
  propertiesModel.update(1, { balanceDaysBefore: 40 });
  devisModel.restoreSinglePayments({ propertyId: 1 });
  assert.equal(rowOf(id).balanceDueDate, addDaysToIsoDate(before, -10));
  assert.equal(rowOf(id).balanceDueDate, devisModel.findById(id).balanceDueDate, 'columns agree with the read');
});

test('an expired devis holding an acompte the read drops is re-stored once, then left alone', () => {
  // Start in 20 days with a 30-day delay: the solde falls before the (expired) validity, so the read is ONE payment.
  const id = create(20, 1);
  const { depositAmount, balanceAmount } = rowOf(id);
  const total = depositAmount + balanceAmount;
  db.prepare('UPDATE reservations SET validUntil = ?, depositAmount = 30, depositDueDate = ?, balanceAmount = ?, balanceDueDate = ? WHERE id = ?')
    .run(inDays(-8), inDays(-8), total - 30, inDays(-5), id);
  const history = historyCount(id);
  assert.deepEqual(devisModel.restoreSinglePayments(), [id]);
  const row = rowOf(id);
  assert.equal(Number(row.depositAmount), 0);
  assert.equal(Number(row.balanceAmount), total);
  assert.equal(row.balanceDueDate, devisModel.findById(id).balanceDueDate, 'dates re-stored with the amounts');
  assert.notEqual(row.balanceDueDate, inDays(-5));
  assert.equal(historyCount(id), history + 1);
  atDay(1, () => assert.deepEqual(devisModel.restoreSinglePayments(), []));
  assert.equal(historyCount(id), history + 1);
});

test('a non-expired devis whose solde date differs from its read is still re-stored (rule 25)', () => {
  const id = create(100, 1);
  const stored = rowOf(id).balanceDueDate;
  db.prepare('UPDATE reservations SET balanceDueDate = ? WHERE id = ?').run(addDaysToIsoDate(stored, 5), id);
  assert.deepEqual(devisModel.restoreSinglePayments(), [id]);
  assert.equal(rowOf(id).balanceDueDate, stored);
});
