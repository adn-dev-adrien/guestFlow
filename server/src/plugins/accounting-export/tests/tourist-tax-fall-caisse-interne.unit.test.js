// specs/accounting/accounting-books-the-money-collected.md rule 23 (loop 2 round 4, 2026-12-10: tourist-tax-e3, regression of rule 19, d1) — of the tax a paid solde
// captured, the BOOKS hold only the share of it that reached them: none when the solde was paid in the caisse interne, the book share of its tenders on a split
// payment. A fall (netted in the complement, or settled by a zero-money entry) is booked pro rata of that share, and the tax account of the stay never goes
// negative: Σ 46710000 = the tax declared × the share. Idempotent at every boot (`syncAll`), nothing booked twice.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, C, TODAY, fiche, put, pay, rowOf, entriesOf, db,
} = require('./journalFixture');
const { buildModel } = require('../../../domains/payments/models/paymentSettlementsModel');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const balanced = (id) => entriesOf(id).every((e) => e.balanced);
const falls = (id) => db.prepare('SELECT amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? ORDER BY id').all(id).map((r) => r.amountCents);

// The solde paid with tenders: `cashCents` of it in the caisse interne, the rest by card.
function paySolde(stayId, cashCents = null) {
  const due = Math.round(Number(rowOf(stayId).balanceAmount) * 100);
  const tenders = cashCents == null || cashCents >= due
    ? [{ method: 'cash', amountCents: due, internal: true }]
    : [{ method: 'cash', amountCents: cashCents, internal: true }, { method: 'card', amountCents: due - cashCents }];
  pay(stayId, { balancePaid: true, balancePaidDate: TODAY, expectedAmountCents: due, tenders });
  return due;
}

test('e3 — solde wholly in the caisse interne, 3 → 2 adults + 2 children, complement 37,60 by card: the books never held that tax, Σ 46710000 stays 0', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  paySolde(stay.id);
  assert.equal(rowOf(stay.id).balancePaidCash, 1);
  assert.equal(taxBooked(stay.id), 0);
  await put(stay, { adults: 2, children: 2 });
  assert.equal(rowOf(stay.id).complementAmount, 37.6);
  pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 0, 'no tax debited for tax the books never held');
  assert.ok(taxBooked(stay.id) >= 0);
  assert.ok(balanced(stay.id));
});

test('e3 — percentage 2a → 2a+1c, solde in the caisse interne: Σ 46710000 stays 0 (was -9,96)', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2 });
  paySolde(stay.id);
  await put(stay, { children: 1 });
  if (Number(rowOf(stay.id).complementAmount) > 0) pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 0);
  assert.ok(balanced(stay.id));
});

test('e3 — solde in the caisse interne, then a fall with no complement: no zero-money entry (nothing on the books to settle)', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  paySolde(stay.id);
  await put(stay, { adults: 2 });
  assert.deepEqual(falls(stay.id), []);
  assert.equal(taxBooked(stay.id), 0);
});

for (const [label, cashCents] of [['300 € in the caisse', 30000], ['600 € in the caisse', 60000]]) {
  test(`e3 — solde split (${label}), 3 → 2 adults: the fall is booked pro rata of the book share, Σ 46710000 = 4,80 × share`, async () => {
    const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
    const due = paySolde(stay.id, cashCents);
    const share = (due - cashCents) / due;
    assert.equal(taxBooked(stay.id), r2(7.2 * share), 'the solde entry books the share of the tax');
    await put(stay, { adults: 2 });
    assert.equal(rowOf(stay.id).complementAmount, 0);
    assert.ok(Math.abs(taxBooked(stay.id) - r2(4.8 * share)) <= 0.011, `${taxBooked(stay.id)} vs ${r2(4.8 * share)}`);
    assert.ok(taxBooked(stay.id) >= 0);
    assert.ok(balanced(stay.id));
  });
}

test('e3 — percentage split solde, fall netted in the complement collected by card: the complement books the fall × the book share', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2 });
  const due = paySolde(stay.id, 30000);
  const share = (due - 30000) / due;
  await put(stay, { children: 1 });
  pay(stay.id, C);
  assert.ok(Math.abs(taxBooked(stay.id) - r2(20.04 * share)) <= 0.011, `${taxBooked(stay.id)} vs ${r2(20.04 * share)}`);
  assert.ok(balanced(stay.id));
});

test('e3 — reversing platform with a brut, split solde, 3 → 2 adults: the same pro rata', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.ownReversed, { adults: 3, platformGrossAmount: 650 });
  const due = paySolde(stay.id, 30000);
  const share = (due - 30000) / due;
  await put(stay, { adults: 2 });
  assert.ok(taxBooked(stay.id) >= 0);
  assert.ok(Math.abs(taxBooked(stay.id) - r2(4.8 * share)) <= 0.011, `${taxBooked(stay.id)} vs ${r2(4.8 * share)}`);
});

test('e3 — every boot re-runs the sync of split-payment stays: idempotent, nothing doubled', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  paySolde(stay.id, 30000);
  await put(stay, { adults: 2 });
  const before = { falls: falls(stay.id), tax: taxBooked(stay.id) };
  buildModel(db).syncAll();
  buildModel(db).syncAll();
  assert.deepEqual(falls(stay.id), before.falls);
  assert.equal(taxBooked(stay.id), before.tax);
  assert.equal(reportOf(stay.id).us, 4.8);
});
