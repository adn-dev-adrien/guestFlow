// specs/accounting/stay-invoices.md rule 19 — an invoice already issued survives the « caisse interne » flag set afterwards; an undone payment still cancels it (rule 10).
const test = require('node:test');
const assert = require('node:assert/strict');

const { setup, payDeposit } = require('./stayInvoicesFixture');

test('rule 19 — the flag set on a paid, invoiced payment cancels nothing', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 1);
  t.db.prepare('UPDATE reservations SET depositPaidCash = 1 WHERE id = 10').run();
  await t.invoicing.syncStay(10);
  assert.deepEqual(t.cancelled, []);
  assert.equal(t.model.activeOf(10, 'deposit').state, 'issued');
});

test('rule 19 — a pending row on a payment later flagged « caisse interne » is cancelled: no invoice was issued', async () => {
  const t = setup();
  payDeposit(t.db);
  t.issuer.issue = async () => { throw new Error('timeout'); };
  await t.invoicing.syncStay(10);
  assert.equal(t.model.activeOf(10, 'deposit').state, 'pending');
  t.db.prepare('UPDATE reservations SET depositPaidCash = 1 WHERE id = 10').run();
  await t.invoicing.syncStay(10);
  assert.equal(t.model.activeOf(10, 'deposit'), null);
});

test('rule 10 — a payment really undone still cancels its invoice', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  t.db.prepare('UPDATE reservations SET depositPaid = 0 WHERE id = 10').run();
  await t.invoicing.syncStay(10);
  assert.equal(t.cancelled.length, 1);
});

test('rule 18 — ledgerRows gives the Paris day each invoice was issued on', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  const { days, numbers } = t.invoicing.ledgerRows({ reservationId: 10 });
  assert.match(days.deposit, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(numbers.deposit);
});
