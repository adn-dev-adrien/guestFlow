// specs/payments/quote-full-or-installments.md rules 12, 17 — the « Payer l'acompte » link of a devis (type `installment-deposit`): minted at installment 1 of the
// offer with its VAT basket, reused while valid, paid by the poll through the one entry point (devis converted, plan as printed, installment 1 paid), and
// the quote mail's two link slots filled from it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const paymentLinksModel = require('../domains/payments/models/paymentLinksModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');
const { ensureInstallmentDepositLink } = require('../domains/payments/utils/paymentRequestService');
const { installmentDepositOf, installmentDepositComponents } = require('../domains/pricing/utils/quoteInstallmentDeposit');
const { processPaidLink } = require('../domains/payments/utils/paymentPollRunner');
const { contextExtras } = require('../domains/emails/utils/siteQuoteMail');
const { allowInstallmentDepositLinks } = require('../migrations/devisPaymentsMigration');

const { db, inDays } = f;
f.seed();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

let week = 40;
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
function sentDevis() {
  week += 1;
  const created = devisModel.create(f.stayBody({ startDate: inDays(120 + 7 * week), endDate: inDays(123 + 7 * week) }));
  assert.ok(created.data, JSON.stringify(created));
  devisModel.recordOfferSnapshot(created.data.id);
  return created.data.id;
}

function provider() {
  const calls = [];
  let n = 0;
  return {
    calls, id: 'qonto', label: 'Qonto',
    createLink: async (args) => { n += 1; calls.push(args); return { id: `idl_${n}`, url: `https://pay.example.test/idl/${n}`, status: 'open', expiresAt: '0001-01-01T00:00:00Z' }; },
    cancelLink: async () => {},
    getPayment: async () => ({ paid: false, pending: false }),
  };
}
const depsOf = (p) => ({
  database: db, paymentLinksModel, provider: p,
  installmentDepositOf: (id) => installmentDepositOf(db, id),
  resolveInstallmentDepositItems: (id) => installmentDepositComponents(db, id),
});

test('rule 17 — the link charges installment 1 of the offer, with the VAT basket of that share', async () => {
  const id = sentDevis();
  const offer = devisModel.findById(id).paymentOffer;
  const p = provider();
  const link = await ensureInstallmentDepositLink(depsOf(p), id);
  assert.equal(link.type, 'installment-deposit');
  assert.equal(link.amountCents, Math.round(offer.installments[0].amount * 100));
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].expectedTotalCents, link.amountCents, 'the basket sums to the charge (payment-links-vat)');
  const stored = paymentLinksModel.findById(link.id);
  assert.equal(stored.type, 'installment-deposit');
  assert.equal(stored.reservationId, id);
});

test('rule 17 — a second request reuses the open link; a devis without the offer gets none', async () => {
  const id = sentDevis();
  const p = provider();
  const first = await ensureInstallmentDepositLink(depsOf(p), id);
  const second = await ensureInstallmentDepositLink(depsOf(p), id);
  assert.equal(second.id, first.id);
  assert.equal(second.reused, true);
  assert.equal(p.calls.length, 1);

  db.prepare('UPDATE app_settings SET quoteInstallmentsEnabled = 0 WHERE id = 1').run();
  const other = sentDevis();
  await assert.rejects(ensureInstallmentDepositLink(depsOf(provider()), other), (err) => err.error === 'NO_INSTALLMENT_OFFER');
  db.prepare('UPDATE app_settings SET quoteInstallmentsEnabled = 1 WHERE id = 1').run();
});

test('rule 17 — paid: the devis becomes the reservation, its plan as printed, installment 1 paid; the other open links of the devis leave', async () => {
  const id = sentDevis();
  const offer = devisModel.findById(id).paymentOffer;
  const p = provider();
  const link = await ensureInstallmentDepositLink(depsOf(p), id);
  const full = paymentLinksModel.create({ reservationId: id, type: 'full', amountCents: 100000, provider: 'qonto', providerLinkId: 'full_1', url: 'https://pay.example.test/full', status: 'open' });
  const confirmed = [];
  const result = await processPaidLink({
    database: db, devisModel, paymentLinksModel, link: paymentLinksModel.findById(link.id),
    paidPayment: { paid: true, paymentId: 'pay_1', paidAt: new Date().toISOString() },
    sendConfirmation: async (stayId) => { confirmed.push(stayId); }, checkConflict: () => false,
    notifyPaymentReceived: async () => {},
  });
  assert.equal(result.effect, 'converted', JSON.stringify(result));
  const stayId = rowOf(id).convertedReservationId;
  assert.ok(stayId);
  const plan = installmentsModel.listFor(stayId);
  assert.deepEqual(plan.map((r) => r.dueDate), offer.installments.map((i) => i.dueDate));
  assert.deepEqual(plan.map((r) => r.paid), [1, 0, 0]);
  assert.deepEqual(confirmed, [stayId], 'the guest confirmation follows reservation_confirmation');
  assert.equal(paymentLinksModel.findById(full.id).status, 'cancelled', 'the full link cannot be paid beside a plan');
  assert.equal(db.prepare("SELECT choice FROM devis_payment_events WHERE kind = 'confirmed' AND devisId = ?").get(id).choice, 'installments');
});

