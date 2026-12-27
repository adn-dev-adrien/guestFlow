// specs/payments/reservation-payment-ledger.md rule 43 and specs/accounting/accountant-accounting-export.md rule 42 — the « écriture ne portant que la taxe » notice follows the tourist-tax account through its plan role, never its number.
const test = require('node:test');
const assert = require('node:assert/strict');

const { __test } = require('../controller');

const entries = [{ direction: 'sale', reservationId: 1, kind: 'balance', libelle: 'A', paidDate: '2026-12-01', encaissementTtc: 10, lines: [{ compte: 'CA', debit: 10 }, { compte: '46710100', credit: 10 }] }]; // date-literal-ok — a payload date, compared with nothing of today

test('a plan that renames the tourist-tax account keeps the tax-only notice; the default number no longer matches', () => {
  assert.equal(__test.taxOnlyEntries(entries, { touristTaxAccount: '46710100' }).length, 1);
  assert.deepEqual(__test.taxOnlyEntries(entries), []);
});
