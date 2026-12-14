// specs/payments/quote-full-or-installments.md rule 15 — a devis number written without separators is a reservation number of the same month, never the devis:
// no proposal, no automatic conversion. Written with separators it still matches. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, credit, build, reset, dayAt } = require('./reconciliationFixture');
const devisModel = require('../../../domains/devis/models/devisModel');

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
  const snapshot = devisModel.recordOfferSnapshot(created.data.id);
  const devis = db.prepare('SELECT * FROM reservations WHERE id = ?').get(created.data.id);
  return { id: created.data.id, number: devis.devisNumber, acompte: Math.round(snapshot.installments[0].amount * 100), total: Math.round(snapshot.total * 100) };
}
const converted = (id) => db.prepare('SELECT convertedReservationId AS id FROM reservations WHERE id = ?').get(id).id;
const transfers = () => db.prepare("SELECT * FROM devis_payment_events WHERE kind = 'transfer-to-link' AND resolvedAt IS NULL").all();
const wire = (id, cents, over = {}) => credit(id, cents, { settledAt: `${dayAt(-11)}T09:00:00.000Z`, counterpartyName: 'ACME SARL', ...over });

test('rule 15 — « 202612004 ECH2 » at the exact amount neither converts nor proposes the devis 2026-12-004', async () => {
  const d = sentDevis();
  const compact = d.number.replace(/-/g, '');
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.acompte, { label: `${compact} ECH2` }), wire('t2', d.total, { label: `${compact} SOLDE` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.equal(converted(d.id), null);
  assert.equal(transfers().length, 0);
});

test('rule 15 — « 2026 12 004 ech 2 » and the printed « 2026-12-004 ACOMPTE » still name the devis', async () => {
  const d = sentDevis();
  const spaced = d.number.replace(/-/g, ' ');
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.acompte, { label: `${spaced} ech 2` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.equal(converted(d.id), null, 'ECH2 contradicts the Acompte amount: a proposal, not a conversion');
  assert.equal(transfers().length, 1);
  const again = build();
  again.transactions.upsertMany([wire('t3', d.acompte, { label: `${d.number} ACOMPTE` })], { bankAccountId: 'acc-1' });
  await again.controller.readNow({});
  assert.ok(converted(d.id), 'the printed reference converts');
});
