/**
 * specs/payments/cancellation-insurance.md rule 36 — the insurance share of a payment's options (the invoices' cut) takes the stay discount off the other options, never off the
 * insurance line, and agrees to the cent with the journal's receipt cut. Fictional data only.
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
const { refreshReadViews } = require('../db/readViews');
const { addDaysToIsoDate } = require('../shared/dateDays');
const { todayIso } = require('../shared/localDate');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
const day = (n) => addDaysToIsoDate(todayIso(), n);

// A stay of options only: 100 € cleaning + 50 € insurance (premium 40 €, margin VAT 20 %), a 10 € stay discount on the options; due 140 €, split deposit / balance.
function stay({ deposit, balance, depositPaid = 1, balancePaid = 1 }) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte Test')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Test')").run();
  db.prepare("INSERT INTO options (id, title, price, priceType, isCancellationInsurance) VALUES (5, 'Assurance annulation', 0, 'per_stay', 1)").run();
  db.prepare("INSERT INTO options (id, title, price, priceType) VALUES (6, 'Ménage', 100, 'per_stay')").run();
  db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, finalPrice, totalPrice, touristTaxTotal, depositAmount, depositPaid, depositPaidDate,
      balanceAmount, balancePaid, balancePaidDate, stayDiscountAmount, stayDiscountShares)
    VALUES (10, 'reservation', 1, 1, ?, ?, 'direct', 140, 150, 0, ?, ?, ?, ?, ?, ?, 10, '{"accommodation":0,"options":10,"resources":0}')`)
    .run(day(60), day(63), deposit, depositPaid, day(-5), balance, balancePaid, day(-1));
  const line = (optionId, total, extra = '') => db.prepare(`INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement${extra ? ', insurancePremiumCents, insuranceMarginVatRate' : ''})
    VALUES (10, ?, 1, ?, 1, 'per_stay', ?, 0, 0${extra ? ', 4000, 20' : ''})`).run(optionId, total, total);
  line(6, 100);
  line(5, 50, 'split');
  return db;
}

const REGIME = { regime: 'subject', rate: 10 };
const lines = [
  { kind: 'option', vatClass: 'options', totalCents: 10000 },
  { kind: 'option', vatClass: 'options', totalCents: 5000, insurancePremiumCents: 4000, insuranceMarginVatRate: 20 },
  { kind: 'stayDiscount', vatClass: null, totalCents: -1000, optionsShareCents: 1000 },
];
const journalOf = (paymentCents) => {
  const cut = cutReceipt({ kind: 'balance', encaissementTtc: paymentCents / 100, taxTtc: 0, fraction: 1, buckets: [{ name: 'options', ht: paymentCents / 100, vat: 0, ratePercent: 10 }], commission: null }, { regime: REGIME, saleLines: lines });
  const ttc = (name, rate) => { const b = cut.buckets.find((x) => x.name === name && x.ratePercent === rate); return b ? Math.round((b.ht + b.vat) * 100) : 0; };
  return { premiumCents: ttc('insurancePremium', 0), marginCents: ttc('options', 20) };
};

test('rule 36 — fully paid: the invoice share of the insurance is 50 € (40 + 10), as the journal books it', () => {
  const [payment] = paidPaymentsOf(10, stay({ deposit: 0, balance: 140, depositPaid: 0 }));
  assert.equal(payment.split.optionsCents, 14000);
  assert.deepEqual([payment.insurance.premiumCents, payment.insurance.marginCents], [4000, 1000]);
  assert.deepEqual([payment.insurance.premiumCents, payment.insurance.marginCents], Object.values(journalOf(14000)));
});

test('rule 36 — a payment of 70 € of 140 €: shares add up to the payment, invoice and journal equal to the cent', () => {
  const payments = paidPaymentsOf(10, stay({ deposit: 70, balance: 70 }));
  assert.equal(payments.length, 2);
  for (const payment of payments) {
    assert.equal(payment.split.optionsCents, 7000);
    assert.deepEqual([payment.insurance.premiumCents, payment.insurance.marginCents], [2000, 500]);
    assert.deepEqual([payment.insurance.premiumCents, payment.insurance.marginCents], Object.values(journalOf(7000)));
  }
});
