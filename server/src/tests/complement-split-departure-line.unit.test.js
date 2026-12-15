// specs/accounting/accounting-books-the-money-collected.md rule 16 and specs/payments/fiche-payment-coverage.md rule 15b (loop 2 round 3, reservations-calendar-sas-d1) —
// the frozen split of the arrival complement names only the lines the complement collects: a line moved or sold to the departure is the end-of-stay entry's,
// even though it is stored `inComplement = 1`, so no arrival money is filed on it and its coverage reads « none » until the end of stay is collected.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, fiche, mark, rowOf, ficheView, inDays, NO_ACOMPTE, C,
} = require('./moneyLedgerFixture');
const extraSale = require('../domains/reservations/utils/extraSale');

const linen = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Linge', 'per_stay', 100)").run().lastInsertRowid);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(NO_ACOMPTE, linen);

const stateOf = (id) => Object.fromEntries(ficheView(id).storedSummary.optionLines.filter((line) => line.coverage)
  .map((line) => [line.title, `${line.coverage.state} ${line.coverage.settledCents}/${line.coverage.totalCents}`]));
const splitLines = (id) => JSON.parse(rowOf(id).complementPaidSplit).lines.map((line) => [line.label, line.cents]);
const started = (id) => db.prepare('UPDATE reservations SET startDate = ?, endDate = ?, checkInDone = 1 WHERE id = ?').run(inDays(-1), inDays(1), id);
const now = () => ({ now: new Date(`${inDays(-1)}T18:00:00`) });

test('rule 16 — (a) a line forced to the arrival then moved to the departure: the complement names only the arrival line', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [
    { customKey: 'Bois', description: 'Bois', amount: 100, offered: false, inComplement: 1 },
    { customKey: 'Vin', description: 'Vin', amount: 40, offered: false, inComplement: 1 }] });
  started(id);
  const vin = db.prepare("SELECT lineId FROM reservation_custom_options WHERE reservationId = ? AND description = 'Vin'").get(id).lineId;
  assert.equal(extraSale.changeLine(id, `custom:${vin}`, { collectAt: 'departure' }, now()).status, 200);
  assert.equal(mark(id, C).statusCode, 200);
  assert.deepEqual(splitLines(id), [['Bois', 10000]], 'the split names the arrival line only');
  assert.deepEqual(stateOf(id), { Bois: 'paid 10000/10000', Vin: 'none 0/4000' });
  const filedOnVin = db.prepare("SELECT COALESCE(SUM(amountCents), 0) AS cents FROM payment_allocations WHERE documentRef = ? AND kind = 'payment' AND lineRef LIKE ?").get(`reservation:${id}`, `%${vin}`);
  assert.equal(filedOnVin.cents, 0, 'no arrival money filed on the departure line');
});

for (const platform of ['CanalRev', 'CanalPlat', 'CanalOwner']) {
  test(`rule 16 — (b) ${platform}: a sale during the stay is the end of stay's, the booked complement line is the arrival's`, () => {
    const { id } = fiche(NO_ACOMPTE, platform, { options: [{ optionId: linen, quantity: 1 }], selectedOptions: [{ optionId: linen, quantity: 1 }] });
    started(id);
    assert.equal(extraSale.sell(id, [{ articleRef: 'custom', label: 'Glace', amount: 25 }], now()).status, 200);
    assert.equal(mark(id, C).statusCode, 200);
    assert.deepEqual(splitLines(id), [['Linge', 10000]]);
    assert.deepEqual(stateOf(id), { Linge: 'paid 10000/10000', Glace: 'none 0/2500' });
  });
}

test('rule 16 — control: a direct sale during the stay was already right', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: [{ customKey: 'Bois', description: 'Bois', amount: 100, offered: false, inComplement: 1 }] });
  started(id);
  assert.equal(extraSale.sell(id, [{ articleRef: 'custom', label: 'Glace', amount: 25 }], now()).status, 200);
  assert.equal(mark(id, C).statusCode, 200);
  assert.deepEqual(stateOf(id), { Bois: 'paid 10000/10000', Glace: 'none 0/2500' });
});
