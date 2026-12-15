// specs/tourist-tax/per-platform-tourist-tax-three-way.md rules 6 and 8 (round 3 loop 2, D-L2-9, 2026-12-10: tourist-tax-d5) — each stay keeps the tourist-tax mode
// under which its tax was collected: a platform's mode switched in Réglages applies to the stays not yet paid; a paid stay keeps its mode in the fiche,
// the declaration and the report. The mode is a snapshot frozen on the reservation when its solde or complement is marked paid, resolved before the
// platform's live mode; the every-boot catch-up gives the stays already paid the mode of today, so nothing declared today moves.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const { mock } = test;
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, S, C, fiche, put, pay, rowOf, preview, ficheOf, reportOf,
} = require('./touristTaxLoopFixture');
const { catchUpTouristTaxSnapshots } = require('../domains/reservations/models/touristTaxSnapshotRepairModel');
const finance = require('../domains/finance/models/financeModel');
const { refreshDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');

const FLAGS = { platform: [1, 1], platform_reversed: [1, 0], owner: [0, 0] };
let counter = 0;
function platformIn(mode) {
  counter += 1;
  const name = `ModeSw${counter}`;
  db.prepare('INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES (?, ?, ?, 0, 0)').run(name, ...FLAGS[mode]);
  refreshDirectChannels(db);
  return name;
}
const switchTo = (name, mode) => db.prepare('UPDATE platforms SET collectsTouristTax = ?, touristTaxRemittedByPlatform = ? WHERE name = ?').run(...FLAGS[mode], name);

async function paidAndDeclared(from, { declare = true } = {}) {
  const name = platformIn(from);
  const stay = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S);
  if (Number(rowOf(stay.id).complementAmount) > 0) pay(stay.id, C);
  if (declare && from !== 'platform') {
    const row = rowOf(stay.id);
    mock.timers.enable({ apis: ['Date'], now: new Date(`${row.endDate}T12:00:00`).getTime() + 3 * 86400000 });
    try { assert.equal(finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true }).ok, true); } finally { mock.timers.reset(); }
  }
  return { name, stay };
}

test('d5 — the snapshot is stamped when the solde is marked paid, with the mode of that moment', () => {
  const name = platformIn('platform_reversed');
  const stay = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, null, 'unpaid: none');
  pay(stay.id, S);
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, 'platform_reversed');
  const direct = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(direct.id, S);
  assert.equal(rowOf(direct.id).touristTaxModeSnapshot, null, 'a direct stay holds none');
});

for (const [from, to] of [['platform_reversed', 'platform'], ['platform_reversed', 'owner'], ['owner', 'platform'], ['owner', 'platform_reversed']]) {
  test(`d5 — ${from} → ${to} in Réglages: the paid and declared stay keeps its fiche, its report row and its declaration`, async () => {
    const { name, stay } = await paidAndDeclared(from);
    const before = { row: rowOf(stay.id), report: reportOf(stay.id) };
    switchTo(name, to);
    const quote = await preview(stay);
    assert.equal(quote.touristTaxTotal, before.row.touristTaxTotal, 'the fiche still asks the tax it collected');
    assert.equal(quote.balanceAmount, before.row.balanceAmount);
    assert.equal(quote.complementAmount, before.row.complementAmount);
    assert.deepEqual(reportOf(stay.id), before.report, 'the declaration and the report do not move');
    assert.equal(ficheOf(stay.id).touristTaxTotal, before.row.touristTaxTotal);
  });
}

test('d5 — a stay not yet paid follows the new mode', async () => {
  const name = platformIn('platform_reversed');
  const stay = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  assert.equal((await preview(stay)).touristTaxTotal, 4.8);
  switchTo(name, 'platform');
  assert.equal((await preview(stay)).touristTaxTotal, 0, 'remitted by the platform: none of ours');
  switchTo(name, 'owner');
  assert.equal((await preview(stay)).complementAmount, 4.8, 'collected at arrival');
});

test('d5 — the every-boot catch-up gives a stay already paid the mode of today, once', async () => {
  const name = platformIn('platform_reversed');
  const stay = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S);
  db.prepare('UPDATE reservations SET touristTaxModeSnapshot = NULL WHERE id = ?').run(stay.id);
  assert.ok(catchUpTouristTaxSnapshots(db).backfilled >= 1);
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, 'platform_reversed');
  switchTo(name, 'owner');
  assert.equal(catchUpTouristTaxSnapshots(db).backfilled, 0, 'idempotent: a snapshot already held is never rewritten');
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, 'platform_reversed');
});
