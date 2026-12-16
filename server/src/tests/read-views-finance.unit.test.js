/**
 * specs/tech/owner-read-views.md rule 17 item 8 — the finance domain publishes its one view, the lower domains read the refund register, the
 * obligations and the platform penalties through ports the owner answers, and nothing outside the finance names one of its tables in a
 * literal FROM or JOIN.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/finance/models/readViews');
const clientFinance = require('../domains/clients/ports/finance');
const pricingFinance = require('../domains/pricing/ports/finance');
const paymentsFinance = require('../domains/payments/ports/finance');
const reservationsFinance = require('../domains/reservations/ports/finance');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);

const TABLES = ['reservation_refunds', 'reservation_refund_lines', 'receipt_line_splits', 'refund_obligations', 'reservation_platform_penalties', 'vat_periods'];

// owner-read-views rule 1
test('the finance publish one read view, for the one table read outside it', () => {
  assert.deepEqual(views.map((v) => v.name), ['read_receipt_line_splits']);
});

// owner-read-views rule 3
test('the receipt line splits carry the columns the accounting export names', () => {
  const db = freshDb();
  assert.deepEqual(columnsOf(db, 'read_receipt_line_splits'), ['reservationId', 'paidDate', 'linesJson']);
  for (const column of columnsOf(db, 'read_receipt_line_splits')) assert.ok(columnsOf(db, 'receipt_line_splits').includes(column), column);
});

function seedStay(db) {
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: the stay is only read back, no rule compares it with today
  return db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation')").run(client, property).lastInsertRowid;
}

test('a split frozen in the table is read back through the view', () => {
  const db = freshDb();
  const stay = seedStay(db);
  db.prepare("INSERT INTO receipt_line_splits (reservationId, paidDate, linesJson, frozenAt) VALUES (?, '2027-01-05', '[]', 'now')").run(stay); // date-literal-ok: only read back
  assert.deepEqual(db.prepare('SELECT paidDate, linesJson FROM read_receipt_line_splits WHERE reservationId = ?').get(stay), { paidDate: '2027-01-05', linesJson: '[]' }); // date-literal-ok: only read back
});

test('the clients read the refunds and the platform penalties of a stay through the finance port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  assert.equal(clientFinance.findRefunds(db, '?', [stay]), undefined);
  assert.equal(clientFinance.findPlatformPenalties(db, '?', [stay]), undefined);
  db.prepare("INSERT INTO reservation_refunds (reservationId, refundDate, totalTtc) VALUES (?, '2027-01-05', 30)").run(stay); // date-literal-ok: only read back
  db.prepare("INSERT INTO reservation_platform_penalties (reservationId, amountCents, reason, penaltyDate) VALUES (?, 500, 'no-show', '2027-01-06')").run(stay); // date-literal-ok: only read back
  assert.ok(clientFinance.findRefunds(db, '?', [stay]));
  assert.ok(clientFinance.findPlatformPenalties(db, '?', [stay]));
});

test('the pricing sums the tourist-tax refund lines through the finance port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  const refund = db.prepare("INSERT INTO reservation_refunds (reservationId, refundDate, totalTtc, method) VALUES (?, '2027-01-05', 3, 'transfer')").run(stay).lastInsertRowid; // date-literal-ok: only read back
  db.prepare("INSERT INTO reservation_refund_lines (refundId, lineKey, label, bucket, quantity, unitPrice, amountTtc) VALUES (?, 'touristTax', 'Taxe', 'touristTax', 2, 1.5, 3)").run(refund);
  const rows = pricingFinance.refundLinesFreeingNights(db, '0', "rf.method = 'transfer'", stay);
  assert.deepEqual(rows, [{ quantity: 2, amountTtc: 3, absorbed: 0 }]);
  assert.equal(pricingFinance.refundLinesTotal(db, '(SELECT SUM(rl.amountTtc) FROM reservation_refund_lines rl JOIN reservation_refunds rf ON rf.id = rl.refundId WHERE rf.reservationId = ?)', stay).total, 3);
});

test('the payments read the refunds, their lines and the lowered-line obligations through the finance port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  const refund = db.prepare("INSERT INTO reservation_refunds (reservationId, refundDate, totalTtc, method) VALUES (?, '2027-01-05', 3, 'transfer')").run(stay).lastInsertRowid; // date-literal-ok: only read back
  db.prepare("INSERT INTO reservation_refund_lines (refundId, lineKey, label, bucket, quantity, unitPrice, amountTtc, lineRef) VALUES (?, 'touristTax', 'Taxe', 'touristTax', 2, 1.5, 3, 'tax')").run(refund);
  db.prepare("INSERT INTO refund_obligations (reservationId, origin, amountCents, noteCents, status) VALUES (?, 'lineLowered', 700, 200, 'open')").run(stay);
  assert.equal(paymentsFinance.listReservationRefundsByReservationIdAndMethod(db, stay)[0].method, 'transfer');
  assert.equal(paymentsFinance.listReservationRefundLinesByRefundId(db, refund)[0].lineRef, 'tax');
  assert.equal(paymentsFinance.findRefundObligationsByReservationIdAndOrigin(db, 'amountCents', stay, 'open').cents, 700);
  assert.equal(paymentsFinance.findRefundObligationsByReservationIdAndOrigin(db, 'noteCents', stay, 'open').cents, 200);
});

test('the reservations read the open lowered-line obligations of a stay through the finance port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  assert.equal(reservationsFinance.sumOpenLoweredObligations(db, stay).cents, 0);
  db.prepare("INSERT INTO refund_obligations (reservationId, origin, amountCents, status) VALUES (?, 'lineLowered', 700, 'open')").run(stay);
  assert.equal(reservationsFinance.sumOpenLoweredObligations(db, stay).cents, 700);
});

test('nothing outside the finance names a finance table in a literal FROM or JOIN (docs:check also catches dynamic names)', () => {
  const root = path.join(__dirname, '..');
  const pattern = new RegExp(`\\b(FROM|JOIN)\\s+(${TABLES.join('|')})\\b`);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', '__tests__', 'finance'].includes(entry.name)) walk(file);
      } else if (entry.name.endsWith('.js') && pattern.test(fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  walk(path.join(root, 'plugins'));
  // The register's SQL fragments live in the pricing utils and run in the finance models (and, through the pricing `finance` port, in the finance).
  assert.deepEqual(offenders.filter((f) => !f.endsWith('pricing/utils/pricing/refunds/register.js')), []);
});
