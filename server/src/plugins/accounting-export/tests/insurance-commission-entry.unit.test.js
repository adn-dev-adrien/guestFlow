// specs/plugins/meetch-cancellation-insurance.md rule 39, specs/accounting/accountant-accounting-export.md rule 44 — an insurance commission in the
// journal: two lines, no VAT, the plan's accounts, and its reference in the sales connector.
const { requirePlugins } = require('../../../tests/optionalPlugin');

if (!requirePlugins(['online-payment'])) return;

const test = require('node:test');
const assert = require('node:assert/strict');

const { testDb } = require('../../../tests/testDb');
const { entryToRows, entryToStructured } = require('../accountingExport');
const { __test: { mollieEntries } } = require('../controller');
const { createSalesOfMonth } = require('../salesOfMonth');
const { buildSalesExport } = require('../../online-payment/reconciliation/salesExport');

const bookingOf = (found) => mollieEntries({ mollieByMonth: () => ({ entries: found, unattached: [], clearing: null }) }, {}).entries;

test('the entry: debit the insurer, credit the commission account of the plan, no VAT; a reversal swaps the sides', () => {
  const movement = { kind: 'insuranceCommission', id: 7, date: '2027-06-01', amountCents: 454, reference: 'MT1', reservationId: 3, client: { firstName: 'Jeanne', lastName: 'Durand' } }; // date-literal-ok: fixed input of a pure function.
  const [up, down] = bookingOf([movement, { ...movement, id: 8, amountCents: -454 }]);
  const cells = (entry, plan) => entryToRows(entry, plan).map((r) => [r[5], r[6], r[7], r[8], r[12]]);
  assert.deepEqual(cells(up), [['COMMISSION ASSURANCE JEANNE DURAND', '46720000', 4.54, 0, ''], ['COMMISSION ASSURANCE JEANNE DURAND', '70820000', 0, 4.54, '']]);
  assert.deepEqual(cells(down).map((r) => r.slice(1, 4)), [['46720000', 0, 4.54], ['70820000', 4.54, 0]]);
  assert.deepEqual(cells(up, { insurancePremiumAccount: '46730000', insuranceCommissionAccount: '70620000' }).map((r) => r[1]), ['46730000', '70620000']);
  assert.equal(cells(bookingOf([{ ...movement, reservationId: null, client: undefined }])[0])[0][0], 'COMMISSION ASSURANCE MT1');
  const card = entryToStructured(down);
  assert.deepEqual([card.direction, card.reversed, card.balanced, card.stayShare], ['insuranceCommission', true, true, null]);
  assert.deepEqual(card.lines.map((l) => l.accountLabel), ['Prime d’assurance annulation', 'Commission d’assurance']);
});

test('the sales connector sends it balanced, under its own reference', () => {
  const found = [{ kind: 'insuranceCommission', id: 7, date: '2027-06-01', amountCents: 454, reference: 'MT1', reservationId: 3, client: { firstName: 'Jeanne', lastName: 'Durand' } }]; // date-literal-ok: fixed input of a pure function.
  const model = { bankDatabase: () => testDb(), encaissementsByMonth: () => [], mollieByMonth: () => ({ entries: found, unattached: [], clearing: null }) };
  const { entries } = createSalesOfMonth({ model, plan: () => ({}) })({ year: 2027, month: 6 });
  const sent = buildSalesExport({ month: '2027-06', entries: entries.map((e) => ({ ...e, resolved: {} })), log: assert.fail }).entries;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].pieceRef, 'COMA7-2706');
  assert.deepEqual(sent[0].lines.map((l) => [l.account, l.debitCents, l.creditCents]), [['46720000', 454, 0], ['70820000', 0, 454]]);
});
