// specs/payments/quote-full-or-installments.md rule 19 — a credit that carries the number of a devis that no longer exists is not lost: the home row
// « Virement à rattacher à un devis » shows it with the reason « Le devis n'existe plus », never confirmable. A paid link of a stale offer waits there too.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, credit, build, reset, dayAt } = require('./reconciliationFixture');
const devisModel = require('../../../domains/devis/models/devisModel');
const quoteTransfers = require('../../../domains/pricing/utils/quoteTransferMatching');
const { transfersCard } = require('../../../domains/devis/utils/devisPaymentsHome');

db.prepare("INSERT OR IGNORE INTO pricing_rules (propertyId, label, pricePerNight) VALUES (1, 'Standard', 100)").run();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

function clean() {
  ['reservation_installments', 'payment_links', 'devis_payment_events', 'reservation_nights'].forEach((t) => { try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* table absent */ } });
  db.prepare('DELETE FROM reservations').run();
}
test.beforeEach(() => { reset(); clean(); });

function sentDevis() {
  const created = devisModel.create({
    propertyId: 1, clientId: 1, startDate: dayAt(160), endDate: dayAt(163), checkInTime: '16:00', checkOutTime: '10:00', platform: 'direct',
    adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0, options: [], selectedOptions: [], customPrice: '', discountPercent: 0,
  });
  assert.ok(created.data, JSON.stringify(created));
  devisModel.recordOfferSnapshot(created.data.id);
  return { id: created.data.id, number: db.prepare('SELECT devisNumber FROM reservations WHERE id = ?').get(created.data.id).devisNumber };
}

test('rule 19 — decide(): the number of a devis no row holds any more is a proposal with the reason `deleted`, not confirmable', () => {
  const verdict = quoteTransfers.decide(db, { id: 'c1', amountCents: 123400, texts: ['ACME SARL', 'VIR 2019-03-007 ACOMPTE'] });
  assert.equal(verdict.kind, 'proposal');
  assert.equal(verdict.proposals.length, 1);
  assert.deepEqual({ reason: verdict.proposals[0].reason, confirmable: verdict.proposals[0].confirmable, devisNumber: verdict.proposals[0].devisNumber }, { reason: 'deleted', confirmable: false, devisNumber: '2019-03-007' });
  assert.equal(quoteTransfers.decide(db, { id: 'c2', amountCents: 5000, texts: ['LOYER 12 2026'] }), null, 'no devis number, nothing to say');
});

test('rule 19 — a devis that exists is never reported as deleted', () => {
  const d = sentDevis();
  const verdict = quoteTransfers.decide(db, { id: 'c3', amountCents: 1, texts: [`${d.number} ACOMPTE`] });
  assert.ok(verdict.proposals.every((p) => p.reason !== 'deleted'));
});

test('rule 19 — the reconciliation read puts the credit on the home row and keeps it there until the credit is reconciled', async () => {
  const { controller, transactions } = build();
  transactions.upsertMany([credit('t9', 80000, { settledAt: `${dayAt(-3)}T09:00:00.000Z`, counterpartyName: 'ACME SARL', label: 'VIR 2019 03 007 INTEGRAL' })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  await controller.readNow({});
  const rows = transfersCard(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reason, 'Le devis n’existe plus');
  assert.equal(rows[0].canConfirm, false);
  assert.equal(rows[0].canOpenDevis, false);
  assert.equal(rows[0].devisNumber, '2019-03-007');
});
