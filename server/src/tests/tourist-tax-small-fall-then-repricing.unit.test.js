// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 22 — the tax a paid solde held is only read while the fiche still holds it:
// once a fall was priced, a later save (a night added) never puts the old collected tax back.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('./moneyLedgerFixture');
const { db, fiche, put, pay, S } = money;

db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPercentage, touristTaxDepartmentPercentage,
    touristTaxPerDayPerPerson, depositEnabled, depositPercent, defaultCautionAmount, balanceDaysBefore, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit)
  VALUES (99, 'Small', 10, 'percentage_accommodation', 5, 10, 0, 0, 30, 0, 7, 6, 0, 'per_night')`).run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (99, 'Standard', 20)").run();
const tax = (id) => db.prepare('SELECT touristTaxTotal FROM reservations WHERE id=?').get(id).touristTaxTotal;
const plusNight = (stay) => money.inDays(Math.round((Date.parse(stay.body.endDate) - Date.parse(money.inDays(0))) / 86400000) + 1);

test('a party fall priced, then a night added: the old collected tax does not come back', async () => {
  const stay = fiche(99, 'direct', { adults: 2, children: 1 });
  pay(stay.id, S);
  assert.equal(tax(stay.id), 1.32);
  await put(stay, { adults: 1, children: 2 });
  assert.equal(tax(stay.id), 0.66);
  await put(stay, { endDate: plusNight(stay) });
  assert.equal(tax(stay.id), 0.99);
});

test('same after the trop-perçu was refunded', async () => {
  const stay = fiche(99, 'direct', { adults: 2, children: 1 });
  pay(stay.id, S);
  await put(stay, { adults: 1, children: 2 });
  money.giveAll(stay.id);
  await put(stay, { endDate: plusNight(stay) });
  assert.equal(tax(stay.id), 0.99);
});
