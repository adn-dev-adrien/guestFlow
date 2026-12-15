// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, loop 2 finance-devis-c3) and
// specs/tourist-tax/tourist-tax-declared-checkbox.md rule 8 — on a platform that remits the tax itself:
//  - the tax of the party it sold is never frozen in the quote: the struck platform amount and the report's platform row do not fall to 0 once the solde is marked;
//  - our only tax rides the complement, so the added guests' row is declarable once the complement is collected, whatever the solde says.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, respond, ADMIN, NO_ACOMPTE, WITH_ACOMPTE, PLATFORM, S, C, fiche, put, pay, unclaimed,
} = require('./moneyLedgerFixture');
const reportModel = require('../domains/finance/models/touristTaxReportModel');
const financeModel = require('../domains/finance/models/financeModel');
const { touristTaxFigureOfStoredReservation } = require('../domains/reservations/utils/storedReservationQuote');

const PCT = 9;
db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPercentage, touristTaxDepartmentPercentage, touristTaxPerDayPerPerson, depositEnabled, depositPercent, defaultCautionAmount, balanceDaysBefore, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit)
  VALUES (?, 'Pct', 8, 'percentage_accommodation', 5, 0, 0, 0, 30, 0, 7, 2, 20, 'per_night')`).run(PCT);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 300)").run(PCT);

const round2 = (n) => Math.round(n * 100) / 100;
async function preview(stay) {
  const res = respond();
  await controller.calculatePrice({ body: { ...stay.body, reservationId: stay.id }, user: ADMIN }, res);
  return res.body;
}
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
// The month of the LAST night (server-test-isolation rule 25).
const monthOf = (id) => db.prepare("SELECT strftime('%Y-%m', date(endDate, '-1 day')) AS m FROM reservations WHERE id = ?").get(id).m;

const CASES = [];
for (const [kind, propertyId] of [['per person', NO_ACOMPTE], ['percentage', PCT], ['per person + acompte', WITH_ACOMPTE]]) {
  for (const when of ['before solde', 'after solde']) {
    for (const withheld of [false, true]) CASES.push({ kind, propertyId, when, withheld });
  }
}

for (const c of CASES) {
  test(`rule 3 / c3 — ${c.kind}, ${c.when}, withheld ${c.withheld ? 'stated' : 'not stated'}: the platform part never falls to 0, our row is declarable once the complement is collected`, async (t) => {
    const stay = fiche(c.propertyId, PLATFORM.remitted, { adults: 2, platformGrossAmount: 650, ...(c.withheld ? { platformTouristTaxAmount: 4.8 } : {}) });
    const first = await preview(stay);
    const sold = first.touristTaxPlatformAmount;
    assert.ok(sold > 0, 'the platform part exists before anything is paid');
    if (c.when === 'after solde') pay(stay.id, S);
    const afterSolde = await preview(stay);
    assert.equal(afterSolde.touristTaxPlatformAmount, sold, 'solde marked: the platform part is not frozen into 0');
    assert.equal(afterSolde.touristTaxOriginalTotal, first.touristTaxOriginalTotal);
    assert.equal(afterSolde.touristTaxFrozen, false, 'an offered tax is never frozen in the quote');

    await put(stay, { adults: 4 });
    const grown = await preview(stay);
    if (c.kind === 'percentage') assert.ok(grown.touristTaxPlatformAmount > 0, 'added guests: the platform part is still there');
    else assert.equal(grown.touristTaxPlatformAmount, sold, 'added guests: the platform part is still the sold party');
    const stored = touristTaxFigureOfStoredReservation(db, rowOf(stay.id));
    assert.equal(round2(stored.touristTaxOriginalTotal), round2(grown.touristTaxOriginalTotal), 'the stored reading says the same');

    pay(stay.id, C);
    if (c.when === 'before solde') pay(stay.id, S);
    assert.equal(unclaimed(stay.id), 0);
    const added = Number(rowOf(stay.id).touristTaxAddedGuestsAmount || 0);

    const month = monthOf(stay.id);
    const next = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 5);
    const today = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-05`;
    t.mock.timers.reset();
    t.mock.timers.enable({ apis: ['Date'], now: new Date(`${today}T12:00:00`).getTime() });
    const report = reportModel.getReport({ period: 'month', month });
    assert.equal(report.ok, true);
    const rows = report.data.stays.filter((r) => r.reservationId === stay.id);
    const theirs = rows.find((r) => r.remittedBy === 'platform');
    assert.ok(theirs, `the platform row ${JSON.stringify(rows)} ${JSON.stringify(report.data.totals)}`);
    assert.ok(theirs.taxAmount > 0, `the platform row reads ${theirs.taxAmount}, not 0`);
    if (added > 0) {
      const ours = rows.find((r) => r.remittedBy === 'us');
      assert.ok(ours, 'our added-guests row');
      assert.equal(ours.declarable, true, 'declarable once the complement is collected, solde or not');
      const due = reportModel.getDeclarationsDue({ today }).lines.filter((l) => l.month === month);
      assert.ok(due.length >= 1, 'listed in the declarations-due reminder');
      const ticked = financeModel.setTouristTaxDeclared({ reservationId: stay.id, declared: true });
      assert.equal(ticked.ok, true, JSON.stringify(ticked));
    }
  });
}

test('rule 3 / c3 — added guests, complement NOT collected: still not declarable (solde marked or not)', async (t) => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S);
  await put(stay, { adults: 4 });
  const month = monthOf(stay.id);
  t.mock.timers.reset();
  const next = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 5);
  t.mock.timers.enable({ apis: ['Date'], now: next.getTime() });
  const rows = reportModel.getReport({ period: 'month', month }).data.stays.filter((r) => r.reservationId === stay.id && r.remittedBy === 'us');
  assert.ok(rows.every((r) => !r.declarable));
  const ticked = financeModel.setTouristTaxDeclared({ reservationId: stay.id, declared: true });
  assert.equal(ticked.ok, false);
});

test('rule 3 / c3 — a reversing platform keeps the solde as its tax bucket and its freeze (unchanged)', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 2, platformGrossAmount: 650, platformTouristTaxAmount: 4.8 });
  pay(stay.id, S);
  const q = await preview(stay);
  assert.equal(q.touristTaxFrozen, true);
  assert.equal(q.touristTaxTotal, 4.8);
});
