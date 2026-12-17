// specs/payments/single-payment-at-check-in.md §3.3 rule 13 — the « Encaissements du mois » table shows ONE line per collection, and the amount
// on it is the bank movement: the server adds it up (fat backend), the page only renders it.
const test = require('node:test');
const assert = require('node:assert/strict');

const { __test: { withGroupTotals } } = require('../controller');

const GROUP = { id: '22281:2026-08-31', at: '2026-08-31', cash: false, total: 281.98 }; // date-literal-ok: a payload date shown or grouped, compared with nothing of today
const row = (over = {}) => ({ reservationId: 22281, kind: 'balance', encaissement: 231.98, net: 231.98, commission: null, paymentGroup: null, ...over });

test('the rows of one collection carry its total encaissement, net and commission', () => {
  const rows = withGroupTotals([
    row({ encaissement: 231.98, net: 211.98, commission: 20, paymentGroup: GROUP }),
    row({ kind: 'endOfStayComplement', encaissement: 50.0, net: 45.01, commission: 4.99, paymentGroup: GROUP }),
  ]);
  for (const r of rows) assert.deepEqual([r.groupEncaissement, r.groupNet, r.groupCommission], [281.98, 256.99, 24.99]);
});

test('no commission on any row of the group: the group commission is null, not 0', () => {
  const rows = withGroupTotals([row({ paymentGroup: GROUP }), row({ kind: 'complement', encaissement: 50, net: 50, paymentGroup: GROUP })]);
  assert.equal(rows[0].groupCommission, null);
  assert.equal(rows[0].groupEncaissement, 281.98);
});

test('a row without group, or alone in its group, carries no group total', () => {
  const [plain, lone] = withGroupTotals([row(), row({ reservationId: 9, paymentGroup: { ...GROUP, id: '9:2026-08-31' } })]);
  assert.ok(!('groupEncaissement' in plain));
  assert.ok(!('groupEncaissement' in lone));
});

test('cents add up without float drift', () => {
  const rows = withGroupTotals([row({ encaissement: 0.1, net: 0.1, paymentGroup: GROUP }), row({ encaissement: 0.2, net: 0.2, paymentGroup: GROUP })]);
  assert.equal(rows[0].groupEncaissement, 0.3);
});
