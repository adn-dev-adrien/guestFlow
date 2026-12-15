// specs/options/option-day-evening-prices.md rule 10 bis — a list of options shown before the slot is chosen carries the lowest of an option's four prices flagged
// `fromPrice` (« dès »); once a moment is named, the table is the exact price of that band and period. Never a figure the guest will not pay.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const sales = require('../domains/payments/models/standaloneSalesModel');
const standaloneSale = require('../domains/payments/utils/standaloneSale');
const suggested = require('../domains/emails/utils/suggestedArticles');
const { createAddOnPricing } = require('../domains/payments/utils/addOnPricing');

sales.setExternalRate('catering', 10);
const GRID = { weekDay: 22, weekEvening: 30, weekendDay: 26, weekendEvening: 34 };
const momentId = Number(db.prepare(
  "INSERT INTO options (title, price, priceType, sellableExternally, vatClass, momentPricing, momentPrices) VALUES ('Plateau du soir', 22, 'per_stay', 1, 'catering', 1, ?)",
).run(JSON.stringify(GRID)).lastInsertRowid);
const plainId = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Tisane', 5, 'per_stay', 1, 'catering')").run().lastInsertRowid);
const engine = { quote: (request) => standaloneSale.quote(request) };
const pricing = createAddOnPricing({ engine });
const propertyId = Number(db.prepare("INSERT INTO properties (name) VALUES ('Granja')").run().lastInsertRowid);

test('rule 10 bis — before a slot, a moment-priced add-on lists the lowest price per quantity with fromPrice; a plain one is untouched', () => {
  const moment = pricing.addOn(`option:${momentId}`, 2);
  assert.equal(moment.fromPrice, true);
  assert.deepEqual(moment.prices, [{ qty: 1, cents: 2200 }, { qty: 2, cents: 4400 }]);
  const plain = pricing.addOn(`option:${plainId}`, 2);
  assert.equal(plain.fromPrice, undefined);
  assert.deepEqual(plain.prices, [{ qty: 1, cents: 500 }, { qty: 2, cents: 1000 }]);
});

test('rule 10 bis — once the moment is named, the table is that cell\'s exact price and carries no « dès »', () => {
  const cases = [[{ band: 'day', period: 'week' }, 2200], [{ band: 'evening', period: 'week' }, 3000], [{ band: 'day', period: 'weekend' }, 2600], [{ band: 'evening', period: 'weekend' }, 3400]];
  for (const [moment, cents] of cases) {
    const table = pricing.addOn(`option:${momentId}`, 1, { moment });
    assert.equal(table.fromPrice, undefined);
    assert.equal(table.prices[0].cents, cents, `${moment.band} ${moment.period}`);
  }
  const listed = pricing.priced([{ articleRef: `option:${momentId}`, label: 'Plateau', maxQty: 1 }], { moment: { band: 'evening', period: 'weekend' } });
  assert.deepEqual([listed[0].prices[0].cents, listed[0].fromPrice], [3400, undefined]);
});

test('rule 10 bis — the lowest of the four is the one shown, whichever cell holds it', () => {
  db.prepare('UPDATE options SET momentPrices = ? WHERE id = ?').run(JSON.stringify({ ...GRID, weekendEvening: 9 }), momentId);
  assert.equal(pricing.addOn(`option:${momentId}`, 1).prices[0].cents, 900);
});

test('rule 10 bis — the suggested list (site, « Mon bain », guest-app shop) flags a moment-priced option `fromPrice` at its lowest price', () => {
  db.prepare('UPDATE options SET momentPrices = ? WHERE id = ?').run(JSON.stringify(GRID), momentId);
  suggested.save('property', propertyId, [`option:${momentId}`, `option:${plainId}`]);
  const list = suggested.resolve({ context: { kind: 'property', id: propertyId }, customerContext: 'external' });
  const byRef = Object.fromEntries(list.map((entry) => [entry.articleRef, entry]));
  assert.deepEqual([byRef[`option:${momentId}`].unitCents, byRef[`option:${momentId}`].fromPrice], [2200, true]);
  assert.deepEqual([byRef[`option:${plainId}`].unitCents, byRef[`option:${plainId}`].fromPrice], [500, undefined]);
});
