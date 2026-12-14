// specs/accounting/accounting-books-the-money-collected.md rule 29 (round 4 fourth pass of loop 2, 2026-12-10: accounting-export-e1) — a paid solde that GREW after its
// payment keeps the tax its entry booked: the one-time recapture makes the catch-up of an already-right stay write nothing and leaves the exported June as it was.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { create: createAccountingModel } = require('../accountingModel');
const { create: createAccountingController } = require('../controller');
const { runSoldeTaxRecaptureMigration } = require('../../../migrations/soldeTaxRecaptureMigration');
const { reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  db, NO_ACOMPTE, PLATFORM, fiche, put, mark,
} = require('./journalFixture');

const TAX = '46710000';
const PAID = '2026-06-10'; // date-literal-ok: a payout day in the past, never compared with today
function entries(id) {
  const out = [];
  const today = new Date();
  for (const period of [{ year: 2026, month: 6 }, { year: today.getFullYear(), month: today.getMonth() + 1 }]) {
    let answer = null;
    const res = { setHeader() {}, status() { return res; }, json(body) { answer = body; return res; } };
    createAccountingController(createAccountingModel(db)).salesJson({ query: period }, res);
    out.push(...answer.entries.filter((e) => e.reservationId === id));
  }
  return out;
}
const taxLines = (list) => list.map((e) => e.lines.filter((l) => String(l.compte) === TAX));
const taxOf = (list) => r2(taxLines(list).flat().reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0));
const june = (id) => entries(id).filter((e) => e.kind === 'balance');
const falls = (id) => db.prepare('SELECT amountCents FROM tourist_tax_fall_entries WHERE reservationId = ?').all(id);

// The state the install finds: the party fell after the payout and the statement was typed after it, nothing settled yet.
async function preInstallStay(platform, brutAfter) {
  const stay = fiche(NO_ACOMPTE, platform, { adults: 3 });
  mark(stay.id, { balancePaid: true, balancePaidDate: PAID });
  if (brutAfter) await put(stay, { platformGrossAmount: 650, platformCommissionAmount: 90 });
  await put(stay, { adults: 2 });
  db.prepare('DELETE FROM tourist_tax_fall_entries WHERE reservationId = ?').run(stay.id);
  return stay;
}

test('e1 catch-up — a solde that grew keeps the tax its entry booked: the recapture records it, the first save writes nothing, June does not move', async () => {
  const stay = await preInstallStay(PLATFORM.reversed, true);
  assert.equal(taxOf(june(stay.id)), 7.2, 'the contribs read as captured, before the recapture');
  assert.deepEqual(runSoldeTaxRecaptureMigration(db).migrated, [stay.id]);
  const before = june(stay.id);
  assert.equal(taxOf(before), 4.8, 'June books the live tax, as before the install');
  await put(stay, { notes: 'appel client' });
  assert.deepEqual(falls(stay.id), [], 'the catch-up writes nothing');
  assert.deepEqual(june(stay.id), before, 'June is byte-identical');
  assert.equal(taxOf(entries(stay.id)), reportOf(stay.id).us);
  assert.deepEqual(runSoldeTaxRecaptureMigration(db).migrated, [], 'idempotent');
});

test('e1 catch-up — a solde whose contribs still match (no brut typed) is not touched: its catch-up is the correct fall', async () => {
  const stay = await preInstallStay(PLATFORM.reversed, false);
  assert.deepEqual(runSoldeTaxRecaptureMigration(db).migrated, []);
  await put(stay, { notes: 'appel client' });
  assert.deepEqual(falls(stay.id).map((f) => f.amountCents), [240]);
  assert.equal(taxOf(entries(stay.id)), reportOf(stay.id).us);
});

test('e1 catch-up — a stay with a settled fall is not touched', async () => {
  const stay = await preInstallStay(PLATFORM.ownReversed, true);
  // date-literal-ok: a settled-fall day, never compared with today
  db.prepare('INSERT INTO tourist_tax_fall_entries (reservationId, entryDate, amountCents) VALUES (?, ?, ?)').run(stay.id, '2026-12-01', 240);
  assert.deepEqual(runSoldeTaxRecaptureMigration(db).migrated, []);
});
