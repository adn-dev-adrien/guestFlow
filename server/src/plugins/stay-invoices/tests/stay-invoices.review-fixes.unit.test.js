// specs/accounting/stay-invoices.md (review of 2026-12-17) — an undone payment cancels its invoice even mailed (rule 10), complements and notes are payments (2), the row says what the
// document says (9), the internal cash part is left out (2), the Qonto lines name the kind (2, 6), the hourly job is bounded (9), « marquer payée » is retried (9), the confirmation
// claims its invoice only once it left (12), « Envoyer par e-mail » records itself (14).
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  setup, payDeposit, payBalance, paidPaymentsOf, day, STAY_START, STAY_END,
} = require('./stayInvoicesFixture');
const { createStayInvoiceMail } = require('../invoiceMail');
const { buildModel: buildInstallmentsModel } = require('../../../domains/payments/models/installmentsModel');
const { recordInstallmentPayment } = require('../../../domains/payments/utils/installmentPayment');

const DAY = 24 * 60 * 60 * 1000;

test('a payment undone after its invoice was mailed is cancelled by the next pass (60-day window)', async () => {
  const t = setup({ mailAuto: true });
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  t.model.set(t.model.activeOf(10, 'deposit').id, { mailedAt: `${day(13)}T11:00:00Z` });
  t.db.prepare('UPDATE reservations SET depositPaid = 0, depositPaidDate = NULL WHERE id = 10').run();
  assert.equal((await t.invoicing.watch()).checked, 1);
  assert.deepEqual(t.cancelled, ['Q1']);
  assert.equal(t.model.activeOf(10, 'deposit'), null);
});

test('rule 9 — the hourly job leaves a stay alone once its payment and its invoices are older than 60 days', async () => {
  const t = setup({ mailAuto: true });
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  t.model.set(t.model.activeOf(10, 'deposit').id, { mailedAt: `${day(13)}T11:00:00Z` });
  t.clock.advance(100 * DAY);
  assert.equal((await t.invoicing.watch()).checked, 0);
});

test('a complement and a mid-stay note are payments with their own invoice, and the stay total of the final invoice counts them', async () => {
  const t = setup();
  payDeposit(t.db);
  payBalance(t.db, day(4));
  t.db.prepare(`UPDATE reservations SET complementAmount = 50, complementPaid = 1, complementPaidDate = '${day(13)}',
    complementPaidSplit = '{"taxCents":0,"accommodationCents":2000,"optionsCents":3000,"resourcesCents":0}',
    midStaySettledNotes = '[{"id":1,"paidDate":"${day(9)}","paidCash":0,"total":12,"lines":[]}]' WHERE id = 10`).run();
  const paid = paidPaymentsOf(10, t.db);
  assert.deepEqual(paid.map((p) => [p.ledgerKey, p.amountCents, p.kind]), [
    ['deposit', 27400, 'deposit'], ['balance', 64000, 'deposit'], ['note-1', 1200, 'deposit'], ['complement', 5000, 'final'],
  ]);
  assert.deepEqual(paid[3].split, { taxCents: 0, accommodationCents: 2000, optionsCents: 3000, resourcesCents: 0 });
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 4);
  const last = t.issued[3];
  assert.equal(last.expectedTotalCents, 5000);
  assert.match(last.items[0].description, /Total du séjour 976,00 €/);
});

test('the row records what the document says (amount, kind), so a later pass never cancels and re-issues a correct invoice', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  payBalance(t.db);
  await t.invoicing.syncStay(10);
  const rows = t.model.activeFor(10).map((r) => [r.ledgerKey, r.amountCents, r.kind, r.state]);
  assert.deepEqual(rows, [['deposit', 27400, 'deposit', 'issued'], ['balance', 64000, 'final', 'issued']]);
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 2);
  assert.deepEqual(t.cancelled, []);
});

