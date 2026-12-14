// specs/payments/quote-full-or-installments.md rule 16 — a full transfer on a converted stay that keeps an acompte settles both rows (deposit then balance), split on the stored amounts,
// like the paid « full » link. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, credit, build, reset, row, dayAt } = require('./reconciliationFixture');
const devisModel = require('../../../domains/devis/models/devisModel');

db.prepare("INSERT OR IGNORE INTO pricing_rules (propertyId, label, pricePerNight) VALUES (1, 'Standard', 100)").run();
const settle = () => db.prepare('UPDATE app_settings SET directDepositEnabled = 1, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

test.beforeEach(() => {
  reset();
  settle();
  db.prepare('UPDATE properties SET depositEnabled = 1, depositPercent = 30 WHERE id = 1').run();
  ['reservation_installments', 'payment_links', 'devis_payment_events', 'reservation_nights'].forEach((t) => { try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* table absent */ } });
  db.prepare('DELETE FROM reservations').run();
});

test('rule 16 — the full credit is linked to the deposit and the balance, split on the stored amounts, both marked paid', async () => {
  const created = devisModel.create({
    propertyId: 1, clientId: 1, startDate: dayAt(170), endDate: dayAt(173), checkInTime: '16:00', checkOutTime: '10:00', platform: 'direct',
    adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0, options: [], selectedOptions: [], customPrice: '', discountPercent: 0,
  });
  const snapshot = devisModel.recordOfferSnapshot(created.data.id);
  const total = Math.round(snapshot.total * 100);
  const number = db.prepare('SELECT devisNumber FROM reservations WHERE id = ?').get(created.data.id).devisNumber;
  const { controller, transactions } = build();
  transactions.upsertMany([credit('t1', total, { settledAt: `${dayAt(-11)}T09:00:00.000Z`, counterpartyName: 'M. DUPONT', label: `${number} INTEGRAL` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = db.prepare('SELECT convertedReservationId AS id FROM reservations WHERE id = ?').get(created.data.id).id;
  assert.ok(stay, 'converted');
  const stayRow = row(stay);
  assert.ok(Number(stayRow.depositAmount) > 0, 'the stay keeps its acompte');
  const lines = db.prepare('SELECT ledgerKey, amountCents FROM bank_reconciliation_lines WHERE reservationId = ? ORDER BY ledgerKey').all(stay);
  assert.deepEqual(lines.map((l) => l.ledgerKey), ['balance', 'deposit']);
  assert.equal(lines.reduce((t, l) => t + l.amountCents, 0), total);
  assert.equal(lines.find((l) => l.ledgerKey === 'deposit').amountCents, Math.round(Number(stayRow.depositAmount) * 100));
  assert.equal(stayRow.depositPaid, 1);
  assert.equal(stayRow.balancePaid, 1);
});
