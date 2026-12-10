// specs/payments/reservation-refunds.md rule 56 and specs/accounting/accounting-books-the-money-collected.md rule 27 (round 4 third pass of loop 2, owner decision D-L2-13,
// 2026-12-10: accounting-export-e4) — a « Taxe de séjour » refund that frees no whole night: the cents already taken back (a settled fall) never retain a night, and the
// part of a refund that frees no whole night is a reduction of revenue (a dated zero-money entry), never pro rata of nights, so that Σ 46710000 equals the declaration.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, S, fiche, put, pay, entriesOf, db, register, refund, cancel,
} = require('./journalFixture');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const falls = (id) => db.prepare('SELECT amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? ORDER BY id').all(id).map((r) => r.amountCents);
const giveBack = (id, amount, method = 'transfer') => {
  const line = register(id).refundableLines.find((l) => /axe/i.test(l.label));
  assert.equal(refund(id, [{ key: line.key, amountTtc: amount }], method).statusCode, 201);
};
const balanced = (id) => entriesOf(id).every((e) => e.balanced);

test('e4 — per person, 2 adults × 2 nights (4,80), 1,20 refunded (one adult, one night): declared 4,80, the 4671 account holds 4,80, the 1,20 is a reduction of revenue', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  giveBack(stay.id, 1.2);
  assert.equal(reportOf(stay.id).us, 4.8);
  assert.equal(taxBooked(stay.id), 4.8);
  assert.deepEqual(falls(stay.id), [-120], 'one mirror entry: credit 46710000, debit the revenue');
  assert.ok(balanced(stay.id));
  const mirror = entriesOf(stay.id).find((e) => e.kind === 'taxFall');
  assert.ok(mirror.lines.some((l) => String(l.compte).startsWith('706') && Number(l.debit) > 0), 'the revenue is reduced');
});

test('e4 — a second 1,20 completes the night: it is freed, declared 2,40, the first mirror is undone, Σ 4671 = 2,40', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  giveBack(stay.id, 1.2);
  giveBack(stay.id, 1.2);
  assert.equal(reportOf(stay.id).us, 2.4);
  assert.equal(taxBooked(stay.id), 2.4);
  assert.equal(falls(stay.id).reduce((s, c) => s + c, 0), 0);
  assert.ok(balanced(stay.id));
});

test('e4 — a re-save and a re-read of the stay change nothing (idempotent)', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  giveBack(stay.id, 1.2);
  await put(stay, { notes: 'again' });
  assert.deepEqual(falls(stay.id), [-120]);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
});

test('e4 — a refund in the caisse interne that frees no night touches no book: declared 4,80, 4671 4,80, nothing written', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  giveBack(stay.id, 1.2, 'internal');
  assert.equal(reportOf(stay.id).us, 4.8);
  assert.equal(taxBooked(stay.id), 4.8);
  assert.deepEqual(falls(stay.id), []);
});

for (const [amount, declared] of [[15, 15], [15.06, 15]]) {
  test(`e4 — percentage, 3 → 2 adults after the solde (0,06 fall settled), ${amount} refunded: the cents already taken back retain no night, declared ${declared}, 4671 ${declared}`, async () => {
    const stay = fiche(PCT, 'direct', { adults: 3 });
    pay(stay.id, S);
    await put(stay, { adults: 2 });
    assert.deepEqual(falls(stay.id), [6]);
    giveBack(stay.id, amount);
    assert.equal(reportOf(stay.id).us, declared);
    assert.equal(taxBooked(stay.id), declared);
    assert.ok(balanced(stay.id));
  });
}

test('e4 — the whole tax line refunded after a 0,06 fall: every night freed, declared 0, 4671 0', async () => {
  const stay = fiche(PCT, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  giveBack(stay.id, 30);
  assert.equal(Math.abs(reportOf(stay.id).us), 0);
  assert.equal(Math.abs(taxBooked(stay.id)), 0);
});

test('e4 — D-L2-12 unchanged: a trop-perçu of 2,40 refunded after a 3 → 2 adults fall absorbs it, no night freed', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  giveBack(stay.id, 2.4);
  assert.equal(reportOf(stay.id).us, 4.8);
  assert.equal(taxBooked(stay.id), 4.8);
});

test('e4 — the stay cancelled after a sub-night refund: the revenue reduction is undone, the avoirs of the cancellation reverse the sale once', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  giveBack(stay.id, 1.2);
  assert.deepEqual(falls(stay.id), [-120]);
  await cancel(stay.id);
  assert.equal(falls(stay.id).reduce((sum, cents) => sum + cents, 0), 0);
});
