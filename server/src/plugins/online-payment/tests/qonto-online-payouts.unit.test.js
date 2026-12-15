// specs/accounting/qonto-online-payouts.md — a payment link paid on or after QONTO_ACQUIRING_SINCE is acquired by Qonto: no Mollie split, one receipt
// expected the next day, credited whole as « Paiements en ligne », proposed, confirmed and joined to its invoice. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, dayAt, build, reset, addReservation, credit, row,
} = require('./reconciliationFixture');
const paymentLinks = require('../../../domains/payments/models/paymentLinksModel');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const { upV6, upV7 } = require('../reconciliation/schema');
const { QONTO_ACQUIRING_SINCE, isQontoAcquired, onlineBatchDayOf, setAcquiringSinceForTests } = require('../reconciliation/qontoAcquiring');
const { classify, buildProposals } = require('../reconciliation/matcher');
const { saleReceipts } = require('../reconciliation/expectedReceipts');
const { stateOfReceipt } = require('../reconciliation/receiptStates');
const { createSaleInvoiceAttachments } = require('../reconciliation/saleInvoiceAttachments');
const { createSplitsModel } = require('../reconciliation/molliePaymentSplits');

// The shared fixture moves the day forward for the Mollie suites: this one is about the real constant.
setAcquiringSinceForTests(QONTO_ACQUIRING_SINCE);
upV6(db);

test.beforeEach(() => {
  reset();
  db.prepare('DELETE FROM sale_invoice_attachments').run();
  db.prepare('DELETE FROM payment_links WHERE saleRef IS NOT NULL').run();
});

const BEFORE = addDaysToIsoDate(QONTO_ACQUIRING_SINCE, -1);
const frDay = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const at = (iso, time = '06:00:00.000Z') => `${iso}T${time}`;

/** A stay whose balance was paid by a payment link on `paidDay`. */
function linkStay({ cents, paidDay, type = 'balance' }) {
  const reservationId = addReservation({
    startDate: addDaysToIsoDate(paidDay, -10), endDate: addDaysToIsoDate(paidDay, -5),
    finalPrice: cents / 100, balanceAmount: cents / 100, balancePaid: 1, balancePaidDate: paidDay,
  });
  const link = paymentLinks.create({ reservationId, type, amountCents: cents, provider: 'qonto', providerLinkId: `L${reservationId}`, url: 'u', status: 'open' });
  paymentLinks.markPaid(link.id, { providerPaymentId: `pay-${reservationId}`, paidAt: at(paidDay, '10:00:00Z') });
  return { reservationId, link: paymentLinks.findById(link.id) };
}

/** A paid link of a sale outside a stay (no reservation). */
function saleLink({ cents, paidDay, saleRef = 'standalone:7' }) {
  const id = Number(db.prepare(`INSERT INTO payment_links (reservationId, saleRef, type, provider, providerLinkId, url, amountCents, currency, status, createdAt, paidAt, providerPaymentId)
    VALUES (NULL, ?, 'complement', 'qonto', ?, 'u', ?, 'EUR', 'paid', datetime('now'), ?, ?)`)
    .run(saleRef, `LS${cents}${paidDay}`, cents, at(paidDay, '19:00:50Z'), `pay-${cents}-${paidDay}`).lastInsertRowid);
  return db.prepare('SELECT * FROM payment_links WHERE id = ?').get(id);
}

const onlineCredit = (id, cents, batchDay, over = {}) => credit(id, cents, {
  settledAt: at(addDaysToIsoDate(batchDay, 1)), operationType: 'card_acquirer_online_payout', label: 'Paiements en ligne', counterpartyName: 'Paiements en ligne',
  reference: `Paiements-En-Ligne-${frDay(batchDay)}`, ...over,
});

