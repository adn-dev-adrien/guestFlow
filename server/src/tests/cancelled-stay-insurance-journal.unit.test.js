/**
 * specs/payments/cancellation-insurance.md rule 38 (loop dec3 r3) — a cancelled insured stay refunded in full on everything but the insurance: the premium stays on the third-party account
 * (owed to the insurer) and the margin stays revenue, no avoir is written for them; every other account is back to 0. Fictional data only.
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

const NEEDS_PLAN = { skip: skipWithout(['accounting-export']) };
const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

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

test('rule 38 — everything but the insurance refunded: the premium and the margin legs are untouched, every other account is back to 0', NEEDS_PLAN, () => {
  const { accounting, refund, sales, net } = ledger();
  const before = net(sales());
  refund([ACCOMMODATION]);
  const left = net([...sales(), ...accounting.refundsByMonth({ month: 8, year: 2026 })]);
  assert.equal(left['46720000'], before['46720000'], 'the premium stays on the third-party account');
  assert.equal(left['70600010'], before['70600010'], 'the margin stays revenue');
  assert.equal(left['70600000'], undefined, 'the accommodation is back to 0');
  assert.equal(left['44571100'], undefined, 'the accommodation VAT is back to 0');
  assert.equal(left['44571200'], 250, 'the margin VAT (2,50 EUR) stays');
  assert.equal(left.CDURAND, -6500, 'the client account holds the kept insurance, to the cent');
});
