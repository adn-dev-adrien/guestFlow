// specs/payments/quote-full-or-installments.md rules 16, 18, 19, 21 — the open devis are candidates of the bank reconciliation: a credit that names ONE devis for the
// exact printed amount converts it and reconciles on the new row (auto, undoable); every other credit that names a devis is a proposal of the home; a stay born
// from a devis keeps the devis number in its references (`ECHn` + the exact amount is certain). Fictional data only.
// specs/accounting/reconciliation-assisted-matching.md rule 47 (the open devis are candidates) and rule 48 (a stay born from a devis keeps its number in its references).
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, USER, credit, build, reset, row, dayAt } = require('./reconciliationFixture');
const devisModel = require('../../../domains/devis/models/devisModel');
const installmentsModel = require('../../../domains/payments/models/installmentsModel');
const { todayIso } = require('../../../shared/localDate');

db.prepare("INSERT OR IGNORE INTO pricing_rules (propertyId, label, pricePerNight) VALUES (1, 'Standard', 100)").run();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

const at = (day) => `${day}T09:00:00.000Z`;
let week = 0;
function clean() {
  ['reservation_installments', 'payment_links', 'devis_payment_events', 'reservation_nights'].forEach((t) => { try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* table absent */ } });
  db.prepare('DELETE FROM reservations').run();
}
test.beforeEach(() => { reset(); clean(); });

/** A devis sent to Jean Dupont: its number, its total and the printed Acompte, in cents. */
function sentDevis(over = {}) {
  week += 1;
  const created = devisModel.create({
    propertyId: 1, clientId: 1, startDate: dayAt(150 + 7 * week), endDate: dayAt(153 + 7 * week), checkInTime: '16:00', checkOutTime: '10:00', platform: 'direct',
    adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0, options: [], selectedOptions: [], customPrice: '', discountPercent: 0, ...over,
  });
  assert.ok(created.data, JSON.stringify(created));
  const snapshot = devisModel.recordOfferSnapshot(created.data.id);
  const devis = db.prepare('SELECT * FROM reservations WHERE id = ?').get(created.data.id);
  return {
    id: created.data.id, number: devis.devisNumber, snapshot,
    total: Math.round(snapshot.total * 100), acompte: Math.round(snapshot.installments[0].amount * 100), second: Math.round(snapshot.installments[1].amount * 100),
  };
}
const lines = () => db.prepare('SELECT * FROM bank_reconciliation_lines').all();
const transfers = () => db.prepare("SELECT * FROM devis_payment_events WHERE kind = 'transfer-to-link' AND resolvedAt IS NULL").all();
const converted = (id) => db.prepare('SELECT convertedReservationId AS id FROM reservations WHERE id = ?').get(id).id;
const wire = (id, cents, over = {}) => credit(id, cents, { settledAt: at(dayAt(-11)), counterpartyName: 'M. DUPONT', ...over });

test('rule 16 — the number and the total to the cent: the devis is converted, the credit reconciled on the paid solde (auto)', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.total, { label: `Séjour ${d.number} INTEGRAL` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = converted(d.id);
  assert.ok(stay, 'converted');
  assert.equal(row(stay).balancePaid, 1);
  assert.equal(row(stay).balancePaidDate, dayAt(-11), 'the day of the credit');
  assert.deepEqual(lines().map((l) => [l.reservationId, l.ledgerKey, Number(l.auto)]), [[stay, 'balance', 1]]);
  assert.equal(transfers().length, 0);
  assert.equal(db.prepare("SELECT choice FROM devis_payment_events WHERE kind = 'confirmed'").get().choice, 'full');
});

test('rule 16 — the number and the Acompte to the cent: the devis is converted with its plan as printed, installment 1 paid by the credit', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.acompte, { label: `${d.number} ACOMPTE` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = converted(d.id);
  const plan = installmentsModel.listFor(stay);
  assert.deepEqual(plan.map((r) => r.dueDate), d.snapshot.installments.map((i) => i.dueDate));
  assert.deepEqual(plan.map((r) => r.paid), [1, 0, 0]);
  assert.deepEqual(lines().map((l) => [l.reservationId, l.ledgerKey, Number(l.auto)]), [[stay, 'installment-1', 1]]);
});

