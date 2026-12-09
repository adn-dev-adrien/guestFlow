// specs/devis/devis-discount-line.md rule 2 + specs/pricing/pricing-components.md rule 30 (loop Dec r2 finance-devis-11) — a line gesture on a stay with an AMOUNT discount and a
// PERCENTAGE tourist tax moves the tax by the same delta as the money it moves: the stored `touristTaxTotal` follows the solde, nothing is declared that was not collected.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const J = optionalPlugin(() => require('../plugins/accounting-export/tests/journalFixture'));
const extraSale = require('../utils/extraSale');
const { pinSaleDelta } = require('../utils/storedReservationQuote');

const {
  S, free, fiche, pay, db, ficheView, unclaimed,
} = J;
const PCT = 9;
db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPercentage, touristTaxFixedAmount, depositEnabled, depositPercent, defaultCautionAmount, balanceDaysBefore, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit)
  VALUES (?, 'Pct', 8, 'percentage_accommodation', 5, 0, 0, 30, 0, 7, 2, 20, 'per_night')`).run(PCT);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 300)").run(PCT);
const row = (id) => db.prepare('SELECT finalPrice, touristTaxTotal, balanceAmount FROM reservations WHERE id = ?').get(id);
const cents = (euros) => Math.round(Number(euros) * 100);

for (const gesture of ['offer', 'remove']) {
  {
    test(`rule 30 — ${gesture} on Prestation of a 300 € off percentage-tax stay: the stored tax follows the solde, paid after the gesture`, { skip: skipWithout(['accounting-export']) }, () => {
      const stay = fiche(PCT, 'direct', { customOptions: [free(400, 'Prestation')], stayDiscountMode: 'amount', stayDiscountValue: 300 });
      assert.equal(Number(row(stay.id).touristTaxTotal), 19.08);
      const ref = extraSale.saleDetailOf(stay.id).lines.find((line) => line.label === 'Prestation').ref;
      const result = gesture === 'offer' ? extraSale.changeLine(stay.id, ref, { offered: true }, {}) : extraSale.removeLine(stay.id, ref);
      assert.equal(result.status, 200, JSON.stringify(result));
      const after = row(stay.id);
      assert.equal(Number(after.touristTaxTotal), 13.64, 'the tax is the one the lowered accommodation owes');
      assert.equal(cents(after.balanceAmount), cents(Number(after.finalPrice) + Number(after.touristTaxTotal)), 'the solde = the price + the tax');
      pay(stay.id, S);
      assert.equal(ficheView(stay.id).ledger.remaining, 0);
      assert.equal(unclaimed(stay.id), 0);
      assert.equal(extraSale.saleDetailOf(stay.id).lines.reduce((sum, line) => sum + line.totalCents, 0), cents(after.finalPrice) + cents(after.touristTaxTotal), 'the sale detail adds up');
    });
  }
}

test('rule 30 — a line sold by the SAS / shop pipeline is collected at arrival, outside the discount base: the tax and the solde stay as they were', { skip: skipWithout(['accounting-export']) }, () => {
  const stay = fiche(PCT, 'direct', { customOptions: [free(400, 'Prestation')], stayDiscountMode: 'amount', stayDiscountValue: 300 });
  const before = row(stay.id);
  const sold = extraSale.sell(stay.id, [{ articleRef: 'custom', label: 'Panier', amount: 100 }], { source: 'sas' });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  const after = row(stay.id);
  assert.equal(Number(after.touristTaxTotal), Number(before.touristTaxTotal));
  assert.equal(cents(after.balanceAmount), cents(before.balanceAmount));
});

test('rule 30 — pinSaleDelta moves the tax by the delta of the quote, and never when the engine holds it still (frozen)', () => {
  const stored = { totalPrice: 500, finalPrice: 500, depositAmount: 0, balanceAmount: 519.08, complementAmount: 0, touristTaxTotal: 19.08, touristTaxRate: 5 };
  const base = { ...stored, touristTaxTotal: 19.08, balanceAmount: 519.08 };
  const quote = { ...stored, finalPrice: 100, totalPrice: 100, balanceAmount: 113.64, touristTaxTotal: 13.64 };
  assert.equal(pinSaleDelta(quote, stored, base).touristTaxTotal, 13.64);
  assert.equal(pinSaleDelta({ ...quote, touristTaxTotal: 19.08 }, stored, base).touristTaxTotal, 19.08, 'a tax the engine holds (frozen) never moves');
  assert.equal(pinSaleDelta(quote, { ...stored, touristTaxTotal: 20 }, base).touristTaxTotal, 14.56, 'a stored figure the engine no longer reproduces keeps its own offset');
  assert.equal(pinSaleDelta(quote, stored, base).touristTaxRate, 5, 'the rate stays the stored one');
});