test('the part of a payment taken in internal cash is left out, amount and split alike; all internal gets no invoice', async () => {
  const t = setup();
  payDeposit(t.db);
  const settlement = t.db.prepare(`INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents, parts) VALUES (10, 'bucket', 'deposit', '${day(1)}', 27400, '[]')`).run().lastInsertRowid;
  t.db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents, internal) VALUES (?, 0, 'cash', 7400, 1)").run(settlement);
  t.db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents) VALUES (?, 1, 'transfer', 20000)").run(settlement);
  const [payment] = paidPaymentsOf(10, t.db);
  assert.equal(payment.amountCents, 20000);
  assert.equal(Object.values(payment.split).reduce((a, b) => a + b, 0), 20000);
  await t.invoicing.syncStay(10);
  assert.equal(t.issued[0].expectedTotalCents, 20000);

  t.db.prepare('DELETE FROM payment_tenders WHERE settlementId = ?').run(settlement);
  t.db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents, internal) VALUES (?, 0, 'cash', 27400, 1)").run(settlement);
  assert.deepEqual(paidPaymentsOf(10, t.db), []);
});

test('the Qonto document names its kind and the accommodation line names the property', async () => {
  const t = setup();
  payDeposit(t.db);
  payBalance(t.db);
  await t.invoicing.syncStay(10);
  const [deposit, balance] = t.issued;
  assert.ok(deposit.items.every((item) => item.description.startsWith('Facture d’acompte · Séjour 202610002 · Gîte Test')));
  assert.ok(balance.items.every((item) => item.description.startsWith('Facture de solde · ')));
  assert.ok(deposit.items.some((item) => item.title === 'Hébergement · Gîte Test · du 01/02 au 04/02'));
});

test('rule 9 — « marquer payée » that Qonto did not take at issue is retried by the hourly job, then forgotten', async () => {
  const t = setup();
  t.issuer.issue = async (request) => { t.issued.push(request); return { invoiceId: 'Q1', number: 'F-2026-001', clientId: 'QC1', markPending: true }; };
  const marks = [];
  t.issuer.invoiceStatus = async () => 'unpaid';
  t.issuer.markPaid = async (args) => { marks.push(args); return { done: true }; };
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.model.activeOf(10, 'deposit').markPending, 1);
  await t.invoicing.watch();
  assert.deepEqual(marks.map((m) => [m.invoiceId, m.paidAt]), [['Q1', day(1)]]);
  assert.equal(t.model.activeOf(10, 'deposit').markPending, 0);
});

test('a link paid on the quote the stay was converted from joins the installment 1 it paid', () => {
  const t = setup();
  t.db.prepare('UPDATE reservations SET depositAmount = 0, balanceAmount = 0, finalPrice = 1809, totalPrice = 1809, touristTaxTotal = 0 WHERE id = 10').run();
  t.db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, convertedReservationId) VALUES (9, 'devis', 1, 1, '${STAY_START}', '${STAY_END}', 'direct', 10)`).run();
  t.db.prepare(`INSERT INTO payment_links (reservationId, type, providerLinkId, amountCents, status, paidAt) VALUES (9, 'installment-deposit', 'LQ', 60300, 'paid', '${day(13)}T10:00:00Z')`).run();
  const plan = buildInstallmentsModel(t.db).replacePlan(10, [
    { number: 1, dueDate: day(0), amountCents: 60300 }, { number: 2, dueDate: day(31), amountCents: 60300 }, { number: 3, dueDate: day(62), amountCents: 60300 },
  ], 180900);
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[0].id, paidDate: day(13), method: 'transfer' });
  const [first] = paidPaymentsOf(10, t.db);
  assert.deepEqual([first.ledgerKey, first.method], ['installment-1', 'link']);
  assert.ok(first.paymentLinkId);
});

test('rule 14 — « Envoyer par e-mail » records that the guest has the invoice; the confirmation claims it only when committed', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  const row = t.model.activeOf(10, 'deposit');
  const sent = [];
  const mailer = createStayInvoiceMail({ model: t.model, invoicing: t.invoicing, sendTemplate: async (mail) => { sent.push(mail); return { sent: true }; } });
  const { files, commit } = await t.invoicing.confirmationAttachments({ reservationId: 10, timeoutMs: 100 });
  assert.equal(files.length, 1);
  assert.equal(t.model.find(row.id).mailedAt, null, 'the confirmation did not leave yet: the invoice is not claimed');
  assert.equal((await mailer.send(row.id, {})).status, 200);
  assert.equal(sent.length, 1);
  assert.ok(t.model.find(row.id).mailedAt);
  const claimed = t.model.find(row.id).mailedAt;
  commit();
  assert.equal(t.model.find(row.id).mailedAt, claimed, 'a commit never overwrites');
  assert.deepEqual((await t.invoicing.confirmationAttachments({ reservationId: 10, timeoutMs: 100 })).files, []);
});
