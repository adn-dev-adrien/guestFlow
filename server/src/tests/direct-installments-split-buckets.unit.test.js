// specs/payments/direct-installments.md rules 47, 59, 60, 61, 66 — the plan's money is booked on the buckets the plan covers: what the
// acompte beside it already booked is left out of its base, and the closed plan's rest books pro rata of that same base (loop r1 C5).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const fs = require('node:fs');
const path = require('node:path');

const { localIsoDate } = require('../shared/localDate');
const { recordInstallmentPayment } = require('../domains/payments/utils/installmentPayment');
const { stampComplementPaidSplit } = require('../domains/reservations/utils/complementPaidSplit');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const { create: createAccountingModel } = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));
const { entryToStructured } = optionalPlugin(() => require('../plugins/accounting-export/accountingExport'));
const NEEDS_BOOKS = { skip: skipWithout(['accounting-export']) };

const TODAY = localIsoDate(new Date());
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localIsoDate(d); };

function stayDb({ deposit }) {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  require('../domains/pricing/models/pricingLinesMigration').runPricingLinesMigration(db);
  require('../migrations/installmentsMigration').migrateInstallmentsSchema(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'G')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'A', 'B')").run();
  db.prepare("INSERT INTO options (id, title, price, priceType) VALUES (1, 'Dîner', 200, 'fixed')").run();
  db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, finalPrice, totalPrice, touristTaxTotal,
      depositAmount, depositPaid, depositPaidDate, accommodationAcompteContribTtc, touristTaxAcompteContribTtc)
    VALUES (10, 'reservation', 1, 1, ?, ?, 'direct', 1200, 1200, 0, ?, ?, ?, ?, ?)`)
    .run(inDays(-1), inDays(6), deposit ? 300 : 0, deposit ? 1 : 0, deposit ? TODAY : null, deposit ? 300 : null, deposit ? 0 : null);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, totalPrice, acompteContribTtc) VALUES (10, 1, 1, 200, ?)')
    .run(deposit ? 0 : null);
  return db;
}

function netByAccount(db) {
  const [y, mo] = TODAY.split('-').map(Number);
  const net = {};
  for (const entry of createAccountingModel(db).encaissementsByMonth({ month: mo, year: y })) {
    for (const line of entryToStructured(entry).lines) {
      net[line.compte] = Math.round(((net[line.compte] || 0) + Number(line.debit || 0) - Number(line.credit || 0)) * 100) / 100;
    }
  }
  return net;
}

test('rule 61 — an acompte collected before the dinner was added: the plan books the dinner, not the acompte\'s accommodation again', NEEDS_BOOKS, () => {
  const db = stayDb({ deposit: true });
  const model = require('../domains/payments/models/installmentsModel').buildModel(db);
  const plan = model.replacePlan(10, [1, 2, 3].map((n) => ({ number: n, dueDate: inDays(n * 10), amountCents: 30000 })), 90000);
  for (const installment of plan) recordInstallmentPayment({ db }, { installmentId: installment.id, paidDate: TODAY, method: 'transfer' });
  const net = netByAccount(db);
  // 1 000 € accommodation + 200 € dinner, VAT 10 % : -909,09 / -181,82 HT
  assert.ok(Math.abs(net['70600000'] + 909.09) <= 0.02, `accommodation ${net['70600000']}`);
  assert.ok(Math.abs(net['70600010'] + 181.82) <= 0.02, `options ${net['70600010']}`);
});

test('rule 61 — a closed plan\'s rest books pro rata of the stay buckets, not all on the accommodation', NEEDS_BOOKS, () => {
  const db = stayDb({ deposit: false });
  const model = require('../domains/payments/models/installmentsModel').buildModel(db);
  const plan = model.replacePlan(10, [{ number: 1, dueDate: inDays(-20), amountCents: 30000 }, { number: 2, dueDate: inDays(-10), amountCents: 30000 }], 120000);
  db.prepare('UPDATE reservation_installments SET amountEdited = 1').run();
  for (const installment of plan) recordInstallmentPayment({ db }, { installmentId: installment.id, paidDate: TODAY, method: 'transfer' });
  db.prepare('UPDATE reservations SET complementAmount = 600, complementPaid = 1, complementPaidDate = ? WHERE id = 10').run(TODAY);
  stampComplementPaidSplit(db, 10);
  const net = netByAccount(db);
  assert.ok(Math.abs(net['70600000'] + 909.09) <= 0.02, `accommodation ${net['70600000']}`);
  assert.ok(Math.abs(net['70600010'] + 181.82) <= 0.02, `options ${net['70600010']}`);
});

test('rule 61 — the rest split names the dinner line it books, so a later refund has a credit to reverse', NEEDS_BOOKS, () => {
  const db = stayDb({ deposit: false });
  const model = require('../domains/payments/models/installmentsModel').buildModel(db);
  const plan = model.replacePlan(10, [{ number: 1, dueDate: inDays(-20), amountCents: 30000 }, { number: 2, dueDate: inDays(-10), amountCents: 30000 }], 120000);
  db.prepare('UPDATE reservation_installments SET amountEdited = 1').run();
  for (const installment of plan) recordInstallmentPayment({ db }, { installmentId: installment.id, paidDate: TODAY, method: 'transfer' });
  db.prepare('UPDATE reservations SET complementAmount = 600, complementPaid = 1, complementPaidDate = ? WHERE id = 10').run(TODAY);
  stampComplementPaidSplit(db, 10);
  const split = JSON.parse(db.prepare('SELECT complementPaidSplit FROM reservations WHERE id = 10').get().complementPaidSplit);
  assert.equal(split.optionsCents, 10000, 'the rest carries its share of the dinner');
  assert.equal(split.lines.reduce((sum, line) => sum + line.cents, 0), split.optionsCents + split.resourcesCents, 'the split names every line it books');
});

// A plan of 2 × 500 on a 1 000 € stay, paid; a 200 € dinner is added afterwards and the 200 € it brings rides the arrival complement.
function dinnerAddedAfterPlan({ pinned }) {
  const db = stayDb({ deposit: false });
  db.prepare('DELETE FROM reservation_options').run();
  db.prepare('UPDATE reservations SET finalPrice = 1000, totalPrice = 1000 WHERE id = 10').run();
  const model = require('../domains/payments/models/installmentsModel').buildModel(db);
  const plan = model.replacePlan(10, [1, 2].map((n) => ({ number: n, dueDate: inDays(n), amountCents: 50000 })), 100000);
  if (pinned) plan.forEach((p) => model.updateRow(p.id, { amountEdited: 1 }));
  for (const installment of plan) recordInstallmentPayment({ db }, { installmentId: installment.id, paidDate: TODAY, method: 'transfer' });
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, totalPrice) VALUES (10, 1, 1, 200)').run();
  db.prepare('UPDATE reservations SET finalPrice = 1200, totalPrice = 1200 WHERE id = 10').run();
  model.setTarget(10, 120000);
  db.prepare('UPDATE reservations SET complementAmount = 200, complementPaid = 1, complementPaidDate = ? WHERE id = 10').run(TODAY);
  stampComplementPaidSplit(db, 10);
  return db;
}

for (const pinned of [false, true]) {
  test(`rule 66 — a dinner added after a fully paid ${pinned ? 'closed' : 'open'} plan: the rise books on the dinner, not pro rata of the plan base`, NEEDS_BOOKS, () => {
    const db = dinnerAddedAfterPlan({ pinned });
    const split = JSON.parse(db.prepare('SELECT complementPaidSplit FROM reservations WHERE id = 10').get().complementPaidSplit);
    assert.equal(split.optionsCents, 20000);
    assert.equal(split.accommodationCents, 0);
    const net = netByAccount(db);
    assert.ok(Math.abs(net['70600000'] + 909.09) <= 0.02, `accommodation ${net['70600000']}`);
    assert.ok(Math.abs(net['70600010'] + 181.82) <= 0.02, `options ${net['70600010']}`);
  });
}

test('rule 66 — the dinner refunded afterwards leaves every 706 account at or below zero (revenue never negative)', NEEDS_BOOKS, () => {
  const db = dinnerAddedAfterPlan({ pinned: true });
  const { createController } = require('../domains/finance/controllers/refundsController');
  const controller = createController({
    refundsModel: require('../domains/finance/models/refundsModel').createModel(db),
    reservationsModel: require('../domains/reservations/models/reservationsModel').create(db),
    vatRateOf: () => 10,
    storedOverpaymentTtc: () => 0,
  });
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  controller.create({ params: { id: '10' }, body: { refundDate: TODAY, method: 'transfer', lines: [{ key: 'opt:1', amountTtc: 200 }] } }, res);
  assert.equal(res.statusCode, 201);
  const [year, month] = TODAY.split('-').map(Number);
  const model = createAccountingModel(db);
  const net = {};
  for (const entry of [...model.encaissementsByMonth({ month, year }), ...model.refundsByMonth({ month, year })]) {
    for (const line of entryToStructured(entry).lines) net[line.compte] = Math.round(((net[line.compte] || 0) + Number(line.debit || 0) - Number(line.credit || 0)) * 100) / 100;
  }
  for (const [account, amount] of Object.entries(net)) if (account.startsWith('706')) assert.ok(amount <= 0.02, `${account} ${amount}`);
  assert.ok(Math.abs(net['70600010']) <= 0.02, 'the dinner is given back to the cent');
});
