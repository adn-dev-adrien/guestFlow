// specs/pricing/pricing-components.md rule 129 (loop 2 finance-devis-b6) — with « Remise % » aimed at the extras or at everything, a line paid while
// the discount covered it keeps its share: re-saving the fiche untouched after the acompte / solde does not move the price.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const F = require('./moneyLedgerFixture');
const { db, controller, respond, ADMIN, NO_ACOMPTE, WITH_ACOMPTE, S, D, free, pay, fiche } = F;

const offeredLine = { customKey: 'Offerte', description: 'Offerte', amount: 50, offered: true, inComplement: 0 };
const priceOf = (id) => db.prepare('SELECT finalPrice, touristTaxTotal FROM reservations WHERE id = ?').get(id);
const sharesOf = (id) => db.prepare('SELECT description, stayDiscountShareCents FROM reservation_custom_options WHERE reservationId = ? ORDER BY id').all(id);
async function save(stay, over = {}) {
  stay.body = { ...stay.body, ...over };
  const res = respond();
  await controller.update({ params: { id: stay.id }, body: { ...stay.body, forceOverpayment: true }, user: ADMIN }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
}

const CASES = [];
for (const propertyId of [NO_ACOMPTE, WITH_ACOMPTE]) {
  for (const target of ['all', 'extras']) {
    for (const percent of [10, 33]) CASES.push({ propertyId, target, percent });
  }
}

for (const { propertyId, target, percent } of CASES) {
  test(`rule 129 — property ${propertyId}, « Remise ${percent} % » on ${target}, an offered line: the price survives paying then saving untouched`, async () => {
    const stay = fiche(propertyId, 'direct', { discountPercent: percent, discountTarget: target, customOptions: [free(100, 'Prestation'), offeredLine] });
    const created = priceOf(stay.id);
    assert.deepEqual(sharesOf(stay.id).map((row) => row.description), ['Prestation', 'Offerte']);
    assert.ok(sharesOf(stay.id)[0].stayDiscountShareCents > 0, 'the line carries its share');
    assert.equal(sharesOf(stay.id)[1].stayDiscountShareCents, 0, 'an offered line carries none');
    if (propertyId === WITH_ACOMPTE) pay(stay.id, D);
    pay(stay.id, S);
    await save(stay);
    assert.deepEqual(priceOf(stay.id), created);
    await save(stay);
    assert.deepEqual(priceOf(stay.id), created, 'a second save moves nothing either');
  });
}

test('rule 129 — a Remise % raised after the payment: the paid line keeps its share, the rest takes the difference', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { discountPercent: 10, discountTarget: 'all', customOptions: [free(100, 'Prestation')] });
  const before = priceOf(stay.id).finalPrice;
  pay(stay.id, S);
  const share = sharesOf(stay.id)[0].stayDiscountShareCents;
  await save(stay, { discountPercent: 20 });
  // 600 nights + 100 line: 20 % = 140, of which the paid line keeps 10 and the nights take 130.
  assert.equal(sharesOf(stay.id)[0].stayDiscountShareCents, share);
  assert.equal(priceOf(stay.id).finalPrice, before - 70);
});

test('rule 129 — a line paid BEFORE the discount was typed stays at its full price', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(100, 'Prestation')] });
  pay(stay.id, S);
  await save(stay, { discountPercent: 10, discountTarget: 'extras' });
  assert.equal(sharesOf(stay.id)[0].stayDiscountShareCents, 0);
  assert.equal(priceOf(stay.id).finalPrice, 700);
});
