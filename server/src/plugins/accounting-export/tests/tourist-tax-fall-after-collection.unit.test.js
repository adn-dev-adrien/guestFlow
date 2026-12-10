// specs/accounting/accounting-books-the-money-collected.md rule 19 (round 3 loop 2, 2026-12-10: tourist-tax-d1) and
// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 17 and 21 — a tax collected that FALLS on a later save (a party corrected after
// payment) while the same save adds money due is netted INSIDE the stay: no trop-perçu, no dialog. The signed delta is booked on the stay's NEXT
// entry (the arrival complement, else the end-of-stay one) so that Σ 46710000 of the stay always equals the tax the report declares. The entries
// already booked (the solde, a collected complement) are never rewritten.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, S, C, fiche, put, pay, rowOf, entriesOf, entry, storedEndOfStayPaid, cancel, giveAll, net,
} = require('./journalFixture');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const balanced = (id) => entriesOf(id).every((e) => e.balanced);

test('d1 — direct percentage, solde 630 paid, a child added: 30,00 booked at the solde, the complement takes the fall, Σ = 20,04', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2 });
  pay(stay.id, S);
  const solde = entry(stay.id, 'balance');
  await put(stay, { children: 1 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 20.04);
  assert.equal(rowOf(stay.id).complementAmount, 30.04);
  pay(stay.id, C);
  assert.deepEqual(entry(stay.id, 'balance'), solde, 'the solde entry is not rewritten');
  assert.equal(entry(stay.id, 'complement')[TAX], -9.96, 'the complement books the fall');
  assert.equal(taxBooked(stay.id), 20.04);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(balanced(stay.id));
});

test('d1 — direct per person, 3 adults paid → 2 adults + 2 children: 7,20 → 4,80', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2, children: 2 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 4.8);
  assert.equal(rowOf(stay.id).complementAmount, 37.6);
  pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 4.8);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(balanced(stay.id));
});

test('d1 — owner-mode platform, complement 32,52 collected, a child added: the end-of-stay entry books the fall, 32,52 → 21,64', async () => {
  const stay = fiche(PCT, PLATFORM.owner, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S, C);
  const complement = entry(stay.id, 'complement');
  await put(stay, { children: 1 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 21.64);
  assert.equal(rowOf(stay.id).endOfStayComplementAmount, 29.12);
  storedEndOfStayPaid(stay.id);
  assert.deepEqual(entry(stay.id, 'complement'), complement, 'the collected complement keeps its entry');
  assert.equal(taxBooked(stay.id), 21.64);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(balanced(stay.id));
});

test('d1 — direct percentage with the tax forced to the complement: 30 → 20,04', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2, touristTaxInComplement: true });
  pay(stay.id, S, C);
  assert.equal(taxBooked(stay.id), 30);
  await put(stay, { children: 1 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 20.04);
  storedEndOfStayPaid(stay.id);
  assert.equal(taxBooked(stay.id), 20.04);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(balanced(stay.id));
});

test('d1 — reversing platform with the withheld box typed (32,52), a child added after the payout: 34,16 → 22,76', async () => {
  const stay = fiche(PCT, PLATFORM.reversed, { adults: 2, platformGrossAmount: 650, platformTouristTaxAmount: 32.52 });
  pay(stay.id, S);
  assert.equal(taxBooked(stay.id), 34.16);
  const solde = entry(stay.id, 'balance');
  await put(stay, { children: 1 });
  assert.equal(rowOf(stay.id).balanceAmount, 682.52);
  assert.equal(rowOf(stay.id).touristTaxTotal, 22.76);
  if (Number(rowOf(stay.id).complementAmount) > 0) pay(stay.id, C);
  assert.deepEqual(entry(stay.id, 'balance'), solde);
  assert.equal(taxBooked(stay.id), 22.76);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.ok(balanced(stay.id));
});

test('d1 — a stay whose fall was netted, then cancelled and everything given back: every account of the stay is back at 0', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2 });
  pay(stay.id, S);
  await put(stay, { children: 1 });
  pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 20.04);
  await cancel(stay.id);
  giveAll(stay.id);
  assert.deepEqual(net(stay.id), {});
});
