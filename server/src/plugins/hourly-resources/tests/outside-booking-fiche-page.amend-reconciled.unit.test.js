// specs/resources/outside-booking-fiche-page.md rule 27 + rule 30 — « Modifier » on a visit payment re-files it under a new id, so a payment counted by a confirmed bank credit
// (`bank_reconciliation_sale_payments`) is refused (409 `PAYMENT_RECONCILED`) and its ledger row does not offer « Modifier »; an uncovered payment is still amendable.
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../../sdk/testing');
const f = require('./ficheFixture');

f.watchBank();

const reco = optionalPlugin(() => require('../../online-payment/tests/reconciliationFixture'));
const skip = { skip: skipWithout(['online-payment']) };

async function paidByCard() {
  reco.reset();
  reco.db.prepare('DELETE FROM bank_reconciliation_sale_payments').run();
  reco.db.prepare("DELETE FROM payment_allocations WHERE documentRef LIKE 'standalone:%'").run();
  reco.db.prepare('DELETE FROM standalone_sale_payments').run();
  f.setNow(`${reco.TODAY}T10:00:00Z`);
  const id = f.book();
  await f.callPage('writeSale', { id, body: { session: { adjustedCents: 4000 } } });
  const paid = await f.callPage('pay', { id, body: { paidAt: reco.dayAt(-12), tenders: f.card(4000), shortfall: null } });
  assert.equal(paid.code, 200);
  return id;
}
const rowOf = async (id) => (await f.callPage('getFiche', { id })).body.fiche.ledger.rows[0];

test('rule 30 — a card payment covered by a confirmed credit cannot be amended: 409, badge and payment kept, no « Modifier »', skip, async () => {
  const id = await paidByCard();
  const before = await rowOf(id);
  assert.equal(before.action.label, 'Modifier');
  // date-literal-ok: a stored createdAt stamp, never compared with today
  reco.db.prepare("INSERT INTO bank_reconciliation_sale_payments (transactionId, salePaymentId, amountCents, createdAt) VALUES ('batch', ?, 4000, '2026-01-01')").run(before.paymentId);
  const covered = await rowOf(id);
  assert.equal(covered.action, null);
  assert.equal(covered.split.settlements[0].edit, null);
  assert.deepEqual([covered.tone, covered.bank.state], ['done', 'done']);
  const refused = await f.callPage('amendPayment', { id, paymentId: before.paymentId, body: { paidAt: reco.dayAt(-12), tenders: f.cash(4000), shortfall: null } });
  assert.equal(refused.code, 409);
  assert.equal(refused.body.code, 'PAYMENT_RECONCILED');
  assert.match(refused.body.error, /rapproch/);
  const after = await rowOf(id);
  assert.equal(after.paymentId, before.paymentId);
  assert.deepEqual([after.tone, after.bank.state], ['done', 'done']);
});

test('rule 27 — an uncovered card payment is still amendable', skip, async () => {
  const id = await paidByCard();
  const row = await rowOf(id);
  const out = await f.callPage('amendPayment', { id, paymentId: row.paymentId, body: { paidAt: reco.dayAt(-12), tenders: f.cash(4000), shortfall: null } });
  assert.equal(out.code, 200);
});
