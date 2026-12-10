// specs/accounting/accounting-books-the-money-collected.md rule 25 (round 4 third pass of loop 2, 2026-12-10: accounting-export-e1) and
// specs/platforms/platform-statement-after-payout.md rule 9 — ONE reading of « the tax the paid solde entry books »: the contribs it captured at its payment,
// whether the statement is typed after the payout or a pre-arrival line is re-priced. The re-split re-cuts brut, commission and revenue only; the June entry
// never follows a party change, and the dated fall is the only carrier of the fall (Σ 46710000 = the declaration, never twice).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { create: createAccountingModel } = require('../accountingModel');
const { create: createAccountingController } = require('../controller');
const { reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  db, NO_ACOMPTE, PLATFORM, fiche, put, mark, free, rowOf,
} = require('./journalFixture');

const TAX = '46710000';
const PAID = '2026-06-10'; // date-literal-ok: a payout day in the past, never compared with today
const monthsOf = () => {
  const today = new Date();
  return [{ year: 2026, month: 6 }, { year: today.getFullYear(), month: today.getMonth() + 1 }];
};
function entries(id) {
  const out = [];
  for (const period of monthsOf()) {
    let answer = null;
    const res = { setHeader() {}, status() { return res; }, json(body) { answer = body; return res; } };
    createAccountingController(createAccountingModel(db)).salesJson({ query: period }, res);
    out.push(...answer.entries.filter((e) => e.reservationId === id));
  }
  return out;
}
const taxOf = (list) => r2(list.reduce((sum, e) => sum + e.lines.filter((l) => String(l.compte) === TAX).reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const june = (id) => entries(id).filter((e) => e.kind === 'balance').map((e) => e.lines.filter((l) => String(l.compte) === TAX));
const falls = (id) => db.prepare('SELECT entryDate, amountCents FROM tourist_tax_fall_entries WHERE reservationId = ?').all(id);
const BRUT = { platformGrossAmount: 650, platformCommissionAmount: 90 };

for (const platform of [PLATFORM.reversed, PLATFORM.ownReversed]) {
  test(`e1 (a) — ${platform}: brut typed after the payout, THEN 2 → 1 adult: the June solde keeps 4,80, one fall of 2,40, Σ 4671 = the declaration`, async () => {
    const stay = fiche(NO_ACOMPTE, platform, { adults: 2 });
    mark(stay.id, { balancePaid: true, balancePaidDate: PAID });
    await put(stay, BRUT);
    const before = june(stay.id);
    await put(stay, { adults: 1 });
    assert.deepEqual(june(stay.id), before, 'June is byte-identical');
    assert.deepEqual(falls(stay.id).map((f) => f.amountCents), [240]);
    assert.equal(taxOf(entries(stay.id)), 2.4);
    assert.equal(taxOf(entries(stay.id)), reportOf(stay.id).us);
  });

  test(`e1 (b) — ${platform}: 2 → 1 adult, THEN the brut typed after the payout: the same figures`, async () => {
    const stay = fiche(NO_ACOMPTE, platform, { adults: 2 });
    mark(stay.id, { balancePaid: true, balancePaidDate: PAID });
    await put(stay, { adults: 1 });
    const before = june(stay.id);
    await put(stay, BRUT);
    assert.deepEqual(june(stay.id), before, 'June is byte-identical');
    assert.deepEqual(falls(stay.id).map((f) => f.amountCents), [240]);
    assert.equal(taxOf(entries(stay.id)), 2.4);
    assert.equal(taxOf(entries(stay.id)), reportOf(stay.id).us);
  });
}

test('e1 (q11) — a pre-arrival line re-priced after the fall: June and the dated fall keep the revenue split of the payment', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 2, customOptions: [free(80, 'A')] });
  mark(stay.id, { balancePaid: true, balancePaidDate: PAID });
  await put(stay, { adults: 1 });
  const fall = () => entries(stay.id).find((e) => e.kind === 'taxFall').lines;
  const juneBefore = june(stay.id);
  const fallBefore = fall();
  await put(stay, { customOptions: [...stay.body.customOptions, free(30, 'B')] });
  assert.deepEqual(june(stay.id), juneBefore);
  assert.deepEqual(fall(), fallBefore, 'the dated fall is not re-cut');
  assert.equal(taxOf(entries(stay.id)), 2.4);
  assert.equal(taxOf(entries(stay.id)), reportOf(stay.id).us);
  await put(stay, { adults: 2 });
  await put(stay, { adults: 1 });
  assert.equal(taxOf(entries(stay.id)), reportOf(stay.id).us, 'a party that toggles never moves the account away from the declaration');
});

for (const [label, platform, brutAfter] of [['reversing, brut typed after the payout', PLATFORM.reversed, true], ['direct', 'direct', false]]) {
  test(`e1 (q13) — catch-up after the install, ${label}: a notes-only save leaves Σ 4671 = the declaration`, async () => {
    const stay = fiche(NO_ACOMPTE, platform, { adults: 3 });
    mark(stay.id, { balancePaid: true, balancePaidDate: PAID });
    if (brutAfter) await put(stay, BRUT);
    await put(stay, { adults: 2 });
    db.prepare('DELETE FROM tourist_tax_fall_entries WHERE reservationId = ?').run(stay.id);
    await put(stay, { notes: 'appel client' });
    assert.equal(rowOf(stay.id).touristTaxTotal, 4.8);
    assert.equal(taxOf(entries(stay.id)), 4.8);
    assert.equal(taxOf(entries(stay.id)), reportOf(stay.id).us);
    await put(stay, { notes: 'second save' });
    assert.equal(falls(stay.id).length, 1, 'the second save writes nothing');
  });
}
