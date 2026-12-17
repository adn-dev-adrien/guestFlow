// specs/accounting/stay-invoices.md — one Qonto invoice per payment of a direct stay: which stays and payments, what the invoice says, when it is issued, cancelled,
// joined to its credit and mailed.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  setup, payDeposit, payBalance, total, START, quiet, paidPaymentsOf,
} = require('./stayInvoicesFixture');
const { createStayInvoicing } = require('../invoicing');
const { buildModel: buildInstallmentsModel } = require('../../../domains/payments/models/installmentsModel');
const { recordInstallmentPayment } = require('../../../domains/payments/utils/installmentPayment');

test('a direct stay is invoiced; a platform stay never is', async () => {
  const direct = setup();
  payDeposit(direct.db);
  await direct.invoicing.syncStay(10);
  assert.equal(direct.issued.length, 1);

  const platform = setup({ platform: 'booking' });
  payDeposit(platform.db);
  await platform.invoicing.syncStay(10);
  assert.equal(platform.issued.length, 0);
  assert.deepEqual(platform.invoicing.ledgerRows({ reservationId: 10 }), { rows: {} });
});

test('an acompte gets a « Facture d’acompte », the payment that settles the stay a « Facture de solde », and a stay paid at once a « Facture »', async () => {
  const split = setup();
  payDeposit(split.db);
  await split.invoicing.syncStay(10);
  assert.equal(split.invoicing.ledgerRows({ reservationId: 10 }).rows.deposit.kindLabel, 'Facture d’acompte');
  payBalance(split.db);
  await split.invoicing.syncStay(10);
  assert.equal(split.invoicing.ledgerRows({ reservationId: 10 }).rows.balance.kindLabel, 'Facture de solde');

  const full = setup();
  payDeposit(full.db);
  payBalance(full.db, '2026-12-02');
  full.db.prepare("INSERT INTO payment_links (reservationId, type, providerLinkId, amountCents, status, paidAt) VALUES (10, 'full', 'LF', 91400, 'paid', '2026-12-02T10:00:00Z')").run();
  await full.invoicing.syncStay(10);
  assert.equal(full.issued.length, 1);
  assert.equal(full.invoicing.ledgerRows({ reservationId: 10 }).rows.deposit.kindLabel, 'Facture');
  assert.equal(full.issued[0].expectedTotalCents, 91400);
});

test('the lines add up to the payment, the tourist tax is outside VAT, the title carries the reservation number', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  const [request] = t.issued;
  assert.equal(total(request), 27400);
  assert.equal(request.expectedTotalCents, 27400);
  const tax = request.items.find((item) => item.title === 'Taxe de séjour');
  assert.deepEqual([tax.amountCents, tax.vatRate], [400, 0]);
  const stay = request.items.find((item) => item.title === 'Hébergement · Gîte Test · du 01/02 au 04/02');
  assert.ok(stay.vatRate > 0);
  assert.ok(request.items.every((item) => item.description.includes('Séjour 202610002 · Gîte Test') && item.description.startsWith('Facture d’acompte')));
  assert.equal(request.paid, true);
  assert.equal(request.performanceDate, '2027-02-01');
  assert.equal(request.performanceEndDate, '2027-02-04');
});

test('a stay in a period not subject to VAT is invoiced at 0 % on every line', async () => {
  const t = setup();
  const period = t.db.prepare("INSERT INTO vat_periods (regime, rate, legalMention, basis) VALUES ('not_subject', 0, 'art_293_b', 'all')").run().lastInsertRowid;
  t.db.prepare('UPDATE reservations SET vatPeriodId = ? WHERE id = 10').run(period);
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.ok(t.issued[0].items.every((item) => item.vatRate === 0));
  assert.equal(total(t.issued[0]), 27400);
});

test('a payment before the start date gets no invoice, and the final one lists it as an acompte received with its date', async () => {
  assert.equal(START, '2026-12-01');
  const t = setup();
  payDeposit(t.db, '2026-11-15');
  payBalance(t.db, '2026-12-14');
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 1);
  const note = t.issued[0].items[0].description;
  assert.match(note, /Total du séjour 914,00 € · acomptes reçus : 15\/11 \(274,00 €\)/);
  assert.equal(total(t.issued[0]), 64000);
});

test('the final invoice names the invoice number of an acompte already issued', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  payBalance(t.db);
  await t.invoicing.syncStay(10);
  assert.match(t.issued[1].items[0].description, /acomptes reçus : F-2026-001 \(274,00 €\)/);
});

test('a missing address goes as it is (the « . » is Qonto client’s), the Qonto client is made once and reused', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.deepEqual([t.issued[0].client.street, t.issued[0].client.postcode, t.issued[0].client.city, t.issued[0].client.countryCode], ['', '', '', 'FR']);
  assert.equal(t.issued[0].client.clientId, null);
  payBalance(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.issued[1].client.clientId, 'QC1');
});

test('one invoice per payment, never two: the same stay synced again issues nothing more', async () => {
  const t = setup();
  payDeposit(t.db);
  await Promise.all([t.invoicing.syncStay(10), t.invoicing.syncStay(10)]);
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 1);
  assert.equal(t.model.activeFor(10).length, 1);
});

test('a payment undone cancels its invoice in Qonto; marked again it gets a new invoice', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  t.db.prepare('UPDATE reservations SET depositPaid = 0, depositPaidDate = NULL WHERE id = 10').run();
  await t.invoicing.syncStay(10);
  assert.deepEqual(t.cancelled, ['Q1']);
  assert.equal(t.model.activeFor(10).length, 0);
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 2);
  assert.equal(t.model.activeOf(10, 'deposit').number, 'F-2026-002');
});

