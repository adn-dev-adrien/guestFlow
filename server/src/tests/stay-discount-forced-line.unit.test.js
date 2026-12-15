// specs/devis/devis-discount-line.md rule 2 (amended: a line forced to the arrival complement is not in the base) — loop-dec finance-devis-1.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const J = optionalPlugin(() => require('../plugins/accounting-export/tests/journalFixture'));

const { NO_ACOMPTE, WITH_ACOMPTE, S, C, free, forced, fiche, pay, db, ficheView, net } = J;
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const START = addDaysToIsoDate(todayIso(), 200);
const END = addDaysToIsoDate(START, 2);
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const cents = (value) => Math.round(Number(value) * 100);

for (const [prop, label] of [[NO_ACOMPTE, 'without acompte'], [WITH_ACOMPTE, 'with acompte']]) {
  test(`rule 2 — ${label}: an amount discount near the base never over-asks; the forced line stays at its sold price in the complement`, { skip: skipWithout(['accounting-export']) }, () => {
    const stay = fiche(prop, 'direct', { customOptions: [free(400, 'Prestation'), forced(50, 'Forcée')], stayDiscountMode: 'amount', stayDiscountValue: 1000 });
    const row = rowOf(stay.id);
    assert.equal(cents(row.finalPrice), 50 * 100, 'base = lodging 600 + free 400 (the forced 50 is out): 1000 off leaves the forced line');
    const asked = cents(row.depositAmount) + cents(row.balanceAmount) + cents(row.complementAmount);
    assert.equal(asked, cents(row.finalPrice) + cents(row.touristTaxTotal), 'what is asked = finalPrice + tax');
    assert.equal(cents(row.complementAmount) >= 50 * 100, true);
  });

  test(`rule 2 — ${label}: 100 % takes the base, not the forced line; paying the schedule books the tax and leaves nothing to collect`, { skip: skipWithout(['accounting-export']) }, () => {
    const stay = fiche(prop, 'direct', { customOptions: [free(400, 'Prestation'), forced(50, 'Forcée')], stayDiscountMode: 'percent', stayDiscountValue: 100 });
    const row = rowOf(stay.id);
    assert.equal(cents(row.finalPrice), 5000);
    assert.equal(cents(row.depositAmount) + cents(row.balanceAmount) + cents(row.complementAmount), cents(row.finalPrice) + cents(row.touristTaxTotal));
    pay(stay.id, S, C);
    const view = ficheView(stay.id);
    assert.equal(Number(view.ledger.remaining), 0);
    assert.ok(net(stay.id)['46710000'] > 0, 'the tourist tax is booked');
  });
}

test('rule 2 — an amount over the base without the forced line is refused (the forced line is not discountable)', { skip: skipWithout(['accounting-export']) }, () => {
  const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
  const q = calculateReservationQuote({
    db, propertyId: NO_ACOMPTE, startDate: START, endDate: END, adults: 2,
    customOptions: [free(400, 'Prestation'), forced(50, 'Forcée')], stayDiscount: { mode: 'amount', value: 1040 },
  });
  assert.ok(q.stayDiscountError, 'refused: the base is 1000');
});