test('qonto-online-payouts rule 1 — Qonto acquires a link paid on or after the constant, by Paris day; a link paid before it stays Mollie\'s', () => {
  assert.equal(isQontoAcquired({ paidAt: at(BEFORE, '10:00:00Z') }), false);
  assert.equal(isQontoAcquired({ paidAt: at(QONTO_ACQUIRING_SINCE, '10:00:00Z') }), true);
  assert.equal(isQontoAcquired({ paidAt: at(BEFORE, '23:30:00Z') }), true, 'Paris is already on the next day');
  assert.equal(isQontoAcquired({ paidAt: null }), false);
});

test('qonto-online-payouts rule 2 — sync, the provisional read and hasUnsplitLinks leave a Qonto link without split; a Mollie link keeps its split', () => {
  const old = linkStay({ cents: 5000, paidDay: BEFORE });
  const fresh = linkStay({ cents: 5000, paidDay: dayAt(-3) });
  const { settings } = build({ startDate: addDaysToIsoDate(BEFORE, -30) });
  const splits = createSplitsModel(db);
  assert.equal(splits.forLink(old.link.id).grossCents, 5000, 'paid before the constant: split as before');
  assert.equal(splits.forLink(fresh.link.id), null);
  assert.equal(splits.provisionalOfLink(fresh.link, settings), null);
  assert.equal(splits.provisionalOfLink(old.link, settings).grossCents, 5000);
  assert.equal(splits.hasUnsplitLinks(), false);
});