test('rule 17 — a link paid twice (installment 1 already paid) is money without a row: reported, never booked twice', async () => {
  const id = sentDevis();
  const p = provider();
  const first = await ensureInstallmentDepositLink(depsOf(p), id);
  await processPaidLink({ database: db, devisModel, paymentLinksModel, link: paymentLinksModel.findById(first.id), paidPayment: { paid: true, paymentId: 'pay_a', paidAt: new Date().toISOString() }, checkConflict: () => false });
  const second = paymentLinksModel.create({ reservationId: id, type: 'installment-deposit', amountCents: first.amountCents, provider: 'qonto', providerLinkId: 'idl_x', url: 'https://pay.example.test/x', status: 'open' });
  const notified = [];
  const again = await processPaidLink({
    database: db, devisModel, paymentLinksModel, link: paymentLinksModel.findById(second.id), paidPayment: { paid: true, paymentId: 'pay_b', paidAt: new Date().toISOString() },
    checkConflict: () => false, notifyPaidAfterCancel: async (l) => { notified.push(l.id); },
  });
  assert.equal(again.effect, 'installment-unallocated');
  assert.deepEqual(notified, [second.id]);
});

test('rule 12 — the quote mail fills the two link slots: the full link and the Acompte link, the single-link sentence giving way', () => {
  const id = sentDevis();
  const extras = contextExtras({
    devisId: id, lang: 'fr', isUpdate: false,
    // date-literal-ok: a link expiry only read back, compared with nothing
    link: { url: 'https://pay.example.test/full', expiresAt: '2030-01-01T10:00:00Z', amountCents: 123400, type: 'full', installmentDeposit: { url: 'https://pay.example.test/acompte', type: 'installment-deposit' } },
  });
  assert.equal(extras.vars.fullPaymentLink, 'https://pay.example.test/full');
  assert.equal(extras.vars.depositInstallmentLink, 'https://pay.example.test/acompte');
  assert.equal(extras.flags.hasFullPaymentLink, true);
  assert.equal(extras.flags.hasDepositInstallmentLink, true);
  assert.equal(extras.flags.hasFullLink, false, 'the choices block carries the link: no second sentence');
  // date-literal-ok: a link expiry only read back, compared with nothing
  const alone = contextExtras({ devisId: id, lang: 'fr', isUpdate: false, link: { url: 'https://pay.example.test/full', expiresAt: '2030-01-01T10:00:00Z', amountCents: 123400, type: 'full' } });
  assert.equal(alone.flags.hasFullLink, true, 'without the installments the single sentence stays');
  assert.equal(alone.flags.hasDepositInstallmentLink, false);
  assert.equal(alone.vars.depositInstallmentLink, '');
});

test('§ 5 — the `payment_links` type CHECK is widened from its own definition: rows, indexes and later columns survive', () => {
  const old = new Database(':memory:');
  old.exec(`CREATE TABLE payment_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, type TEXT NOT NULL, amountCents INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open', CHECK (type IN ('deposit', 'balance', 'full', 'complement', 'installment')), CHECK (status IN ('open', 'paid', 'expired', 'cancelled')));
    ALTER TABLE payment_links ADD COLUMN lastLookAt TEXT;
    CREATE INDEX idx_payment_links_reservation ON payment_links(reservationId);`);
  old.prepare("INSERT INTO payment_links (reservationId, type, amountCents, lastLookAt) VALUES (1, 'full', 500, 'x')").run();
  assert.throws(() => old.prepare("INSERT INTO payment_links (reservationId, type) VALUES (1, 'installment-deposit')").run());
  assert.equal(allowInstallmentDepositLinks(old), true);
  old.prepare("INSERT INTO payment_links (reservationId, type) VALUES (1, 'installment-deposit')").run();
  assert.deepEqual(old.prepare('SELECT type, amountCents, lastLookAt FROM payment_links ORDER BY id').all(), [
    { type: 'full', amountCents: 500, lastLookAt: 'x' }, { type: 'installment-deposit', amountCents: 0, lastLookAt: null },
  ]);
  assert.ok(old.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_payment_links_reservation'").get());
  assert.equal(allowInstallmentDepositLinks(old), false, 'idempotent');
});

// specs/payments/online-payment-notices.md rule 4b — the Acompte of a devis paid in three installments is announced and listed like any online payment.
test('rule 4b — a paid `installment-deposit` link is announced « Acompte reçu (en plusieurs fois) » and listed in « Paiements reçus »', async () => {
  const { paymentNotice } = require('../domains/payments/utils/paymentNotices');
  const { listReceived } = require('../domains/payments/utils/paymentsReceived');
  const id = sentDevis();
  const link = await ensureInstallmentDepositLink(depsOf(provider()), id);
  const notice = paymentNotice({ type: 'installment-deposit', amountCents: link.amountCents, stay: { id: 5, firstName: 'Camille', lastName: 'Registre', propertyName: 'Gîte', startDate: inDays(200), endDate: inDays(203) } });
  assert.match(notice.title, /^Acompte reçu \(en plusieurs fois\) · /);
  await processPaidLink({ database: db, devisModel, paymentLinksModel, link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: 'pay_4b', paidAt: new Date().toISOString() }, checkConflict: () => false });
  assert.ok(listReceived(db).some((line) => line.bucketLabel === 'Acompte (en plusieurs fois)'));
});
