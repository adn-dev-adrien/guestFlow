// specs/payments/payment-row-status.md rules 6-11, 13 — the plugin tells the paid rows of a stay's ledger what the bank says of them (`ledgerBankStates`),
// and the fiche's card draws only the lines that ask for an action.
const test = require('node:test');
const assert = require('node:assert/strict');
const { USER, addReservation, credit, build, reset, dayAt } = require('./reconciliationFixture');
const { bankStateOf } = require('../reconciliation/receiptStates');

test.beforeEach(() => { reset(); });

const paidBalance = (over = {}) => addReservation({
  platform: 'direct', finalPrice: 700, balanceAmount: 700, balancePaid: 1, balancePaidDate: dayAt(-3), depositAmount: 0, ...over,
});

test('rule 7 — a collected échéance the account has not shown yet is awaited; reconciled, it is done with the day of the credit', () => {
  const id = paidBalance();
  const { controller, transactions } = build();
  assert.deepEqual(controller.ledgerBankStates(id).rows.balance, { state: 'awaited', label: 'attendu en banque' });
  transactions.upsertMany([credit('t1', 70000, { counterpartyName: 'Dupont' })], { bankAccountId: 'acc-1' });
  const proposal = controller.buildFicheBlock({ id }).lines[0].proposal;
  controller.confirm({ transactionId: 't1', allocations: proposal.allocations, user: USER });
  const { state, label } = controller.ledgerBankStates(id).rows.balance;
  assert.equal(state, 'done');
  assert.match(label, /^Rapproché le \d{2}\/\d{2}/);
});

test('rule 11 — a bank gap colours the row with the reconciliation\'s own words', () => {
  assert.deepEqual(bankStateOf({ state: 'recorded_not_received', stateLabel: 'Saisi, rien sur le compte' }), { state: 'gap', label: 'Saisi, rien sur le compte', tone: 'gap' });
  assert.deepEqual(bankStateOf({ state: 'amount_gap', stateLabel: 'Écart de montant' }).tone, 'gap');
  assert.equal(bankStateOf({ state: 'date_gap', stateLabel: 'Date à corriger' }).tone, 'warning');
  assert.equal(bankStateOf({ state: 'proposed', stateLabel: 'À confirmer' }).state, 'awaited');
});

test('rule 9 — the bank reconciliation off (no start date), nothing is awaited', () => {
  const id = paidBalance();
  const { controller } = build({ startDate: '' });
  assert.equal(controller.ledgerBankStates(id), null);
});

test('rule 13 — the fiche block keeps only the lines that ask for an action: none once everything is reconciled, only the footer while a due is awaited', () => {
  const id = paidBalance();
  const { controller, transactions } = build();
  assert.deepEqual(controller.buildFicheBlock({ id }).lines, [], 'awaited, nothing to act on: no line, only the card\'s footer');
  transactions.upsertMany([credit('t1', 70000, { counterpartyName: 'Dupont' })], { bankAccountId: 'acc-1' });
  const [line] = controller.buildFicheBlock({ id }).lines;
  assert.ok(line.proposal, 'a proposal to confirm asks for an action');
  controller.confirm({ transactionId: 't1', allocations: line.proposal.allocations, user: USER });
  assert.equal(controller.buildFicheBlock({ id }), null);
});

test('rule 14 — the reconciliation page and the home are unchanged: the awaited échéance is still a receipt of the page, with no gap counted at home', () => {
  const id = paidBalance();
  const { controller } = build();
  const waiting = ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items).filter((i) => i.reservation.id === id);
  assert.deepEqual(waiting.map((i) => [i.ledgerKey, i.state]), [['balance', 'waiting']]);
  assert.equal(controller.attention().gaps, 0);
});