test('qonto-online-payouts rule 3 — the cleanup drops the split no Mollie payment and no bank line carries, keeps the others, and is idempotent', () => {
  const dropped = linkStay({ cents: 5000, paidDay: dayAt(-4) });
  const withPayment = linkStay({ cents: 5000, paidDay: dayAt(-4) });
  const withLine = linkStay({ cents: 5000, paidDay: dayAt(-4) });
  const mollieEra = linkStay({ cents: 5000, paidDay: BEFORE });
  const insert = db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, molliePaymentId, createdAt)
    VALUES ('link', ?, ?, 'balance', 5000, 4000, 1000, 20, 90, ?, ?, datetime('now'))`);
  [[dropped, null], [withPayment, 'tr_1'], [withLine, null], [mollieEra, null]].forEach(([s, payment]) => insert.run(String(s.link.id), s.reservationId, s.link.paidAt, payment));
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES ('t', ?, 'balance#immediat', 4000, datetime('now'))").run(withLine.reservationId);
  const logs = [];
  assert.equal(upV7(db, (message) => logs.push(message)), 1);
  const left = db.prepare("SELECT sourceKey FROM mollie_payment_splits WHERE sourceType = 'link'").all().map((r) => r.sourceKey).sort();
  assert.deepEqual(left, [withPayment, withLine, mollieEra].map((s) => String(s.link.id)).sort());
  assert.deepEqual(logs.map((l) => l.split(':')[0]), ['[online-payment] split of link ' + withPayment.link.id + ' kept', '[online-payment] split of link ' + withLine.link.id + ' kept']);
  assert.equal(upV7(db, () => {}), 0, 'a rerun finds nothing to drop');
});

test('qonto-online-payouts rule 4 — a stay link and a sale link each yield ONE receipt of the whole amount, expected the next day', () => {
  const paidDay = dayAt(-3);
  const stay = linkStay({ cents: 5000, paidDay });
  const { controller } = build({ startDate: dayAt(-30) });
  const items = ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items).filter((i) => i.reservation.id === stay.reservationId && i.ledgerKey.startsWith('balance'));
  assert.deepEqual(items.map((i) => [i.ledgerKey, i.expectedCents, i.channel, i.expectedDate]), [['balance', 5000, 'link', addDaysToIsoDate(paidDay, 1)]]);
  const link = saleLink({ cents: 5000, paidDay });
  const [receipt, ...rest] = saleReceipts([], () => null, { saleLinks: [link], splitFor: () => null });
  assert.equal(rest.length, 0);
  assert.deepEqual(
    [receipt.ledgerKey, receipt.label, receipt.channel, receipt.expectedCents, receipt.expectedDate, receipt.reservationId],
    [`sale:standalone:7:${paidDay}:link-${link.id}`, `Vente hors séjour (lien ${link.id}) · paiement en ligne`, 'link', 5000, addDaysToIsoDate(paidDay, 1), 0],
  );
  assert.deepEqual(saleReceipts([], () => null, { saleLinks: [saleLink({ cents: 5000, paidDay: BEFORE })], splitFor: () => null }), [], 'a Mollie-era link with no split expects nothing, as before');
});

test('qonto-online-payouts rule 5 — a Qonto receipt with no bank line 5 days after its expected date is « en retard »', () => {
  const expectedDate = dayAt(-5);
  const receipt = { channel: 'link', acquirer: 'qonto', paid: true, expectedCents: 5000, expectedDate, paidDate: addDaysToIsoDate(expectedDate, -1) };
  assert.equal(stateOfReceipt({ receipt, lines: [], hasProposal: false, today: dayAt(0) }).state, 'waiting');
  assert.equal(stateOfReceipt({ receipt: { ...receipt, expectedDate: dayAt(-6) }, lines: [], hasProposal: false, today: dayAt(0) }).state, 'late');
  const gross = stateOfReceipt({ receipt, lines: [{ amountCents: 5000, settledAt: dayAt(0) }], hasProposal: false, today: dayAt(0), netOf: (c) => c - 100 });
  assert.equal(gross.state, 'reconciled', 'the credit is the gross: the acquirer\'s net never applies');
});

test('qonto-online-payouts rule 6 — the « Paiements en ligne » credit is a batch by its operation type or by its reference alone, never Mollie, a platform or the terminal\'s batch', () => {
  const day = dayAt(-2);
  const byType = onlineCredit('a', 5000, day, { reference: '' });
  assert.deepEqual(classify(byType, {}), { kind: 'onlineBatch', date: addDaysToIsoDate(day, 1) }, 'no reference: the Paris day of settledAt');
  assert.deepEqual(classify(onlineCredit('b', 5000, day, { operationType: 'transfer' }), {}), { kind: 'onlineBatch', date: day }, 'the reference alone');
  assert.equal(onlineBatchDayOf({ reference: `Paiements-En-Personne-${frDay(day)}`, operationType: 'card_acquirer_payout' }), null);
  assert.equal(classify({ reference: `Paiements-En-Personne-${frDay(day)}`, operationType: 'card_acquirer_payout', settledAt: at(day) }, {}).kind, 'cardBatch');
  assert.equal(classify(onlineCredit('c', 5000, day, { counterpartyName: 'Booking.com Mollie' }), {}).kind, 'onlineBatch');
});

/** An open Qonto receipt as the matcher reads it. */
const receiptOf = (n, cents, paidDay, label = `Lien ${n}`) => ({
  reservationId: 0, ledgerKey: `sale:k${n}:link-${n}`, label, channel: 'link', acquirer: 'qonto', openCents: cents, expectedCents: cents, linkPaidAt: paidDay,
  expectedDate: addDaysToIsoDate(paidDay, 1), order: n, alreadyCovered: false,
});
const propose = (tx, receipts) => buildProposals({
  transactions: [{ ...tx, remainingCents: tx.amountCents }], receipts, settings: {}, standalone: [],
}).byTransaction[tx.id];

test('qonto-online-payouts rules 7-8 — one exact receipt is « sûr », several of the amount propose the oldest, a sum of two is « probable »', () => {
  const day = dayAt(-1);
  const tx = onlineCredit('t', 5000, day);
  const sure = propose(tx, [receiptOf(1, 5000, addDaysToIsoDate(day, -1)), receiptOf(2, 3000, addDaysToIsoDate(day, -1))]);
  assert.equal(sure.kind, 'onlineBatch');
  assert.deepEqual([sure.proposal.confidence, sure.proposal.allocations.length], ['sur', 1]);
  assert.match(sure.proposal.reason, new RegExp(`^Paiements en ligne du ${day.slice(8, 10)}/${day.slice(5, 7)} : Lien 1$`));
  const twins = propose(tx, [receiptOf(1, 5000, addDaysToIsoDate(day, -1)), receiptOf(2, 5000, addDaysToIsoDate(day, -3))]);
  assert.deepEqual([twins.proposal.confidence, twins.proposal.allocations[0].ledgerKey], ['probable', 'sale:k2:link-2']);
  const sum = propose(tx, [receiptOf(1, 3000, addDaysToIsoDate(day, -1)), receiptOf(2, 2000, addDaysToIsoDate(day, -2)), receiptOf(3, 1000, addDaysToIsoDate(day, -2))]);
  assert.equal(sum.proposal.confidence, 'probable');
  assert.equal(sum.proposal.allocations.length, 2);
  assert.match(sum.proposal.reason, /: 2 paiements$/);
});

test('qonto-online-payouts rules 7-8 — out of the window or short of the amount, nothing is proposed; a Mollie link never joins the batch', () => {
  const day = dayAt(-1);
  const tx = onlineCredit('t', 5000, day);
  assert.equal(propose(tx, [receiptOf(1, 5000, addDaysToIsoDate(day, -5))]).proposal, null, 'paid 5 days before the batch');
  assert.equal(propose(tx, [receiptOf(1, 5000, day)]).proposal, null, 'paid the batch day itself');
  assert.equal(propose(tx, [receiptOf(1, 4900, addDaysToIsoDate(day, -1))]).proposal, null, 'no fee tolerance');
  assert.equal(propose(tx, [{ ...receiptOf(1, 5000, addDaysToIsoDate(day, -1)), acquirer: undefined }]).proposal, null);
  assert.equal(propose(tx, [receiptOf(1, 5000, addDaysToIsoDate(day, -4))]).proposal.confidence, 'sur', 'four days before is the edge');
});

test('qonto-online-payouts rules 9-10 — a « sûr » one-to-one proposal is confirmed by the server; a sale\'s confirmation writes the bank line only', async () => {
  const paidDay = dayAt(-3);
  const stay = linkStay({ cents: 5000, paidDay });
  const link = saleLink({ cents: 7000, paidDay });
  const { controller, transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany([onlineCredit('c1', 5000, addDaysToIsoDate(paidDay, 1)), onlineCredit('c2', 7000, addDaysToIsoDate(paidDay, 1))], { bankAccountId: 'acc-1' });
  controller.syncSplits();
  const body = (await controller.readNow({ view: 'done' })).body;
  assert.equal(body.autoConfirmed.count, 2);
  const lines = db.prepare('SELECT transactionId, reservationId, ledgerKey, amountCents, auto FROM bank_reconciliation_lines ORDER BY transactionId').all();
  assert.deepEqual(lines, [
    { transactionId: 'c1', reservationId: stay.reservationId, ledgerKey: 'balance', amountCents: 5000, auto: 1 },
    { transactionId: 'c2', reservationId: 0, ledgerKey: `sale:standalone:7:${paidDay}:link-${link.id}`, amountCents: 7000, auto: 1 },
  ]);
  assert.equal(row(stay.reservationId).balancePaid, 1);
});

test('qonto-online-payouts rule 11 — the credit a line ties to the link is the invoice\'s credit; the hourly pass joins the PDF, Mollie\'s label gives way to « Paiements en ligne »', async () => {
  const paidDay = dayAt(-3);
  const link = saleLink({ cents: 5000, paidDay });
  const key = `sale:standalone:7:${paidDay}:link-${link.id}`;
  const attached = [];
  const issuer = { isReady: () => true, attach: async (args) => { attached.push(args.transactionId); return { attachmentId: 'att-1' }; } };
  const attachments = createSaleInvoiceAttachments({ db, issuer: () => issuer, invoiceOf: (id) => (String(id) === String(link.id) ? { invoiceId: 'inv-1' } : null) });
  assert.deepEqual(attachments.creditsOf(link.id), []);
  assert.equal((await attachments.joinPending()).attached, 0);
  assert.equal(attachments.attachmentView({ invoiceId: 'inv-1', paymentLinkId: link.id, paidOn: paidDay }).state, 'pending');
  const { transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany([onlineCredit('c1', 5000, addDaysToIsoDate(paidDay, 1))], { bankAccountId: 'acc-1' });
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES ('c1', 0, ?, 5000, datetime('now'))").run(key);
  assert.deepEqual(attachments.creditsOf(link.id), [{ part: 'immediate', transactionId: 'c1', settledOn: addDaysToIsoDate(paidDay, 2) }]);
  assert.equal((await attachments.joinPending()).attached, 1);
  assert.deepEqual(attached, ['c1']);
  assert.equal((await attachments.joinPending()).attached, 0, 'joined once');
  const view = attachments.attachmentView({ invoiceId: 'inv-1', paymentLinkId: link.id, paidOn: paidDay });
  assert.deepEqual([view.state, view.creditLabel], ['attached', 'Paiements en ligne']);
});

test('qonto-online-payouts rule 12 — a Mollie link keeps « Mollie » as the credit label', () => {
  const old = linkStay({ cents: 5000, paidDay: BEFORE });
  const attachments = createSaleInvoiceAttachments({ db, issuer: () => null, invoiceOf: () => null });
  assert.equal(attachments.attachmentView({ invoiceId: 'inv-2', paymentLinkId: old.link.id, paidOn: BEFORE }).creditLabel, 'Mollie');
});

test('qonto-online-payouts rule 5 — paid on the last day of a month, credited on the 1st: reconciled, never « date à corriger »', () => {
  const paidDay = `${addDaysToIsoDate(`${dayAt(40).slice(0, 7)}-01`, -1)}`;
  const nextMonth = addDaysToIsoDate(paidDay, 1);
  const lines = [{ amountCents: 5000, settledAt: `${nextMonth}T06:05:00.000Z` }];
  const qonto = { channel: 'link', acquirer: 'qonto', paid: true, expectedCents: 5000, expectedDate: nextMonth, paidDate: paidDay, reservationId: 0 };
  assert.equal(stateOfReceipt({ receipt: qonto, lines, hasProposal: false, today: nextMonth }).state, 'reconciled');
  const { acquirer, ...direct } = qonto;
  assert.equal(stateOfReceipt({ receipt: direct, lines, hasProposal: false, today: nextMonth }).state, 'date_gap', 'a guest\'s own payment keeps its month check');
});

test('qonto-online-payouts rules 3, 11 — a link paid after the constant whose split Mollie really carried stays on the Mollie path and label', () => {
  const kept = linkStay({ cents: 5000, paidDay: dayAt(-4) });
  db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, molliePaymentId, createdAt)
    VALUES ('link', ?, ?, 'balance', 5000, 4000, 1000, 20, 90, ?, 'tr_kept', datetime('now'))`).run(String(kept.link.id), kept.reservationId, kept.link.paidAt);
  db.prepare("INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES ('c-kept', ?, 'balance', 5000, datetime('now'))").run(kept.reservationId);
  const attachments = createSaleInvoiceAttachments({ db, issuer: () => null, invoiceOf: () => null });
  assert.deepEqual(attachments.creditsOf(kept.link.id), [], 'no Qonto line is read for a Mollie-carried link');
  assert.equal(attachments.attachmentView({ invoiceId: 'inv-3', paymentLinkId: kept.link.id, paidOn: dayAt(-4) }).creditLabel, 'Mollie');
});
