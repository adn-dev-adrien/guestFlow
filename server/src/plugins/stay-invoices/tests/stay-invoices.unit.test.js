// specs/accounting/stay-invoices.md — one Qonto invoice per payment of a direct stay: which stays and payments, what the invoice says, when it is issued, cancelled,
// joined to its credit and mailed.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  setup, payDeposit, payBalance, total, START, quiet, paidPaymentsOf, day, fr, STAY_START, STAY_END,
} = require('./stayInvoicesFixture');
const { createStayInvoicing } = require('../invoicing');
const { buildModel: buildInstallmentsModel } = require('../../../domains/payments/models/installmentsModel');
const { recordInstallmentPayment } = require('../../../domains/payments/utils/installmentPayment');

test('rule 1 — a direct stay is invoiced; a platform stay never is', async () => {
  const direct = setup();
  payDeposit(direct.db);
  await direct.invoicing.syncStay(10);
  assert.equal(direct.issued.length, 1);

  const platform = setup({ platform: 'booking' });
  payDeposit(platform.db);
  await platform.invoicing.syncStay(10);
  assert.equal(platform.issued.length, 0);
  assert.deepEqual(platform.invoicing.ledgerRows({ reservationId: 10 }), { rows: {}, numbers: {}, days: {} });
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
  payBalance(full.db, day(1));
  full.db.prepare(`INSERT INTO payment_links (reservationId, type, providerLinkId, amountCents, status, paidAt) VALUES (10, 'full', 'LF', 91400, 'paid', '${day(1)}T10:00:00Z')`).run();
  await full.invoicing.syncStay(10);
  assert.equal(full.issued.length, 1);
  assert.equal(full.invoicing.ledgerRows({ reservationId: 10 }).rows.deposit.kindLabel, 'Facture');
  assert.equal(full.issued[0].expectedTotalCents, 91400);
});

test('rules 6, 8 — the lines add up to the payment, the tourist tax is outside VAT, the title carries the reservation number', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  const [request] = t.issued;
  assert.equal(total(request), 27400);
  assert.equal(request.expectedTotalCents, 27400);
  const tax = request.items.find((item) => item.title === 'Taxe de séjour');
  assert.deepEqual([tax.amountCents, tax.vatRate], [400, 0]);
  const stay = request.items.find((item) => item.title === `Hébergement · Gîte Test · du ${fr(STAY_START)} au ${fr(STAY_END)}`);
  assert.ok(stay.vatRate > 0);
  assert.ok(request.items.every((item) => item.description.includes('Séjour 202610002 · Gîte Test') && item.description.startsWith('Facture d’acompte')));
  assert.equal(request.paid, true);
  assert.equal(request.performanceDate, STAY_START);
  assert.equal(request.performanceEndDate, STAY_END);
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

test('rules 4, 7 — a payment before the start date gets no invoice, and the final one lists it as an acompte received with its date', async () => {
  assert.ok(day(-16) < START && day(13) >= START);
  const t = setup();
  payDeposit(t.db, day(-16));
  payBalance(t.db, day(13));
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 1);
  const note = t.issued[0].items[0].description;
  assert.match(note, new RegExp(`Total du séjour 914,00 € · acomptes reçus : ${fr(day(-16))} \\(274,00 €\\)`));
  assert.equal(total(t.issued[0]), 64000);
});

test('rule 7 — the final invoice names the invoice number of an acompte already issued', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  payBalance(t.db);
  await t.invoicing.syncStay(10);
  assert.match(t.issued[1].items[0].description, /acomptes reçus : F-2026-001 \(274,00 €\)/);
});

test('rule 5 — a missing address goes as it is (the « . » is Qonto client’s), the Qonto client is made once and reused', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.deepEqual([t.issued[0].client.street, t.issued[0].client.postcode, t.issued[0].client.city, t.issued[0].client.countryCode], ['', '', '', 'FR']);
  assert.equal(t.issued[0].client.clientId, null);
  payBalance(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.issued[1].client.clientId, 'QC1');
});

test('rule 9 — one invoice per payment, never two: the same stay synced again issues nothing more', async () => {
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

test('rule 9 — a refused issue is recorded on the payment, never lost: a given-up refusal is « failed », a Qonto outage « pending » and retried', async () => {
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

test('rule 11 — a transfer reconciled after the invoice exists is joined at the next pass', async () => {
  const t = setup();
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.calls.attachToLedger, 1);
  assert.equal(t.invoicing.ledgerRows({ reservationId: 10 }).rows.deposit.attachment.state, 'attached');
  await t.invoicing.syncStay(10);
  assert.equal(t.calls.attachToLedger, 1);
});

test('rule 11 — cash and cheque have nothing to join', async () => {
  const t = setup();
  // Cash taken on the books is a tender of its own; the bare « caisse interne » flag is out of the books and gets no invoice (rule 19).
  t.db.prepare('UPDATE reservations SET depositPaidCash = 0, depositPaid = 1, depositPaidDate = ? WHERE id = 10').run(day(1));
  const settlement = t.db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents, parts) VALUES (10, 'bucket', 'deposit', ?, 27400, '[]')").run(day(1)).lastInsertRowid;
  t.db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents) VALUES (?, 0, 'cash', 27400)").run(settlement);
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

test('an installment plan: the installment paid on or after the start date is invoiced as the final one, with the earlier installments in its note', async () => {
  const t = setup();
  t.db.prepare('UPDATE reservations SET depositAmount = 0, balanceAmount = 0, finalPrice = 1809, totalPrice = 1809, touristTaxTotal = 0 WHERE id = 10').run();
  const plan = buildInstallmentsModel(t.db).replacePlan(10, [
    { number: 1, dueDate: day(-30), amountCents: 60300 }, { number: 2, dueDate: day(0), amountCents: 60300 }, { number: 3, dueDate: day(31), amountCents: 60300 },
  ], 180900);
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[0].id, paidDate: day(-16), method: 'transfer' });
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[1].id, paidDate: day(4), method: 'transfer' });
  recordInstallmentPayment({ db: t.db }, { installmentId: plan[2].id, paidDate: day(13), method: 'transfer' });
  await t.invoicing.syncStay(10);
  assert.equal(t.issued.length, 2);
  assert.equal(t.model.activeOf(10, 'installment-3').kind, 'final');
  assert.match(t.issued[1].items[0].description, new RegExp(`Total du séjour 1\\s?809,00 € · acomptes reçus : ${fr(day(-16))} \\(603,00 €\\), F-2026-001 \\(603,00 €\\)`));
});