test('rule 15 — the reference is read tolerantly: lower case, spaces, hyphens, any field', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  const loose = d.number.toLowerCase().replace(/-/g, ' ');
  transactions.upsertMany([wire('t1', d.total, { label: '', reference: '', note: `virement ${loose} integral` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.ok(converted(d.id));
});

test('rule 18 — the amount decides: the number with another amount converts nothing and proposes, without « Confirmer »', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.total + 5000, { label: `${d.number} ACOMPTE` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.equal(converted(d.id), null);
  const [proposal] = transfers();
  assert.equal(proposal.reason, 'amount');
  assert.equal(JSON.parse(proposal.detail).confirmable, false);
  // Acompte + ECH2 with the ACOMPTE reference: still the amount that decides.
  const both = build();
  both.transactions.upsertMany([wire('t2', d.acompte + d.second, { label: `${d.number} ACOMPTE` })], { bankAccountId: 'acc-1' });
  await both.controller.readNow({});
  assert.equal(converted(d.id), null);
});

test('rule 18 — a suffix that contradicts the amount is a proposal, never an automatic conversion', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.total, { label: `${d.number} ACOMPTE` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.equal(converted(d.id), null);
  const [proposal] = transfers();
  assert.equal(proposal.reason, 'suffix');
  assert.equal(proposal.choice, 'full');
});

test('rule 18 — the exact amount and the guest\'s name without the number: a proposal; « Confirmer » runs the conversion and reconciles the credit', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.acompte, { label: 'Virement séjour' })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.equal(converted(d.id), null);
  const [proposal] = transfers();
  assert.deepEqual([proposal.reason, proposal.choice, JSON.parse(proposal.detail).confirmable], ['name-only', 'installments', true]);

  const answer = controller.confirmDevisMatch({ creditId: 't1', devisId: d.id, choice: 'installments', user: USER });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const stay = converted(d.id);
  assert.deepEqual(installmentsModel.listFor(stay).map((r) => r.paid), [1, 0, 0]);
  assert.deepEqual(lines().map((l) => [l.reservationId, l.ledgerKey, Number(l.auto)]), [[stay, 'installment-1', 0]], 'confirmed by the operator: not automatic');
  assert.equal(transfers().length, 0, 'the row leaves the home');
  const wrong = controller.confirmDevisMatch({ creditId: 't1', devisId: d.id, choice: 'full', user: USER });
  assert.ok(wrong.status >= 400, 'the credit is reconciled: nothing more to confirm');
});

test('rule 18 — « Confirmer » refuses a choice the amount does not make', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.acompte, { label: 'Virement séjour' })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const answer = controller.confirmDevisMatch({ creditId: 't1', devisId: d.id, choice: 'full', user: USER });
  assert.equal(answer.status, 422);
  assert.equal(answer.body.reason, 'amount');
  assert.equal(converted(d.id), null);
});

test('rule 19 — a certain credit on dates no longer free converts nothing and goes to the home with its reason', async () => {
  const d = sentDevis();
  const devis = db.prepare('SELECT * FROM reservations WHERE id = ?').get(d.id);
  db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, finalPrice, balanceAmount) VALUES ('reservation', 1, 2, ?, ?, 2, 'direct', 100, 100)`)
    .run(devis.startDate, devis.endDate);
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.total, { label: `${d.number} INTEGRAL` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.equal(converted(d.id), null);
  assert.equal(lines().length, 0);
  assert.deepEqual(transfers().map((t) => t.reason), ['dates-taken']);
});

test('rule 19 — a refused devis: not converted, same row with its reason; an expired one with free dates is converted', async () => {
  const refused = sentDevis();
  db.prepare("UPDATE reservations SET devisStatus = 'refused' WHERE id = ?").run(refused.id);
  const expired = sentDevis();
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(todayIso().replace(/\d{2}$/, '01'), expired.id);
  const { controller, transactions } = build();
  transactions.upsertMany([
    wire('t1', refused.total, { label: `${refused.number} INTEGRAL` }),
    wire('t2', expired.total, { label: `${expired.number} INTEGRAL` }),
  ], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.equal(converted(refused.id), null);
  assert.deepEqual(transfers().map((t) => t.reason), ['refused']);
  assert.ok(converted(expired.id), 'the guest paid what they were shown');
});

test('rule 16 — « Défaire » takes the credit link and the paid mark back; the reservation and its plan stay', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.acompte, { label: `${d.number} ACOMPTE` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = converted(d.id);
  const undone = controller.undo({ transactionId: 't1', user: USER });
  assert.ok(undone.status < 400, JSON.stringify(undone.body));
  assert.equal(lines().length, 0);
  assert.deepEqual(installmentsModel.listFor(stay).map((r) => r.paid), [0, 0, 0], 'installment 1 back to unpaid');
  assert.equal(row(stay).kind, 'reservation', 'the stay is real: undoing a credit never un-converts it');
  await build().controller.readNow({});
  assert.equal(lines().length, 0, 'the discarded pair is never confirmed again');
});

test('rule 21 — on a stay born from a devis, `ECHn` and the exact amount of installment n is certain: confirmed by itself', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.acompte, { label: `${d.number} ACOMPTE` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = converted(d.id);
  const later = build();
  later.transactions.upsertMany([wire('t2', d.second, { label: `${d.number} ECH2`, settledAt: at(dayAt(-5)) })], { bankAccountId: 'acc-1' });
  await later.controller.readNow({});
  assert.deepEqual(installmentsModel.listFor(stay).map((r) => r.paid), [1, 1, 0]);
  assert.ok(lines().some((l) => l.transactionId === 't2' && l.ledgerKey === 'installment-2' && Number(l.auto) === 1));
});

test('rule 21 — the amount of the next unpaid installment and the name, without the reference, is only probable', async () => {
  const d = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.acompte, { label: `${d.number} ACOMPTE` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = converted(d.id);
  const later = build();
  later.transactions.upsertMany([wire('t2', d.second, { label: 'Virement', settledAt: at(dayAt(-5)) })], { bankAccountId: 'acc-1' });
  await later.controller.readNow({});
  assert.deepEqual(installmentsModel.listFor(stay).map((r) => r.paid), [1, 0, 0], 'proposed, not confirmed');
});

test('two devis for the same guest: the number of one decides, the other is never touched', async () => {
  const a = sentDevis();
  const b = sentDevis();
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', b.total, { label: `${b.number} INTEGRAL` })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  assert.equal(converted(a.id), null);
  assert.ok(converted(b.id));
});
