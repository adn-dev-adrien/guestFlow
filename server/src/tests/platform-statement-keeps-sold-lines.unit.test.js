// specs/pricing/pricing-components.md rule 125 (loop r2 R2-7, owner 2026-11-28): a save of a stored stay ALWAYS keeps its sold lines at their sale price,
// even when the lodging stopped offering the article; only a NEW line of an article no longer offered stays refused (ARTICLE_NOT_OFFERED).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, createStay, rowOf, save } = require('./ledgerFixture');
const extraSale = require('../domains/reservations/utils/extraSale');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const coreServices = require('../plugins/sdk/coreServices');

function stayWithSoldLine() {
  const id = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  const optionId = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Ménage fin', 80, 'per_stay')").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(optionId);
  const sold = extraSale.sell(id, [{ articleRef: `option:${optionId}`, quantity: 1 }]);
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  db.prepare('DELETE FROM property_options WHERE propertyId = 1 AND optionId = ?').run(optionId);
  return { id, optionId };
}
const lines = (id) => db.prepare('SELECT optionId, quantity FROM reservation_options WHERE reservationId = ?').all(id);

const postedLine = (optionId) => ({ optionId, quantity: 1, inComplement: 1 });

test('a commission edit through the fiche keeps the sold line of an article the lodging no longer offers', async () => {
  const { id, optionId } = stayWithSoldLine();
  const before = rowOf(id);
  const res = await save(id, { customPrice: 300, options: [postedLine(optionId)], platformGrossAmount: before.finalPrice - 80, platformCommissionAmount: 20 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const after = rowOf(id);
  assert.deepEqual(lines(id).map((l) => l.optionId), [optionId]);
  assert.equal(after.finalPrice, before.finalPrice);
  assert.equal(after.complementAmount, before.complementAmount);
});

test('a real discount through the fiche keeps the sold line too', async () => {
  const { id, optionId } = stayWithSoldLine();
  const res = await save(id, { platform: 'direct', discountPercent: 10, options: [postedLine(optionId)] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(lines(id).map((l) => l.optionId), [optionId]);
});

test('a party change with a discount keeps the sold line too', async () => {
  const { id, optionId } = stayWithSoldLine();
  const res = await save(id, { adults: 3, discountPercent: 10, options: [postedLine(optionId)] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(lines(id).map((l) => l.optionId), [optionId]);
});

test('a date change keeps the sold line too', async () => {
  const { id, optionId } = stayWithSoldLine();
  const row = rowOf(id);
  const res = await save(id, { startDate: addDaysToIsoDate(row.startDate, 1), endDate: addDaysToIsoDate(row.endDate, 1), options: [postedLine(optionId)] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(lines(id).map((l) => l.optionId), [optionId]);
});

test('an intake replay through the core port (updateReservation) keeps the sold line', () => {
  const { id, optionId } = stayWithSoldLine();
  const out = coreServices.reservations.update(id, { adults: 3, children: 0, teens: 0, babies: 0, discountPercent: 10 }, { label: 'Mail test' });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual(lines(id).map((l) => l.optionId), [optionId]);
});

test('a NEW line of an article the lodging no longer offers is still refused', () => {
  const { id, optionId } = stayWithSoldLine();
  const out = extraSale.sell(id, [{ articleRef: `option:${optionId}`, quantity: 1 }]);
  assert.equal(out.status, 400);
});
