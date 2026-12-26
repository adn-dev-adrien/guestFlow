// specs/accounting/accounting-synthesis.md rule 55 (loop dec3, accounting-export-3) — « Encaissé » counts the sales outside a stay
// (bath, voucher, counter) on their own line « Ventes hors séjour »; an avoir of such a sale is a refund. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_PATH = ':memory:';
const { ventilate, collectionUnits, collections, refundsOf } = require('../synthesis');

// date-literal-ok: fixed receipt dates of a pure synthesis, nothing compares them with today
const stay = { reservationId: 1, kind: 'balance', paidDate: '2026-12-03', client: { firstName: 'Anna', lastName: 'Lima' }, platform: 'direct',
  finalPrice: 550, encaissementTtc: 550, encaissementNetTtc: 550, taxTtc: 0, fraction: 1,
  buckets: [{ name: 'accommodation', ht: 500, vat: 50, ratePercent: 10 }] };
const bath = { reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey: 'bath-1', standaloneLabel: 'Bain nordique',
  // date-literal-ok: fixed receipt date of a pure synthesis
  paidDate: '2026-12-05', client: { firstName: '', lastName: '' }, encaissementTtc: 60, vatRatePercent: 20, piece: 'F-2026-001' };
// date-literal-ok: fixed receipt date of a pure synthesis
const avoir = { ...bath, kind: 'standaloneRefund', standaloneRole: 'refund', standaloneKey: 'bath-1-avoir', reason: 'Bain nordique', paidDate: '2026-12-06', encaissementTtc: 20, piece: 'A-2026-001' };

test('a sale outside a stay is collected money, on its own line of the breakdown by type', () => {
  const items = ventilate([stay, bath]);
  const money = collections(collectionUnits(items, () => 'recorded'));
  assert.equal(money.total, 610);
  assert.equal(money.payments, 2);
  const row = money.byType.find((r) => r.key === 'standalone');
  assert.deepEqual([row.label, row.count, row.amount], ['Ventes hors séjour', 1, 60]);
});

test('the avoir of a sale outside a stay is a refund, never a negative collection', () => {
  const items = ventilate([stay, bath, avoir]);
  assert.equal(collections(collectionUnits(items, () => 'recorded')).total, 610);
  assert.deepEqual(refundsOf(items), { count: 1, amount: 20 });
});
