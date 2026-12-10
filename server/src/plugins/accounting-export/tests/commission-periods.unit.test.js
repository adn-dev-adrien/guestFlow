// specs/accounting/accountant-accounting-export.md rule 39 — see below.
// specs/platforms/platform-host-statement-and-commission-vat.md rule 30 (+ accountant-accounting-export §8) — a platform's commission VAT
// regime, account and VAT rate apply from the month they were chosen, by dated periods: a month already exported never changes
// because of a later setting (accounting-export-d2, loop 2 round 3 decision D-L2-10).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  db, createStay, inDays, mark, seed,
} = require('../../../tests/ledgerFixture');
const { create: createAccountingModel } = require('../accountingModel');
const { create: createAccountingController } = require('../controller');
const { create: createPlatformAccounts } = require('../platformAccountsModel');

seed();
db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPerDayPerPerson, defaultCautionAmount, depositEnabled)
  VALUES (5, 'Gîte', 20, 'per_day_per_person', 0, 0, 0)`).run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (5, 'Standard', 300)").run();
db.prepare("INSERT INTO platforms (name, commissionPercent, commissionVatRegime, hasVatOnCommission) VALUES ('CanalRev', 15, 'no_vat', 0)").run();

function stay(paidDate, startOffset) {
  const id = createStay({ propertyId: 5, platform: 'CanalRev', adults: 2, startDate: inDays(startOffset), endDate: inDays(startOffset + 2), platformCommissionAmount: 90 });
  const res = mark(id, { balancePaid: true, balancePaidDate: paidDate });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return id;
}

function journal(year, month) {
  let body = null;
  const res = { setHeader() {}, status() { return res; }, json(b) { body = b; return res; } };
  createAccountingController(createAccountingModel(db)).salesJson({ query: { year, month } }, res);
  return body;
}
const linesOf = (body, id) => body.entries.find((e) => e.reservationId === id).lines.map((l) => [l.compte, l.debit, l.credit, l.codeTva || '']);
const accountsPage = (now) => createPlatformAccounts(db, { now: () => now });
const save = (model, patch) => {
  const all = model.getAll();
  const p = all.platforms.find((x) => x.name === 'CanalRev');
  return model.saveAll({ defaultAccount: all.defaultAccount, platforms: [{ id: p.id, account: p.commissionAccountNumber, regime: p.commissionVatRegime, ...patch }] });
};

test('rule 30 — a switch to « UE — autoliquidation » in July leaves June byte-identical and books July under the new regime', () => {
  const june = stay('2026-06-10', 100); // date-literal-ok: a fixed past month, the periods are compared month to month
  const july = stay('2026-07-12', 120); // date-literal-ok: a fixed past month, the periods are compared month to month
  const juneBefore = JSON.stringify(journal(2026, 6));
  assert.ok(linesOf(journal(2026, 6), june).some(([account, debit]) => account === '622600' && debit === 90));

  const result = save(accountsPage(new Date(2026, 6, 15)), { regime: 'eu_reverse_charge', account: null }); // date-literal-ok: a fixed past month, the periods are compared month to month
  assert.ok(result.ok, JSON.stringify(result));

  assert.equal(JSON.stringify(journal(2026, 6)), juneBefore, 'June is byte-identical');
  const julyLines = linesOf(journal(2026, 7), july);
  assert.ok(julyLines.some(([account, debit]) => account === '62260300' && debit === 90), JSON.stringify(julyLines));
  assert.ok(julyLines.some(([account, debit]) => account === '44566200' && debit === 18));
  assert.ok(julyLines.some(([account, , credit]) => account === '44520000' && credit === 18));
});

test('rule 30 — the page says from which month the regime applies, and a later change keeps every earlier period', () => {
  const page = accountsPage(new Date(2026, 6, 20)).getAll().platforms.find((p) => p.name === 'CanalRev'); // date-literal-ok: a fixed past month, the periods are compared month to month
  assert.equal(page.effectiveFrom, 'À partir de juillet 2026');
  const june = stay('2026-06-20', 140); // date-literal-ok: a fixed past month, the periods are compared month to month
  const juneBefore = JSON.stringify(linesOf(journal(2026, 6), june));
  save(accountsPage(new Date(2026, 7, 2)), { regime: 'fr_vat', account: '62260500' }); // date-literal-ok: a fixed past month, the periods are compared month to month
  assert.equal(JSON.stringify(linesOf(journal(2026, 6), june)), juneBefore);
  const july = journal(2026, 7).entries.filter((e) => e.platform && e.platform.commissionRegime);
  assert.ok(july.every((e) => e.platform.commissionRegime === 'eu_reverse_charge'), 'July stays under the regime chosen in July');
  const august = stay('2026-08-05', 160); // date-literal-ok: a fixed past month, the periods are compared month to month
  assert.ok(linesOf(journal(2026, 8), august).some(([account]) => account === '62260500'));
});

test('rule 30 — the commission VAT rate is dated too: a rate chosen in September never re-cuts August', () => {
  const august = stay('2026-08-20', 180); // date-literal-ok: a fixed past month, the periods are compared month to month
  const before = JSON.stringify(linesOf(journal(2026, 8), august));
  const model = accountsPage(new Date(2026, 8, 3)); // date-literal-ok: a fixed past month, the periods are compared month to month
  const all = model.getAll();
  model.saveAll({ defaultAccount: all.defaultAccount, vatRateCommission: 10, platforms: [] });
  assert.equal(JSON.stringify(linesOf(journal(2026, 8), august)), before);
});
