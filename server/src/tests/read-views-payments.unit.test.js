/**
 * the owner-read-views spec rule 17 item 7 — the payments domain publishes its views; a join through them keeps the plan it has on the
 * tables, the lower domains read the payment tables through ports the owner answers, and nothing outside the payments names one of its
 * tables in a literal FROM or JOIN (the plugins read the views).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/payments/models/readViews');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');
const foreignTables = require('../domains/settings/ports/foreignTables');
const clientPaymentLinks = require('../domains/clients/ports/paymentLinks');
const pricingPayments = require('../domains/pricing/ports/payments');
const reservationsPayments = require('../domains/reservations/ports/payments');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
const plan = (db, sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join('\n');

const WHOLE_TABLE = ['payment_links'];
const NARROW = {
  reservation_installments: ['id', 'reservationId', 'number', 'dueDate', 'amountCents', 'paid', 'paidDate', 'requestedAt', 'paidSplit'],
  payment_settlements: ['id', 'reservationId', 'paidDate', 'parts'],
  payment_tenders: ['settlementId', 'method', 'amountCents', 'internal', 'source'],
  vat_external_rates: ['vatClass', 'rate'],
};
const NO_VIEW = ['payment_allocations', 'payment_allocations_dirty'];

// owner-read-views rule 1
test('the payments publish one read view per table their readers use, none for the tables nobody outside reads', () => {
  assert.deepEqual(views.map((v) => v.name).sort(), [...WHOLE_TABLE, ...Object.keys(NARROW)].map((t) => `read_${t}`).sort());
  for (const table of NO_VIEW) assert.ok(!views.some((v) => v.name === `read_${table}`), table);
});

// owner-read-views rule 3: the whole link row reaches the quote fiche, the ledger and the reconciliation (`SELECT *`, `l.*`).
test('the payment link carries every column of its table; the narrow views carry the columns their readers name', () => {
  const db = freshDb();
  assert.deepEqual(columnsOf(db, 'read_payment_links').sort(), columnsOf(db, 'payment_links').sort());
  for (const [table, columns] of Object.entries(NARROW)) {
    assert.deepEqual(columnsOf(db, `read_${table}`), columns, table);
    for (const column of columns) assert.ok(columnsOf(db, table).includes(column), `${table}.${column}`);
  }
});

// owner-read-views rule 9
test('an installment or a link joined to its stay through the views has the plan of the join on the tables', () => {
  const db = freshDb();
  const statements = [
    `SELECT i.id FROM read_reservation_installments i JOIN read_reservations r ON r.id = i.reservationId
      WHERE i.paid = 0 AND i.requestedAt IS NULL AND i.dueDate <= date('2027-01-01') AND r.kind = 'reservation'`, // date-literal-ok: a plan, no row compared with today
    `SELECT s.reservationId, SUM(t.amountCents) FROM read_payment_tenders t JOIN read_payment_settlements s ON s.id = t.settlementId
      WHERE t.method = 'prepaid' GROUP BY s.reservationId`,
    `SELECT l.id FROM read_payment_links l JOIN read_reservations r ON r.id = l.reservationId WHERE l.status = 'open' ORDER BY r.startDate`,
  ];
  for (const onViews of statements) {
    const viewPlan = plan(db, onViews);
    assert.ok(!/CO-ROUTINE|MATERIALIZE/.test(viewPlan), viewPlan);
    const onTables = onViews.replace(/read_(reservation_installments|payment_tenders|payment_settlements|payment_links|reservations)/g, '$1');
    assert.equal(normalisePlan(viewPlan, onViews), normalisePlan(plan(db, onTables), onTables), onViews);
  }
});

// owner-read-views rule 9a: the correlated EXISTS the rewrite met sit in an OR chain or a NOT EXISTS, which SQLite never turns into a semi-join.
test('the EXISTS over an installment or a link kept through the views have the plan they have on the tables', () => {
  const db = freshDb();
  const statements = [
    `SELECT r.id FROM reservations r WHERE r.depositPaid = 1 OR EXISTS (SELECT 1 FROM read_reservation_installments i WHERE i.reservationId = r.id AND i.paid = 1)`,
    `SELECT r.id FROM reservations r WHERE r.kind = 'devis' AND NOT EXISTS (SELECT 1 FROM read_payment_links l WHERE l.reservationId = r.id AND l.status = 'open')`,
  ];
  for (const onViews of statements) {
    const onTables = onViews.replace(/read_(reservation_installments|payment_links)/g, '$1');
    assert.equal(normalisePlan(plan(db, onViews), onViews), normalisePlan(plan(db, onTables), onTables), onViews);
  }
});

function seedStay(db) {
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: the stay is only read back, no rule compares it with today
  return db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation')").run(client, property).lastInsertRowid;
}

test('a link, an installment and a settlement written to the tables are read back through the views', () => {
  const db = freshDb();
  const stay = seedStay(db);
  db.prepare("INSERT INTO payment_links (reservationId, type, status, amountCents) VALUES (?, 'deposit', 'open', 100)").run(stay);
  db.prepare("INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid) VALUES (?, 1, '2027-01-01', 5000, 1)").run(stay); // date-literal-ok: only read back
  const settlement = db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents) VALUES (?, 'bucket', 'balance', '2027-01-05', 700)").run(stay).lastInsertRowid; // date-literal-ok: only read back
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents) VALUES (?, 0, 'card', 700)").run(settlement);
  db.prepare("INSERT INTO vat_external_rates (vatClass, rate) VALUES ('catering', 10)").run();
  assert.equal(db.prepare('SELECT status FROM read_payment_links WHERE reservationId = ?').get(stay).status, 'open');
  assert.equal(db.prepare('SELECT amountCents FROM read_reservation_installments WHERE reservationId = ?').get(stay).amountCents, 5000);
  assert.equal(db.prepare('SELECT method FROM read_payment_tenders WHERE settlementId = ?').get(settlement).method, 'card');
  assert.equal(db.prepare('SELECT rate FROM read_vat_external_rates WHERE vatClass = ?').get('catering').rate, 10);
});

test('the settings count the payment links through the foreignTables port, the owner answering', () => {
  const db = freshDb();
  const stay = seedStay(db);
  db.prepare("INSERT INTO payment_links (reservationId, type, status, amountCents) VALUES (?, 'deposit', 'open', 100)").run(stay);
  db.prepare("INSERT INTO payment_links (reservationId, type, status, amountCents, remoteCancelPendingAt) VALUES (?, 'deposit', 'cancelled', 100, 'now')").run(stay);
  db.prepare("INSERT INTO payment_links (reservationId, type, status, amountCents, cancelReason, lastLookAt) VALUES (?, 'balance', 'cancelled', 100, 'dates-taken', 'now')").run(stay);
  assert.equal(foreignTables.countOpenPaymentLinks(db), 1);
  assert.equal(foreignTables.countRemoteCancelPending(db), 1);
  assert.equal(foreignTables.countPendingLastLooks(db), 1);
});

test('the clients read the paid links and installments through the paymentLinks port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  assert.equal(clientPaymentLinks.findPaymentLinksPaid(db, '?', [stay]), undefined);
  assert.equal(clientPaymentLinks.findPaidInstallments(db, '?', [stay]), undefined);
  db.prepare("INSERT INTO payment_links (reservationId, type, status, amountCents) VALUES (?, 'deposit', 'paid', 100)").run(stay);
  db.prepare("INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid) VALUES (?, 1, '2027-01-01', 5000, 1)").run(stay); // date-literal-ok: only read back
  assert.ok(clientPaymentLinks.findPaymentLinksPaid(db, '?', [stay]));
  assert.ok(clientPaymentLinks.findPaidInstallments(db, '?', [stay]));
});

test('the pricing reads the installments, settlements and tenders of a stay through its payments port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  db.prepare("INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidSplit) VALUES (?, 1, '2027-01-01', 5000, 1, '{}')").run(stay); // date-literal-ok: only read back
  const settlement = db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents) VALUES (?, 'bucket', 'balance', '2027-01-05', 700)").run(stay).lastInsertRowid; // date-literal-ok: only read back
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents, internal) VALUES (?, 0, 'cash', 700, 1)").run(settlement);
  assert.equal(pricingPayments.installmentPaidRows(db, stay)[0].paidSplit, '{}');
  assert.equal(pricingPayments.installmentPlanOf(db, stay).length, 1);
  assert.equal(pricingPayments.settlementReceipts(db, stay)[0].receivedCents, 700);
  assert.ok(pricingPayments.hasInternalTender(db, stay));
  assert.equal(pricingPayments.soldeTendersOf(db, stay)[0].method, 'cash');
  assert.equal(pricingPayments.settlementsOf(db, stay)[0].targetKey, 'balance');
});

test('the reservations read the links, allocations, settlements and the payment deadline candidates through their payments port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  db.prepare("INSERT INTO payment_links (reservationId, type, status, amountCents) VALUES (?, 'deposit', 'open', 100)").run(stay);
  db.prepare("INSERT INTO payment_links (reservationId, type, status, amountCents, cancelReason) VALUES (?, 'balance', 'cancelled', 100, 'dates-taken')").run(stay);
  db.prepare("INSERT INTO payment_allocations (paymentRef, documentRef, lineRef, amountCents, kind, at) VALUES ('p1', ?, 'accommodation', 900, 'payment', '2027-01-05')").run(`reservation:${stay}`); // date-literal-ok: only read back
  db.prepare("INSERT INTO vat_external_rates (vatClass, rate) VALUES ('catering', 10)").run();
  assert.equal(reservationsPayments.listOpenDepositLinksOfStay(db, stay).length, 1);
  assert.equal(reservationsPayments.listOpenInstallmentDepositLinks(db, stay).length, 0);
  assert.equal(reservationsPayments.listPaymentLinksByCancelReasonAndReservationId(db, 'dates-taken', stay, null).length, 1);
  assert.equal(reservationsPayments.listPaymentAllocationsByDocumentRef(db, `reservation:${stay}`)[0].amountCents, 900);
  assert.equal(reservationsPayments.listPaymentAllocationsByDocumentRefAndLineRef(db, `reservation:${stay}`)[0].cents, 900);
  assert.equal(reservationsPayments.listVatExternalRates(db)[0].vatClass, 'catering');
  assert.deepEqual(reservationsPayments.listInstallmentPaidSplitRows(db, stay), []);
  assert.deepEqual(reservationsPayments.listPaymentSettlementMethodsByReservationId(db, stay), []);
  require('../domains/catalogue/utils/platformNameFormat').registerDirectChannelSql(db);
  assert.deepEqual(reservationsPayments.listPaymentDeadlineCandidates(db, '2027-01-01'), []); // date-literal-ok: a day with no candidate
  const terms = reservationsPayments.paymentMoneyTerms({ installments: true, links: false }, 'r');
  assert.match(terms.installments, /FROM reservation_installments i WHERE i\.reservationId = r\.id AND i\.paid = 1/);
  assert.equal(terms.links, '');
});

test('nothing outside the payments names a payments table in a literal FROM or JOIN (docs:check also catches dynamic names)', () => {
  const root = path.join(__dirname, '..');
  const tables = [...WHOLE_TABLE, ...Object.keys(NARROW), ...NO_VIEW].join('|');
  const pattern = new RegExp(`\\b(FROM|JOIN)\\s+(${tables})\\b`);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', '__tests__', 'payments'].includes(entry.name)) walk(file);
      } else if (entry.name.endsWith('.js') && pattern.test(fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  walk(path.join(root, 'plugins'));
  // The pricing keeps the refunds' SQL fragments of the register in `utils`; they read finance tables, not payments tables.
  assert.deepEqual(offenders.filter((f) => !f.endsWith('reservations/utils/stayMoney.js')), []);
});