test('a refused issue is recorded on the payment, never lost: a given-up refusal is « failed », a Qonto outage « pending » and retried', async () => {
  const t = setup();
  payDeposit(t.db);
  const issue = async () => { throw Object.assign(new Error('Qonto a refusé la facture : adresse.'), { code: 'ISSUER_REFUSED' }); };
  const failing = createStayInvoicing({
    db: t.db, model: t.model, issuers: () => ({ isReady: () => true, issue }), payments: () => ({ paidPaymentsOf: (id) => paidPaymentsOf(id, t.db) }), logger: quiet,
  });
  await failing.syncStay(10);
  const row = t.model.activeOf(10, 'deposit');
  assert.equal(row.state, 'failed');
  assert.match(row.error, /Qonto a refusé/);
  assert.equal(failing.ledgerRows({ reservationId: 10 }).rows.deposit.state, 'failed');

  const down = setup();
  payDeposit(down.db);
  const flaky = createStayInvoicing({
    db: down.db, model: down.model, issuers: () => ({ isReady: () => true, issue: async () => { throw new Error('timeout'); } }), payments: () => ({ paidPaymentsOf: (id) => paidPaymentsOf(id, down.db) }), logger: quiet,
  });
  await flaky.syncStay(10);
  assert.equal(down.model.activeOf(10, 'deposit').state, 'pending');
});

test('a transfer reconciled after the invoice exists is joined at the next pass', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.calls.attachToLedger, 1);
  assert.equal(t.invoicing.ledgerRows({ reservationId: 10 }).rows.deposit.attachment.state, 'attached');
  await t.invoicing.syncStay(10);
  assert.equal(t.calls.attachToLedger, 1);
});

test('cash and cheque have nothing to join', async () => {
  const t = setup();
  t.db.prepare('UPDATE reservations SET depositPaidCash = 1, depositPaid = 0, depositPaidDate = ? WHERE id = 10').run('2026-12-02');
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 1);
  assert.equal(t.calls.attachToLedger + t.calls.attachToCredits, 0);
  assert.equal(t.invoicing.ledgerRows({ reservationId: 10 }).rows.deposit.attachment.state, null);
});

test('the invoice is mailed once, only when the template sends by itself; the first one waits for the confirmation', async () => {
  const off = setup({ mailAuto: false });
  payDeposit(off.db);
  await off.invoicing.syncStay(10);
  off.clock.advance(3600 * 1000);
  await off.invoicing.syncStay(10);
  assert.equal(off.mailed.length, 0);

  const t = setup({ mailAuto: true });
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.mailed.length, 0, 'the first invoice of the stay waits for the confirmation');
  t.clock.advance(11 * 60 * 1000);
  await t.invoicing.syncStay(10);
  assert.equal(t.mailed.length, 1);
  t.model.set(t.model.activeOf(10, 'deposit').id, { mailedAt: new Date().toISOString() });
  payBalance(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.mailed.length, 2, 'the next invoice leaves at once');
  await t.invoicing.syncStay(10);
  assert.equal(t.mailed.length, 2);
});

test('no e-mail on the client: nothing is sent', async () => {
  const t = setup({ mailAuto: true, client: { firstName: 'Camille', lastName: 'Test', email: '' } });
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  t.clock.advance(3600 * 1000);
  await t.invoicing.syncStay(10);
  assert.equal(t.mailed.length, 0);
});

test('the confirmation carries the first invoice and claims it, so no second mail does', async () => {
  const t = setup({ mailAuto: true });
  payDeposit(t.db);
  const { files, commit } = await t.invoicing.confirmationAttachments({ reservationId: 10, timeoutMs: 1000 });
  assert.equal(files.length, 1);
  assert.equal(files[0].filename, 'F-2026-001.pdf');
  assert.equal(t.model.activeOf(10, 'deposit').mailedAt, null, 'claimed only once the confirmation really left');
  commit();
  assert.ok(t.model.activeOf(10, 'deposit').mailedAt);
  t.clock.advance(3600 * 1000);
  await t.invoicing.syncStay(10);
  assert.equal(t.mailed.length, 0);
  assert.deepEqual((await t.invoicing.confirmationAttachments({ reservationId: 10, timeoutMs: 1000 })).files, []);
});

test('an installment plan: the installment paid on 2026-12-14 is invoiced as the final one, with the earlier installments in its note', async () => {
  const t = setup();
  t.db.prepare('UPDATE reservations SET depositAmount = 0, balanceAmount = 0, finalPrice = 1809, totalPrice = 1809, touristTaxTotal = 0 WHERE id = 10').run();
  const plan = buildInstallmentsModel(t.db).replacePlan(10, [
    { number: 1, dueDate: '2026-11-01', amountCents: 60300 }, { number: 2, dueDate: '2026-12-01', amountCents: 60300 }, { number: 3, dueDate: '2027-01-01', amountCents: 60300 },
  ], 180900);
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[0].id, paidDate: '2026-11-15', method: 'transfer' });
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[1].id, paidDate: '2026-12-05', method: 'transfer' });
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[2].id, paidDate: '2026-12-14', method: 'transfer' });
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 2);
  assert.equal(t.model.activeOf(10, 'installment-3').kind, 'final');
  assert.match(t.issued[1].items[0].description, /Total du séjour 1\s?809,00 € · acomptes reçus : 15\/11 \(603,00 €\), F-2026-001 \(603,00 €\)/);
});
