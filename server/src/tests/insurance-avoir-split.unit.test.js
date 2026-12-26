/**
 * specs/payments/cancellation-insurance.md rule 37 (loop dec3 round 2) — the avoir of a split insurance line is cut over the premium (third-party account, 0 %, no revenue) and the
 * margin (options revenue at the line's stored rate), derived when the journal is read; a full refund brings every account back to 0; a refund that names no line, and a stay
 * without a split, are cut as before. Also the closing avoir (r2-insurance-2): the premium is debited on the third-party account, never absorbed by the last VAT line. Fictional data only.
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

require('../db/bootstrap').wirePorts();
const { skipWithout } = require('../plugins/sdk/testing');
const { refreshReadViews } = require('../db/readViews');
const { splitInsuranceLines, closeStayBooks } = require('../domains/pricing/utils/pricing/refunds/journal');

const NEEDS_PLAN = { skip: skipWithout(['accounting-export']) };
const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
const REF = 'line:reservation_options:1';
const SPLIT = { totalCents: 6500, premiumCents: 5000, marginVatRate: 20 };
const line = (extra = {}) => ({ lineKey: 'opt:5', lineRef: REF, label: 'Assurance', bucket: 'options', amountTtc: 65, vatRate: 10, ...extra });
const split = (lines, extra = {}) => splitInsuranceLines({ method: 'transfer', lines }, { splits: new Map([[REF, SPLIT]]), ...extra }).lines.map((l) => [l.bucket, l.vatRate, l.amountTtc]);

test('rule 37 — a refund line that names a split line becomes its premium (0 %) and its margin (the stored rate)', () => {
  assert.deepEqual(split([line()]), [['insurancePremium', 0, 50], ['options', 20, 15]]);
});

test('rule 37 — a partial refund keeps the proportion, to the cent (largest remainder)', () => {
  assert.deepEqual(split([line({ amountTtc: 32.5 })]), [['insurancePremium', 0, 25], ['options', 20, 7.5]]);
  assert.deepEqual(split([line({ amountTtc: 10.01 })]), [['insurancePremium', 0, 7.7], ['options', 20, 2.31]]);
});

test('rule 37 — under a franchise (the refund line carries no VAT) the margin carries none either', () => {
  assert.deepEqual(split([line({ vatRate: 0 })]), [['insurancePremium', 0, 50], ['options', 0, 15]]);
});

test('rule 37 — a refund that names no split line, a retained avoir and a stay without a split are returned as they are', () => {
  const free = { lineKey: 'free:0', lineRef: null, label: 'Trop-perçu', bucket: 'options', amountTtc: 21, vatRate: 10 };
  const refund = { method: 'transfer', lines: [free, line({ lineRef: 'line:reservation_options:2' })] };
  assert.equal(splitInsuranceLines(refund, { splits: new Map([[REF, SPLIT]]) }), refund);
  const retained = { method: 'retained', lines: [line()] };
  assert.equal(splitInsuranceLines(retained, { splits: new Map([[REF, SPLIT]]) }), retained);
  assert.equal(splitInsuranceLines({ method: 'transfer', lines: [line()] }, { splits: new Map() }).lines.length, 1);
});

test('rule 37 — the refund that completes the line gives back what is left on the account, whatever the receipts rounded', () => {
  // The receipts booked 49,99 € of premium (a cent rounded away): the full refund returns exactly that.
  assert.deepEqual(split([line()], { leftCents: 4999 }), [['insurancePremium', 0, 49.99], ['options', 20, 15.01]]);
});

test('rule 37 — a partial refund never takes more premium than the account holds', () => {
  assert.deepEqual(split([line({ amountTtc: 32.5 })], { leftCents: 1000 }), [['insurancePremium', 0, 10], ['options', 20, 22.5]]);
});

test('rule 37 — a composed stay: each line takes its share of what is left, the last one lands on 0', () => {
  const second = { totalCents: 3000, premiumCents: 2000, marginVatRate: 20 };
  const splits = new Map([[REF, SPLIT], ['line:reservation_options:2', second]]);
  const first = splitInsuranceLines({ method: 'transfer', lines: [line()] }, { splits, leftCents: 7000 });
  assert.deepEqual(first.lines.map((l) => l.amountTtc), [50, 15]);
  const both = splitInsuranceLines({ method: 'transfer', lines: [line(), line({ lineRef: 'line:reservation_options:2', amountTtc: 30 })] }, { splits, leftCents: 7001 });
  assert.equal(both.lines.filter((l) => l.bucket === 'insurancePremium').reduce((sum, l) => sum + Math.round(l.amountTtc * 100), 0), 7001);
});

// -- r2-insurance-2 — the closing avoir ---------------------------------------------------------------------------------------------------

test('r2-insurance-2 — the closing avoir debits the premium on the third-party account: every account back to 0', NEEDS_PLAN, () => {
  const plan = require('../plugins/accounting-export/accountPlan');
  const { entryLines, accountOf } = require('../domains/finance/utils/accounting/journalLines').create({ accountPlan: plan });
  const sale = { kind: 'balance', paidDate: '2026-11-01', encaissementTtc: 175, encaissementNetTtc: 175, taxTtc: 0, fraction: 1, commission: null, // date-literal-ok: fixed input, nothing compares it with today.
    buckets: [{ name: 'accommodation', ht: 100, vat: 10, ratePercent: 10 }, { name: 'insurancePremium', ht: 50, vat: 0, ratePercent: 0 }, { name: 'options', ht: 12.5, vat: 2.5, ratePercent: 20 }] };
  const legsOf = (e) => { const m = new Map(); for (const l of entryLines(e)) { const a = accountOf(l, 'C'); m.set(a, (m.get(a) || 0) + (l.side === 'debit' ? 1 : -1) * l.amountCents); } return m; };
  const refund = { kind: 'refund', direction: 'refund', paidDate: '2026-12-01', encaissementTtc: 175, encaissementNetTtc: 175, taxTtc: 0, fraction: 1, commission: null, // date-literal-ok: fixed input, nothing compares it with today.
    buckets: [{ name: 'accommodation', ht: 100, vat: 10, ratePercent: 10 }, { name: 'options', ht: 59.09, vat: 5.91, ratePercent: 10 }] };
  const addSaleLegs = (legs, e) => {
    for (const l of entryLines(e)) {
      const kind = l.role.split(':')[0];
      if (!['revenue', 'vat', 'touristTax', 'insurancePremium'].includes(kind)) continue;
      const a = accountOf(l, null);
      const leg = legs.get(a) || { cents: 0, role: kind, ratePercent: kind === 'insurancePremium' || kind === 'touristTax' ? null : l.vatRate };
      leg.cents += l.side === 'credit' ? l.amountCents : -l.amountCents;
      legs.set(a, leg);
    }
    return legs;
  };
  const closed = closeStayBooks(refund, { reservationId: 1, refundDate: '2026-12-01' }, { entriesOfStay: () => [sale], earlierRefundsOf: () => [], entryOf: () => null, addSaleLegs }); // date-literal-ok: fixed input, nothing compares it with today.
  const after = legsOf(sale);
  for (const [account, cents] of legsOf(closed)) after.set(account, (after.get(account) || 0) + cents);
  assert.deepEqual([...after].filter(([account, cents]) => cents !== 0 && account !== 'C'), [], 'every account of the sale is back to 0');
});

// -- the journal, from the stored stay to the accounts ----------------------------------------------------------------------------------

function ledger({ split = true } = {}) {
  const accountingModel = require('../plugins/accounting-export/accountingModel');
  const refundsModel = require('../domains/finance/models/refundsModel');
  const { buildRows, CSV_HEADERS } = require('../plugins/accounting-export/accountingExport');
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte du Pré')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Durand')").run();
  db.prepare("INSERT INTO options (id, title, price, priceType, isCancellationInsurance) VALUES (5, 'Assurance annulation', 0, 'per_stay', 1)").run();
  db.prepare(`INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, platform, finalPrice, totalPrice, touristTaxTotal, depositAmount, depositPaid, depositPaidDate,
      balanceAmount, balancePaid, balancePaidDate, readsSaleLines)
    VALUES (1, 1, 1, '2026-08-10', '2026-08-13', 'direct', 175, 175, 0, 100, 1, '2026-06-01', 75, 1, '2026-07-01', 1)`).run(); // date-literal-ok: fixed input, nothing compares it with today.
  db.prepare(`INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement, insurancePremiumCents, insuranceMarginVatRate, lineId)
    VALUES (1, 5, 1, 65, 1, 'per_stay', 65, 0, 0, ?, ?, 1)`).run(split ? 5000 : null, split ? 20 : null);
  const frozen = JSON.stringify([
    { ref: 'accommodation', kind: 'accommodation', vatClass: 'accommodation', totalCents: 11000 },
    split
      ? { ref: 'reservation_options:1', kind: 'option', vatClass: 'options', totalCents: 6500, insurancePremiumCents: 5000, insuranceMarginVatRate: 20, collectAt: 'plan' }
      : { ref: 'reservation_options:1', kind: 'option', vatClass: 'options', totalCents: 6500 },
  ]);
  for (const paidDate of ['2026-06-01', '2026-07-01']) db.prepare('INSERT INTO receipt_line_splits (reservationId, paidDate, linesJson, frozenAt) VALUES (1, ?, ?, ?)').run(paidDate, frozen, 'frozen'); // date-literal-ok: fixed input, nothing compares it with today.
  const accounting = accountingModel.create(db);
  const refunds = refundsModel.createModel(db);
  const A = CSV_HEADERS.indexOf('Compte');
  const D = CSV_HEADERS.indexOf('Débit');
  const C = CSV_HEADERS.indexOf('Crédit');
  const sales = () => [...accounting.encaissementsByMonth({ month: 6, year: 2026 }), ...accounting.encaissementsByMonth({ month: 7, year: 2026 })];
  const net = (entries) => {
    const sums = new Map();
    for (const r of buildRows(entries)) sums.set(String(r[A]), (sums.get(String(r[A])) || 0) + Math.round(Number(r[C] || 0) * 100) - Math.round(Number(r[D] || 0) * 100));
    return Object.fromEntries([...sums].filter(([, cents]) => cents !== 0));
  };
  const refund = (lines, extra = {}) => refunds.create(1, { refundDate: '2026-08-20', method: 'transfer', reason: 'Test', totalTtc: lines.reduce((sum, l) => sum + l.amountTtc, 0), lines, ...extra }); // date-literal-ok: fixed input, nothing compares it with today.
  return { db, accounting, refund, sales, net };
}
const ACCOMMODATION = { lineKey: 'accommodation', label: 'Hébergement', bucket: 'accommodation', quantity: 1, unitPrice: 110, amountTtc: 110, vatRate: 10 };
const INSURANCE = { lineKey: 'opt:5', label: 'Assurance annulation', bucket: 'options', quantity: 1, unitPrice: 65, amountTtc: 65, vatRate: 10 };

test('rule 37 — everything refunded, the insurance line ticked: every account of the stay ends at 0', NEEDS_PLAN, () => {
  const { accounting, refund, sales, net } = ledger();
  refund([ACCOMMODATION, INSURANCE]);
  assert.deepEqual(net([...sales(), ...accounting.refundsByMonth({ month: 8, year: 2026 })]), {});
});

test('rule 37 — the insurance line alone refunded in full: the third-party account and the margin are back to 0, the accommodation untouched', NEEDS_PLAN, () => {
  const { accounting, refund, sales, net } = ledger();
  refund([INSURANCE]);
  const [entry] = accounting.refundsByMonth({ month: 8, year: 2026 });
  assert.deepEqual(entry.buckets.map((b) => [b.name, b.ht, b.vat, b.ratePercent]), [['insurancePremium', 50, 0, 0], ['options', 12.5, 2.5, 20]]);
  const left = net([...sales(), entry]);
  assert.equal(left['46720000'], undefined, 'the third-party account is back to 0');
  assert.equal(left['70600010'], undefined, 'the options revenue (the margin) is back to 0');
  assert.deepEqual(Object.keys(left).sort(), ['44571100', '70600000', 'CDURAND'], 'only the accommodation and the client account keep their figures');
});

test('rule 37 — a partial refund of the line keeps the proportion: half of the premium and of the margin', NEEDS_PLAN, () => {
  const { accounting, refund } = ledger();
  refund([{ ...INSURANCE, amountTtc: 32.5, unitPrice: 32.5 }]);
  const [entry] = accounting.refundsByMonth({ month: 8, year: 2026 });
  assert.deepEqual(entry.buckets.map((b) => [b.name, b.ht, b.vat, b.ratePercent]), [['insurancePremium', 25, 0, 0], ['options', 6.25, 1.25, 20]]);
});

test('rule 37 — the journal lines of the avoir: the premium debits the third-party account with no VAT, never a revenue line', NEEDS_PLAN, () => {
  const plan = require('../plugins/accounting-export/accountPlan');
  const { entryLines, accountOf } = require('../domains/finance/utils/accounting/journalLines').create({ accountPlan: plan });
  const { accounting, refund } = ledger();
  refund([INSURANCE]);
  const [entry] = accounting.refundsByMonth({ month: 8, year: 2026 });
  const lines = entryLines(entry).map((l) => ({ role: l.role, side: l.side, cents: l.amountCents, account: accountOf(l, 'CDURAND') }));
  const premium = lines.find((l) => l.role === 'insurancePremium');
  assert.deepEqual([premium.side, premium.cents, premium.account], ['debit', 5000, plan.PASS_THROUGH_ACCOUNTS.INSURANCE_PREMIUM]);
  assert.ok(!lines.some((l) => l.role === 'revenue:options' && l.cents === 5000), 'the premium is not revenue');
  const sum = (side) => lines.filter((l) => l.side === side).reduce((s, l) => s + l.cents, 0);
  assert.equal(sum('debit'), sum('credit'));
});

test('rule 37 — another option of the same insured stay is refunded as before (options rate, no premium)', NEEDS_PLAN, () => {
  const { accounting, refund } = ledger();
  refund([{ lineKey: 'free:0', label: 'Trop-perçu', bucket: 'options', quantity: 1, unitPrice: 21, amountTtc: 21, vatRate: 10 }]);
  const [entry] = accounting.refundsByMonth({ month: 8, year: 2026 });
  assert.deepEqual(entry.buckets.map((b) => [b.name, b.ht, b.vat, b.ratePercent]), [['options', 19.09, 1.91, 10]]);
});

test('rule 37 — the live line no longer carries its split: it is read from its last frozen copy', NEEDS_PLAN, () => {
  const { db, accounting, refund } = ledger();
  refund([INSURANCE]);
  db.prepare('UPDATE reservation_options SET insurancePremiumCents = NULL, insuranceMarginVatRate = NULL WHERE reservationId = 1').run();
  const [entry] = accounting.refundsByMonth({ month: 8, year: 2026 });
  assert.deepEqual(entry.buckets.map((b) => [b.name, b.ht, b.vat, b.ratePercent]), [['insurancePremium', 50, 0, 0], ['options', 12.5, 2.5, 20]]);
});

test('rule 37 — a stay without a split insurance line: the avoir of the same line is cut as before (options rate, one bucket)', NEEDS_PLAN, () => {
  const { accounting, refund } = ledger({ split: false });
  refund([INSURANCE]);
  const [entry] = accounting.refundsByMonth({ month: 8, year: 2026 });
  assert.deepEqual(entry.buckets.map((b) => [b.name, b.ht, b.vat, b.ratePercent]), [['options', 59.09, 5.91, 10]]);
});
