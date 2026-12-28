// specs/payments/payment-row-status.md rules 6-11, 13 — a row paid through a split payment (settlement) or a Mollie link tells what the bank says of it:
// the least advanced of the receipts that paid it; the card draws only a footer when nothing asks for an action but a due is awaited.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, USER, addReservation, credit, build, reset, dayAt,
} = require('./reconciliationFixture');
const { paidStay } = require('./mollieFixture');
const { bankRowsOf } = require('../reconciliation/ledgerBankStates');
const settlements = require('../../../domains/payments/models/paymentSettlementsModel');

test.beforeEach(() => { reset(); db.prepare('DELETE FROM payment_settlements WHERE reservationId >= 100').run(); });

const PAID = dayAt(-3);
const split = (lines, over = {}) => {
  const id = addReservation({ balanceAmount: 700, balancePaid: 1, balancePaidDate: PAID });
  settlements.insert({
    reservationId: id, targetKind: 'bucket', targetKey: 'balance', paidDate: PAID, dueCents: 70000, shortfallCents: 0, shortfallKind: null,
    parts: [{ kind: 'balance', key: 'balance', amountCents: 70000 }], lines, ...over,
  });
  return id;
};
const confirmFirst = (controller, id, transactionId) => {
  const [line] = controller.buildFicheBlock({ id }).lines;
  controller.confirm({ transactionId, allocations: line.proposal.allocations, user: USER });
};

test('rule 7 — card + gift voucher: the row is awaited until the card part is on the account, then done', () => {
  const id = split([{ method: 'card', amountCents: 40000 }, { method: 'holidayVoucher', amountCents: 30000 }]);
  const { controller, transactions } = build();
  assert.equal(controller.ledgerBankStates(id).rows.balance.state, 'awaited');
  transactions.upsertMany([credit('c1', 40000, { counterpartyName: 'Dupont' })], { bankAccountId: 'acc-1' });
  confirmFirst(controller, id, 'c1');
  assert.equal(controller.ledgerBankStates(id).rows.balance.state, 'done');
});

test('rule 7 — a dated cheque keeps the row awaited after the card part is reconciled, never greener than its least advanced receipt', () => {
  const id = split([{ method: 'cheque', amountCents: 50000, plannedBankDate: dayAt(5) }, { method: 'card', amountCents: 20000 }]);
  const { controller, transactions } = build();
  transactions.upsertMany([credit('c2', 20000, { counterpartyName: 'Dupont' })], { bankAccountId: 'acc-1' });
  confirmFirst(controller, id, 'c2');
  assert.equal(controller.ledgerBankStates(id).rows.balance.state, 'awaited');
});

test('rule 7 — transfer + cash: the transfer alone is awaited by the bank, the cash is not', () => {
  const id = split([{ method: 'transfer', amountCents: 50000 }, { method: 'cash', amountCents: 20000, internal: true }]);
  const { controller } = build();
  assert.equal(controller.ledgerBankStates(id).rows.balance.state, 'awaited');
});

test('rule 7 — a Mollie link: the row is awaited while its immediate tranche is, and the reserve alone never keeps it so', () => {
  const { reservationId } = paidStay({ cents: 70000, daysAgo: 3 });
  const { controller } = build();
  assert.equal(controller.ledgerBankStates(reservationId).rows.balance.state, 'awaited');
  const mollie = (key, state) => ({ paid: true, ledgerKey: key, state, stateLabel: '', bank: [], mollie: { ledgerRow: 'balance' } });
  const rows = bankRowsOf([mollie('balance#immediat', 'reconciled'), mollie('balance#retenue', 'waiting')], [], []);
  assert.equal(rows.balance.state, 'done');
  assert.equal(bankRowsOf([mollie('balance#immediat', 'late')], [], []).balance.state, 'gap');
});

test('rule 13 — nothing to act on, a collected due awaited: the block is the card\'s footer only; a read error alone asks nothing of an unrelated fiche', () => {
  const id = addReservation({ platform: 'direct', finalPrice: 700, balanceAmount: 700, balancePaid: 1, balancePaidDate: PAID, depositAmount: 0 });
  const { controller, store } = build();
  const block = controller.buildFicheBlock({ id });
  assert.deepEqual([block.lines, block.canLink, block.reservationId], [[], true, id]);
  store.set('reconciliationLastError', JSON.stringify({ message: 'boom' }));
  const nothing = addReservation({ finalPrice: 700, balanceAmount: 700, balancePaid: 0, depositAmount: 0 });
  assert.equal(controller.buildFicheBlock({ id: nothing }), null);
});

test('the two readers of one fiche share one pass, and a write between them is seen', () => {
  const id = addReservation({ platform: 'direct', finalPrice: 700, balanceAmount: 700, balancePaid: 1, balancePaidDate: PAID, depositAmount: 0 });
  const { controller, transactions } = build();
  assert.equal(controller.ledgerBankStates(id).rows.balance.state, 'awaited');
  transactions.upsertMany([credit('c3', 70000, { counterpartyName: 'Dupont' })], { bankAccountId: 'acc-1' });
  confirmFirst(controller, id, 'c3');
  assert.equal(controller.ledgerBankStates(id).rows.balance.state, 'done');
});
