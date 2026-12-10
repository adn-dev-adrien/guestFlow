// specs/accounting/accounting-books-the-money-collected.md rule 19 (D-L2-12), specs/accounting/accountant-accounting-export.md rule 40 and specs/accounting/accounting-synthesis.md rule 4 — the zero-money entry of a
// tourist tax that fell is an entry of the month's journal: the synthesis counts it as an entry, never as a payment, and its checks stay balanced.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');

const m = require('../../../tests/moneyLedgerFixture');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const { create: createAccountingModel } = require('../accountingModel');
const { create: createAccountingController } = require('../controller');

const { db, TODAY } = m;
registry.reset();
registry.configure({ isActive: () => true, allows: () => true });
require('..').register(createContext('accounting-export', { db }));
const routes = registry.ensure('accounting-export').routes;
const handler = (method, path) => routes.find((r) => r.method === method && r.path === path).handlers.at(-1);

function synthesis(query) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} };
  handler('get', '/api/accounting/synthesis')({ query, headers: { 'sec-fetch-site': 'same-origin' } }, res);
  return res;
}
const journal = () => {
  let body = null;
  const res = { setHeader() {}, status() { return res; }, json(b) { body = b; return res; } };
  createAccountingController(createAccountingModel(db)).salesJson({ query: { year: Number(TODAY.slice(0, 4)), month: Number(TODAY.slice(5, 7)) } }, res);
  return body;
};

test('the synthesis of the month counts the zero-money entry as an entry, never as a payment, and stays balanced', async () => {
  const stay = m.fiche(m.NO_ACOMPTE, 'direct', { adults: 3 });
  m.pay(stay.id, m.S);
  const before = synthesis({ period: 'month', month: TODAY.slice(0, 7) });
  await m.put(stay, { adults: 2 });
  const after = synthesis({ period: 'month', month: TODAY.slice(0, 7) });
  assert.equal(after.statusCode, 200);
  assert.equal(after.body.counts.entries, journal().totals.entriesCount);
  assert.equal(after.body.counts.entries, before.body.counts.entries + 1);
  assert.equal(after.body.counts.payments, before.body.counts.payments, 'no money moved');
  assert.equal(after.body.kpis.collected.amount, before.body.kpis.collected.amount);
  assert.equal(after.body.checks.balanced.status, 'ok');
});
