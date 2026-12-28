// specs/tech/test-suite-diet.md rule 6 — moved here from the E2E of the same name (API-only).
// specs/sas/collect-stay-payment-at-check-in.md rule 6 (revised 2026-09-08) — the « Séjour à régler » step of the arrival SAS is DIRECT-channel
// only: a platform solde is the OTA's payout, never money to claim at the door. Moved from the E2E `reservations/sas-stay-step-direct-only`.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, stay } = require('./saleRound1Fixtures');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const registry = require('../plugins/sdk/registry');
const sas = optionalPlugin(() => require('../plugins/sas/controller'));

registry.configure({ isActive: () => true, allows: () => true });

// An unpaid direct stay: the whole 300 € sits on the solde.
const unpaidStay = (platform) => {
  const id = stay(0);
  db.prepare('UPDATE reservations SET platform = ?, balanceAmount = 300, depositAmount = 0, balancePaid = 0, depositPaid = 0 WHERE id = ?').run(platform, id);
  return id;
};

const arrivalSas = (id) => {
  const res = { statusCode: 200, body: null, status(s) { this.statusCode = s; return this; }, json(b) { this.body = b; return this; } };
  sas.getSas({ params: { id: String(id) }, query: { mode: 'arrival' }, body: {}, user: { id: 1, roles: ['admin'] } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
};

test('rule 6 — a Booking arrival with an unpaid solde gets no « Séjour à régler » step', { skip: skipWithout(['sas']) }, () => {
  const { stayPayment } = arrivalSas(unpaidStay('Booking'));
  assert.equal(stayPayment.applicable, false);
  assert.equal(stayPayment.channel, 'platform');
});

test('rule 6 — a direct arrival with an unpaid solde keeps the step', { skip: skipWithout(['sas']) }, () => {
  const { stayPayment } = arrivalSas(unpaidStay('direct'));
  assert.equal(stayPayment.applicable, true);
  assert.equal(stayPayment.channel, 'direct');
  assert.ok(stayPayment.total > 0);
});
