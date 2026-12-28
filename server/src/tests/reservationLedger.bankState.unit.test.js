// specs/payments/payment-row-status.md rules 6-12, 15-18 — `decorateLedger` colours the paid rows of a stay's ledger with what the plugins say of the bank and names their source.
// It changes `tone`, `stateLabel` and adds `bank`; nothing else of a row, and nothing at all without a provider: the ledger finance, the exports and the reconciliation read is untouched.
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { decorateLedger } = require('../domains/payments/utils/pluginLedgerTranches');

test.beforeEach(() => { registry.reset(); registry.configure({ isActive: () => true, allows: () => true }); });
test.afterEach(() => { registry.reset(); });

const paid = (key, amount, stateLabel, extra = {}) => ({
  key, label: key, amount, amountCents: amount * 100, state: 'paid', tone: 'done', stateLabel, action: null, paidCents: amount * 100, remainingCents: 0, ...extra,
});
const ledger = () => ({
  rows: [
    paid('deposit', 100, 'Perçu le 04/12 · Espèces'),
    paid('balance', 240, 'Perçu le 26/12 · Virement'),
    paid('installment-2', 50, 'Perçu le 20/12 · plusieurs moyens', { split: { settlements: [{ lines: [{ label: 'CB 30,00 €' }, { label: 'Bon cadeau BC-2412 20,00 €' }] }] } }),
    { key: 'complement', label: 'Complément', amount: 10, amountCents: 1000, state: 'due', tone: 'due', stateLabel: 'À percevoir' },
  ],
  closing: { label: 'Reste à percevoir', amount: 10, tone: 'due' },
  remaining: 10,
});
const provide = (rows) => createContext('online-payment', { db: null }).ledgerBankStates(() => ({ rows }));
const strip = (rows) => rows.map(({ tone, stateLabel, bank, ...figures }) => figures);

test('without a provider the ledger is returned as it is (rule 17), but a payment in several tenders is named (rule 15)', () => {
  const before = ledger();
  const after = decorateLedger(before, 12);
  assert.deepEqual(strip(after.rows), strip(before.rows));
  assert.deepEqual(after.rows.map((r) => r.tone), before.rows.map((r) => r.tone));
  assert.equal(after.rows[2].stateLabel, 'Perçu le 20/12 · CB + Bon cadeau BC-2412');
  assert.equal(after.rows[2].bank, undefined);
  const plain = { rows: [paid('balance', 240, 'Perçu le 26/12 · Virement')], closing: { label: 'Tout est perçu', amount: null, tone: 'done' } };
  assert.equal(decorateLedger(plain, 12), plain, 'nothing to say: the very same object');
});

test('rule 15 — a paid row with no tender recorded says « moyen non saisi », awaited or not', () => {
  const bare = () => ({ rows: [paid('balance', 240, 'Perçu le 26/12')], closing: { label: 'Tout est perçu', amount: null, tone: 'done' } });
  assert.equal(decorateLedger(bare(), 12).rows[0].stateLabel, 'Perçu le 26/12 · moyen non saisi');
  provide({ balance: { state: 'awaited', label: 'attendu en banque' } });
  assert.equal(decorateLedger(bare(), 12).rows[0].stateLabel, 'Perçu le 26/12 · moyen non saisi — attendu en banque');
});

test('rules 6-8 — awaited turns the row blue, done keeps it green and names the credit, a gap turns it red; a row not named stays green', () => {
  provide({
    balance: { state: 'awaited', label: 'attendu en banque' },
    deposit: { state: 'gap', label: 'Saisi, rien sur le compte', tone: 'gap' },
    'installment-2': { state: 'done', label: 'Rapproché le 27/12' },
  });
  const out = decorateLedger(ledger(), 12).rows;
  assert.deepEqual([out[1].tone, out[1].bank.state, out[1].stateLabel], ['pending', 'awaited', 'Perçu le 26/12 · Virement — attendu en banque']);
  assert.deepEqual([out[0].tone, out[0].bank.state, out[0].stateLabel], ['gap', 'gap', 'Perçu le 04/12 · Espèces — Saisi, rien sur le compte']);
  assert.deepEqual([out[2].tone, out[2].stateLabel], ['done', 'Rapproché le 27/12 · CB + Bon cadeau BC-2412']);
  assert.deepEqual([out[3].tone, out[3].bank], ['due', undefined], 'a row still to collect is never touched');
});

test('rule 9-10 — a row the plugin does not name (cash, no reconciliation) stays green; a date to correct is a warning', () => {
  provide({ balance: { state: 'gap', label: 'Date à corriger', tone: 'warning' } });
  const out = decorateLedger(ledger(), 12).rows;
  assert.deepEqual([out[0].tone, out[0].bank], ['done', undefined]);
  assert.equal(out[1].tone, 'warning');
});

test('rule 12 — everything collected but partly awaited: the closing line says how much, in the info tone', () => {
  provide({ balance: { state: 'awaited', label: 'attendu en banque' } });
  const settled = { ...ledger(), rows: ledger().rows.slice(0, 2), closing: { label: 'Tout est perçu', amount: null, tone: 'done' } };
  assert.deepEqual(decorateLedger(settled, 12).closing, { label: 'Tout est perçu · 240,00 € attendu en banque', amount: null, tone: 'pending' });
  assert.deepEqual(decorateLedger(ledger(), 12).closing, ledger().closing, 'a reste still to collect: the closing line is unchanged');
});

test('rules 16-18 — only tone, stateLabel and bank move: keys, states, amounts, paid and remaining figures and tenders are the ledger\'s own', () => {
  provide({ balance: { state: 'awaited', label: 'attendu en banque' }, deposit: { state: 'done', label: 'Rapproché le 05/12' }, 'installment-2': { state: 'gap', label: 'x', tone: 'gap' } });
  const before = ledger();
  const after = decorateLedger(before, 12);
  assert.deepEqual(strip(after.rows), strip(before.rows));
  assert.equal(before.rows[1].tone, 'done', 'the input ledger is not mutated');
  assert.equal(after.remaining, before.remaining);
});

test('a provider that throws leaves the rows as they were', () => {
  createContext('online-payment', { db: null }).ledgerBankStates(() => { throw new Error('boom'); });
  const quiet = [];
  const out = decorateLedger(ledger(), 12, { error: (m) => quiet.push(m) });
  assert.equal(quiet.length, 1);
  assert.equal(out.rows[1].tone, 'done');
});
