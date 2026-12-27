/**
 * specs/payments/cancellation-insurance.md rule 36 (loop dec3 round 2, r2-insurance-1) — a receipt takes a share of the insurance premium ONLY when its moment collects the
 * insurance line: the plan's receipts (acompte, solde, installments) take it, the arrival complement and the mid-stay notes take none, so the premium booked on the third-party
 * account is exactly the line's premium. Invoice and journal agree to the cent. A stay without a split line keeps its bytes. Fictional data only.
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

require('../db/bootstrap').wirePorts();
const { paidPaymentsOf } = require('../domains/payments/utils/stayPaymentsRead');
const { cutReceipt } = require('../domains/finance/utils/accounting/receiptLineCut');
const { freezeStay } = require('../domains/finance/utils/receiptLineSplits');
const { refreshReadViews } = require('../db/readViews');
const { addDaysToIsoDate } = require('../shared/dateDays');
const { todayIso } = require('../shared/localDate');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
const day = (n) => addDaysToIsoDate(todayIso(), n);
const REGIME = { regime: 'subject', rate: 10 };

// Insurance 65 € (premium 50 €, margin 15 € at 20 %) paid by the plan (acompte 30 + solde 35); 30 € of wood sold at arrival (`wood` = collected at arrival), paid by a 30 € mid-stay note.
function stay({ wood = true, insuranceAtArrival = false } = {}) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte Test')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Test')").run();
  db.prepare("INSERT INTO options (id, title, price, priceType, isCancellationInsurance) VALUES (5, 'Assurance annulation', 0, 'per_stay', 1)").run();
  db.prepare("INSERT INTO options (id, title, price, priceType) VALUES (6, 'Bois', 30, 'per_stay')").run();
  db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, finalPrice, totalPrice, touristTaxTotal, depositAmount, depositPaid, depositPaidDate,
      balanceAmount, balancePaid, balancePaidDate, midStaySettledNotes)
    VALUES (10, 'reservation', 1, 1, ?, ?, 'direct', 95, 95, 0, 30, 1, ?, 35, 1, ?, ?)`)
    .run(day(-2), day(3), day(-40), day(-10), JSON.stringify(wood ? [{ id: 1, total: 30, paidDate: day(-1), lines: [] }] : []));
  const line = (optionId, total, inComplement, split) => db.prepare(`INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement, insurancePremiumCents, insuranceMarginVatRate)
    VALUES (10, ?, 1, ?, 1, 'per_stay', ?, 0, ?, ?, ?)`).run(optionId, total, total, inComplement, split ? 5000 : null, split ? 20 : null);
  line(5, 65, insuranceAtArrival ? 1 : 0, true);
  if (wood) line(6, 30, 1, false);
  return db;
}

const saleLines = ({ wood = true, insuranceAt = 'plan' } = {}) => [
  { kind: 'option', vatClass: 'options', totalCents: 6500, insurancePremiumCents: 5000, insuranceMarginVatRate: 20, collectAt: insuranceAt },
  ...(wood ? [{ kind: 'option', vatClass: 'options', totalCents: 3000, collectAt: 'arrival' }] : []),
];
const journalOf = (kind, cents, lines) => {
  const cut = cutReceipt({ kind, encaissementTtc: cents / 100, taxTtc: 0, fraction: 1, buckets: [{ name: 'options', ht: cents / 100, vat: 0, ratePercent: 10 }], commission: null }, { regime: REGIME, saleLines: lines });
  const ttc = (name, rate) => cut.buckets.filter((b) => b.name === name && b.ratePercent === rate).reduce((sum, b) => sum + Math.round((b.ht + b.vat) * 100), 0);
  return { premiumCents: ttc('insurancePremium', 0), marginCents: ttc('options', 20), otherCents: ttc('options', 10) };
};

test('rule 36 — the mid-stay note of a stay insured by the plan takes no premium (invoice and journal)', () => {
  const payments = paidPaymentsOf(10, stay());
  const note = payments.find((p) => p.ledgerKey === 'note-1');
  assert.equal(note.insurance, undefined, 'the note carries no insurance share');
  assert.deepEqual(journalOf('midStayComplement', 3000, saleLines()), { premiumCents: 0, marginCents: 0, otherCents: 3000 });
});

test('rule 36 — the plan\'s receipts carry the whole premium: acompte + solde = 50 € and 15 €, whatever is sold at arrival', () => {
  const plan = paidPaymentsOf(10, stay()).filter((p) => ['deposit', 'balance'].includes(p.ledgerKey));
  assert.equal(plan.length, 2);
  assert.equal(plan.reduce((sum, p) => sum + p.insurance.premiumCents, 0), 5000);
  assert.equal(plan.reduce((sum, p) => sum + p.insurance.marginCents, 0), 1500);
  const books = [journalOf('deposit', 3000, saleLines()), journalOf('balance', 3500, saleLines())];
  assert.equal(books.reduce((sum, b) => sum + b.premiumCents, 0), 5000);
  assert.equal(books.reduce((sum, b) => sum + b.marginCents, 0), 1500);
  plan.forEach((p, i) => assert.deepEqual([p.insurance.premiumCents, p.insurance.marginCents], [books[i].premiumCents, books[i].marginCents]));
});

test('rule 36 — a frozen line without a moment is the plan\'s (a row frozen before the moment was recorded)', () => {
  const lines = saleLines().map(({ collectAt, ...rest }) => rest).filter((line) => line.insurancePremiumCents != null);
  assert.deepEqual(journalOf('balance', 6500, lines), { premiumCents: 5000, marginCents: 1500, otherCents: 0 });
});

test('rule 36 — an insurance line collected at arrival is taken by the complement, not by the plan', () => {
  const db = stay({ wood: false, insuranceAtArrival: true });
  const [deposit] = paidPaymentsOf(10, db);
  assert.equal(deposit.insurance, undefined);
  const complement = journalOf('complement', 6500, saleLines({ wood: false, insuranceAt: 'arrival' }));
  assert.deepEqual([complement.premiumCents, complement.marginCents], [5000, 1500]);
});

test('rule 36 — a stay without a split freezes the same bytes as before (no moment on its lines)', () => {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'G')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'C', 'T')").run();
  db.prepare("INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, finalPrice) VALUES (10, 'reservation', 1, 1, ?, ?, 'direct', 100)").run(day(10), day(13));
  const plain = [{ ref: 'accommodation', kind: 'accommodation', vatClass: 'accommodation', totalCents: 7000, collectAt: 'plan' }, { ref: 'reservation_options:1', kind: 'option', vatClass: 'options', totalCents: 3000, collectAt: 'arrival' }];
  freezeStay(db, { id: 10, readsSaleLines: 1 }, [day(-1)], { today: day(0), linesOf: () => plain });
  const [row] = db.prepare('SELECT linesJson FROM receipt_line_splits WHERE reservationId = 10').all();
  assert.equal(row.linesJson, JSON.stringify([
    { ref: 'accommodation', kind: 'accommodation', vatClass: 'accommodation', totalCents: 7000 },
    { ref: 'reservation_options:1', kind: 'option', vatClass: 'options', totalCents: 3000 },
  ]));
  const insured = [...plain, { ref: 'reservation_options:2', kind: 'option', vatClass: 'options', totalCents: 6500, collectAt: 'plan', insurancePremiumCents: 5000, insuranceMarginVatRate: 20 }];
  db.prepare('DELETE FROM receipt_line_splits').run();
  freezeStay(db, { id: 10, readsSaleLines: 1 }, [day(-1)], { today: day(0), linesOf: () => insured });
  const frozen = JSON.parse(db.prepare('SELECT linesJson FROM receipt_line_splits WHERE reservationId = 10').get().linesJson);
  assert.deepEqual(frozen.map((line) => line.collectAt), ['plan', 'arrival', 'plan']);
});

test('rule 36 — a stay without a split line cuts and invoices exactly as before, whatever the moments', () => {
  const lines = [{ kind: 'option', vatClass: 'options', totalCents: 6500, collectAt: 'plan' }, { kind: 'option', vatClass: 'drinks', totalCents: 3000, collectAt: 'arrival' }];
  const withMoments = cutReceipt({ kind: 'balance', encaissementTtc: 95, taxTtc: 0, fraction: 1, buckets: [{ name: 'options', ht: 95, vat: 0, ratePercent: 10 }], commission: null }, { regime: REGIME, saleLines: lines });
  const without = cutReceipt({ kind: 'balance', encaissementTtc: 95, taxTtc: 0, fraction: 1, buckets: [{ name: 'options', ht: 95, vat: 0, ratePercent: 10 }], commission: null }, { regime: REGIME, saleLines: lines.map(({ collectAt, ...rest }) => rest) });
  assert.deepEqual(withMoments, without);
});
