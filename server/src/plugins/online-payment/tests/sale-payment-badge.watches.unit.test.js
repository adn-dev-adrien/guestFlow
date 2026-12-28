// specs/payments/payment-row-status.md rule 9 — a session payment waits for the bank only while a live plugin follows the bank on its day: plugin off or removed, Qonto disconnected,
// a payment before the reconciliation start date → no badge, the payment is simply collected (green).
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, reset, dayAt } = require('./reconciliationFixture');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const { badgesOf } = require('../../../domains/payments/utils/salePaymentReconciliation');

test.beforeEach(() => { reset(); registry.reset(); registry.configure({ isActive: () => true, allows: () => true }); });
test.afterEach(() => { registry.reset(); });

const card = { id: 5, source: null, paidAt: dayAt(-3), tenders: [{ method: 'card', amountCents: 5000 }] };
const declare = (controller) => createContext('online-payment', { db: null }).ledgerBankStates(() => null, { watches: (d) => controller.watchesDay(d) });
const badge = () => badgesOf([card]).get(5);

test('a live plugin following the bank on the payment\'s day: « À rapprocher »', () => {
  declare(build().controller);
  assert.equal(badge().tone, 'pending');
});

test('no plugin declared (removed), or the plugin disabled: no badge', () => {
  assert.equal(badge(), null);
  declare(build().controller);
  registry.configure({ isActive: () => false });
  assert.equal(badge(), null);
});

test('Qonto disconnected: no badge', () => {
  declare(build({ connected: false }).controller);
  assert.equal(badge(), null);
});

test('a payment before the reconciliation start date, or no start date: no badge', () => {
  declare(build({ startDate: dayAt(-2) }).controller);
  assert.equal(badge(), null);
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  declare(build({ startDate: '' }).controller);
  assert.equal(badge(), null);
});
