// specs/accounting/qonto-online-payouts.md rules 8-9 (2026-12-24) — a « Paiements en ligne » credit that one combination of payments
// alone makes is confirmed by the server; an ambiguous or contested one waits for the operator. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, USER, dayAt, build, reset, addReservation, credit, row,
} = require('./reconciliationFixture');
const paymentLinks = require('../../../domains/payments/models/paymentLinksModel');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const { QONTO_ACQUIRING_SINCE, setAcquiringSinceForTests } = require('../reconciliation/qontoAcquiring');

setAcquiringSinceForTests(QONTO_ACQUIRING_SINCE);

test.beforeEach(() => {
  reset();
  db.prepare('DELETE FROM payment_links WHERE saleRef IS NOT NULL').run();
});

const paidDay = dayAt(-3);
let sequence = 0;

function saleLink(cents, day = paidDay) {
  sequence += 1;
  db.prepare(`INSERT INTO payment_links (reservationId, saleRef, type, provider, providerLinkId, url, amountCents, currency, status, createdAt, paidAt, providerPaymentId)
    VALUES (NULL, ?, 'complement', 'qonto', ?, 'u', ?, 'EUR', 'paid', datetime('now'), ?, ?)`)
    .run(`standalone:${sequence}`, `LG${sequence}`, cents, `${day}T10:00:00Z`, `pay-g${sequence}`);
}

function stayLink(cents) {
  const reservationId = addReservation({
    startDate: dayAt(-13), endDate: dayAt(-8), finalPrice: cents / 100, balanceAmount: cents / 100, balancePaid: 1, balancePaidDate: paidDay,
  });
  const link = paymentLinks.create({ reservationId, type: 'balance', amountCents: cents, provider: 'qonto', providerLinkId: `G${reservationId}`, url: 'u', status: 'open' });
  paymentLinks.markPaid(link.id, { providerPaymentId: `pay-s${reservationId}`, paidAt: `${paidDay}T10:00:00Z` });
  return reservationId;
}

/** The « Paiements en ligne » credit of `batchDay` (default: the day after the payments). */
function online(id, cents, batchDay = addDaysToIsoDate(paidDay, 1)) {
  return credit(id, cents, {
    settledAt: `${batchDay}T06:00:00.000Z`, operationType: 'card_acquirer_online_payout', label: 'Paiements en ligne', counterpartyName: 'Paiements en ligne',
    reference: `Paiements-En-Ligne-${batchDay.slice(8, 10)}-${batchDay.slice(5, 7)}-${batchDay.slice(0, 4)}`,
  });
}

async function read(credits) {
  const { controller, transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany(credits, { bankAccountId: 'acc-1' });
  const { body } = await controller.readNow({ view: 'done' });
  return { controller, body };
}
const lines = () => db.prepare('SELECT transactionId, reservationId, amountCents, auto, groupId FROM bank_reconciliation_lines ORDER BY transactionId, amountCents').all();

test('rules 8-9 — two sales paid the day before and credited together are confirmed alone, as one group', async () => {
  saleLink(8700);
  saleLink(5500);
  const { body } = await read([online('g', 14200)]);
  assert.equal(body.autoConfirmed.count, 2);
  const stored = lines();
  assert.deepEqual(stored.map((l) => [l.transactionId, l.amountCents, l.auto]), [['g', 5500, 1], ['g', 8700, 1]]);
  assert.ok(stored[0].groupId);
  assert.equal(stored[0].groupId, stored[1].groupId);
});

test('rule 9 — a stay and a sale of one credit are confirmed; « Défaire » takes the group back for good', async () => {
  const reservationId = stayLink(6000);
  saleLink(5500);
  const { controller } = await read([online('g', 11500)]);
  assert.deepEqual(lines().map((l) => [l.reservationId, l.amountCents]), [[0, 5500], [reservationId, 6000]]);
  assert.equal(row(reservationId).balancePaid, 1);
  assert.equal(controller.undo({ transactionId: 'g', user: USER }).status, 200);
  assert.deepEqual(lines(), []);
  // A fresh controller: the same one refuses a second read within a minute.
  const again = await build({ startDate: dayAt(-30) }).controller.readNow({ view: 'done' });
  assert.equal(again.status, 200);
  assert.deepEqual(lines(), [], 'never confirmed again by the server');
});

test('rule 8 — two combinations make the credit: it is proposed, never confirmed alone', async () => {
  [8700, 5500, 5500].forEach((cents) => saleLink(cents));
  await read([online('g', 14200)]);
  assert.deepEqual(lines(), []);
});

test('rule 8 — a larger combination that also makes the credit is enough to wait', async () => {
  [9000, 5000, 6000, 4000, 4000].forEach((cents) => saleLink(cents));
  await read([online('g', 14000)]);
  assert.deepEqual(lines(), [], '9000 + 5000, or 6000 + 4000 + 4000');
});

test('rule 9 — a payment two grouped credits are proposed leaves both to the operator', async () => {
  [8700, 5500, 3000].forEach((cents) => saleLink(cents));
  await read([online('g', 14200), online('h', 8500, addDaysToIsoDate(paidDay, 2))]);
  assert.deepEqual(lines(), [], '8700 + 5500 and 5500 + 3000 share the 5500 payment');
});

test('rule 9 — a group and a single credit claiming the same payment both wait', async () => {
  [8700, 5500].forEach((cents) => saleLink(cents));
  await read([online('g', 14200), online('h', 5500, addDaysToIsoDate(paidDay, 2))]);
  assert.deepEqual(lines(), []);
});
