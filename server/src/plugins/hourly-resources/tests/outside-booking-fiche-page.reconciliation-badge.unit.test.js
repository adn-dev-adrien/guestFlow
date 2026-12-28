// specs/resources/outside-booking-fiche-page.md rule 30 — the visit's ledger row carries « À rapprocher » / « Rapproché »: a confirmed card batch records the outside-sale payments its credit counted
// (`bank_reconciliation_sale_payments`), « Défaire » takes them back, a Mollie link payment is covered by the confirmed credit of its immediate tranche, cash shows nothing. The proposals themselves
// (which exist, their amounts, their reasons) are those of reconciliation rule 31.
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../../sdk/testing');
const f = require('./ficheFixture');

f.watchBank();
const standaloneSale = require('../../../domains/payments/utils/standaloneSale');

const reco = optionalPlugin(() => require('../../online-payment/tests/reconciliationFixture'));
const skip = { skip: skipWithout(['online-payment']) };

const itemsOf = (controller) => ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items);
// payment-row-status rule 6 — the bank state is the row's own: its colour and its `bank`, no separate badge.
const badgeOf = async (id, index = 0) => { const { tone, bank } = f.paidRows((await f.callPage('getFiche', { id })).body.fiche.ledger)[index]; return { tone, bank: bank.state }; };
const PENDING = { tone: 'pending', bank: 'awaited' };
const DONE = { tone: 'done', bank: 'done' };
const NONE = { tone: 'done', bank: 'none' };

/** A visit paid by card `daysAgo` days ago, a stay paid 100 € by card that day, and the day's card batch credit of both. */
async function batchOfTheDay({ visitCents = 4000, credited = 14000 } = {}) {
  reco.reset();
  reco.db.prepare('DELETE FROM bank_reconciliation_sale_payments').run();
  reco.db.prepare("DELETE FROM payment_allocations WHERE documentRef LIKE 'standalone:%'").run();
  reco.db.prepare('DELETE FROM standalone_sale_payments').run();
  reco.db.prepare('DELETE FROM reservations').run();
  const day = reco.dayAt(-12);
  f.setNow(`${reco.TODAY}T10:00:00Z`);
  const id = f.book();
  await f.callPage('writeSale', { id, body: { session: { adjustedCents: visitCents } } });
  const paid = await f.callPage('pay', { id, body: { paidAt: day, tenders: f.card(visitCents), shortfall: null } });
  assert.equal(paid.code, 200);
  const stay = reco.addReservation({ finalPrice: 100, depositAmount: 0, balanceAmount: 100, balancePaid: 1, balancePaidDate: day, startDate: reco.dayAt(-20), endDate: reco.dayAt(-18) });
  const { controller, transactions } = reco.build({ startDate: reco.dayAt(-60) });
  transactions.upsertMany([{
    id: 'batch', amountCents: credited, currency: 'EUR', settledAt: `${day}T08:00:00.000Z`, operationType: 'income', label: 'Paiements facturés',
    counterpartyName: 'Paiements facturés', reference: `Paiements-En-Personne-${day.split('-').reverse().join('-')}`,
  }], { bankAccountId: 'acc-1' });
  const item = itemsOf(controller).find((i) => i.reservation.id === stay && i.ledgerKey === 'balance');
  return { id, controller, item, stay };
}

test('rule 30 — a card payment is « À rapprocher » until its day\'s batch is confirmed, then « Rapproché »; « Défaire » puts it back', skip, async () => {
  const { id, controller, item } = await batchOfTheDay();
  assert.deepEqual(await badgeOf(id), PENDING);
  assert.equal(item.proposal.source, 'card-batch');
  const answer = controller.confirmAll({ proposalIds: [item.proposal.id], user: reco.USER });
  assert.equal(answer.body.confirmed.length, 1);
  const rows = reco.db.prepare('SELECT transactionId, amountCents FROM bank_reconciliation_sale_payments').all();
  assert.deepEqual(rows, [{ transactionId: 'batch', amountCents: 4000 }]);
  assert.deepEqual(await badgeOf(id), DONE);
  assert.equal(controller.undo({ transactionId: 'batch', user: reco.USER }).status, 200);
  assert.equal(reco.db.prepare('SELECT COUNT(*) AS n FROM bank_reconciliation_sale_payments').get().n, 0);
  assert.deepEqual(await badgeOf(id), PENDING);
});

test('rule 30 — the proposals are those of rule 31: same allocation, same reason, same confidence', skip, async () => {
  const { item } = await batchOfTheDay();
  assert.deepEqual(item.proposal.allocations.map((a) => a.amountCents), [10000]);
  assert.equal(item.proposal.reason, 'Paiements par carte sur place du jour, dont 1 vente hors séjour (40,00 €)');
  assert.equal(item.proposal.confidence, 'probable');
});

test('rule 30 — a cash payment shows no badge, whatever the reconciliation does', skip, async () => {
  f.setNow(`${f.DAY}T10:00:00Z`);
  const id = f.book();
  await f.callPage('pay', { id, body: { paidAt: f.DAY, tenders: f.cash(5000), shortfall: null } });
  assert.deepEqual(await badgeOf(id), NONE);
});

test('rule 30 — a Mollie link payment is « Rapproché » once the credit of its immediate tranche is confirmed', skip, async () => {
  reco.reset();
  f.setNow(`${f.DAY}T10:00:00Z`);
  const id = f.book();
  await f.call('commit', { id, body: {} });
  const saleId = f.visits.saleIdOf(f.row(id));
  standaloneSale.receive(saleId, { method: 'card', amountCents: 5000, paidAt: f.DAY, source: 'payment-link:73' });
  assert.deepEqual(await badgeOf(id), PENDING);
  const key = `sale:standalone:${saleId}:${f.DAY}:link-73`;
  reco.db.prepare(`INSERT INTO mollie_payment_splits (sourceType, sourceKey, reservationId, ledgerKey, grossCents, immediateCents, reserveCents, ratePercent, holdDays, paidAt, createdAt)
    VALUES ('link', '73', NULL, ?, 5000, 4000, 1000, 20, 60, ?, ?)`).run(key, f.DAY, f.DAY);
  assert.deepEqual(await badgeOf(id), PENDING, 'a split alone is not a confirmed credit');
  reco.db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt) VALUES (?, 0, ?, 4000, ?)').run('mollie-credit', `${key}#immediat`, f.DAY);
  assert.deepEqual(await badgeOf(id), DONE);
});
