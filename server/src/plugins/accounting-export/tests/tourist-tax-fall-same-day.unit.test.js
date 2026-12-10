// specs/accounting/accounting-books-the-money-collected.md rule 28 (round 4 third pass of loop 2, 2026-12-10: accounting-export-e5) — what a stay settles of its tourist tax in ONE
// day is one entry: a party that goes 3 → 2 → 3 → 2 adults the same day writes a single zero-money entry of 2,40, never +2,40 / −2,40 / +2,40 (twelve CSV lines for a net
// 2,40). A day is never in an exported month, so the merge never rewrites one; a fall and its mirror on the same day leave no entry at all.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, S, TODAY, fiche, put, pay, entriesOf, db,
} = require('./journalFixture');

const TAX = '46710000';
const EARLIER = '2026-11-20'; // date-literal-ok: an earlier day, never compared with today
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const falls = (id) => db.prepare('SELECT entryDate, amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? ORDER BY id').all(id);

test('e5 — direct, paid, 3 → 2 → 3 → 2 adults the same day: one entry of 2,40, Σ 4671 = the declaration', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  await put(stay, { adults: 3 });
  await put(stay, { adults: 2 });
  assert.deepEqual(falls(stay.id), [{ entryDate: TODAY, amountCents: 240 }]);
  assert.equal(entriesOf(stay.id).filter((e) => e.kind === 'taxFall').length, 1);
  assert.equal(taxBooked(stay.id), 4.8);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
});

test('e5 — a fall and its mirror the same day leave nothing written', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  await put(stay, { adults: 3 });
  assert.deepEqual(falls(stay.id), []);
  assert.equal(taxBooked(stay.id), 7.2);
});

test('e5 — an entry of an earlier day is never rewritten: today\'s change is an entry of its own', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  db.prepare("UPDATE tourist_tax_fall_entries SET entryDate = ? WHERE reservationId = ?").run(EARLIER, stay.id);
  await put(stay, { adults: 3 });
  assert.deepEqual(falls(stay.id), [{ entryDate: EARLIER, amountCents: 240 }, { entryDate: TODAY, amountCents: -240 }]);
});
