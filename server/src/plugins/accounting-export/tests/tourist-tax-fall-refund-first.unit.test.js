// specs/accounting/accounting-books-the-money-collected.md rule 19 (round 3 loop 2, pass 2, 2026-12-10: tourist-tax-d1) — a tax fall that was already given back
// by a refund line « Taxe de séjour » is not booked a second time by the next entry: the refund debited the tax account on its own.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, S, C, fiche, put, pay, rowOf, entriesOf, register, refund, forced,
} = require('./journalFixture');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));

test('refund first, then complement — direct per person, 3 → 2 adults, trop-perçu 2,40 refunded, a forced line, complement paid: Σ 46710000 = 4,80', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 4.8);
  const line = register(stay.id).refundableLines.find((l) => /axe/i.test(l.label));
  assert.equal(refund(stay.id, [{ key: line.key, amountTtc: 2.4 }]).statusCode, 201);
  await put(stay, { customOptions: [forced(50)] });
  assert.ok(rowOf(stay.id).complementAmount > 0);
  pay(stay.id, C);
  assert.equal(rowOf(stay.id).touristTaxTotal, 4.8);
  assert.equal(taxBooked(stay.id), 4.8, 'the refund gave the 2,40 back: the complement does not book it again');
});
