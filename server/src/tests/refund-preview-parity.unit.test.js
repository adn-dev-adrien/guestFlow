// specs/payments/refund-and-complement-math-on-the-server.md §7 — the equality table: the figures the dialog drew from its own arithmetic
// (`capOf`, `parseAmount`, `wholeUnits`, the total and the refusal of RefundDialog.jsx before this change), now what the server answers.
// The expected values are not re-derived here: they were obtained by running a verbatim copy of those client functions on each case.
const test = require('node:test');
const assert = require('node:assert/strict');
const { previewRefund } = require('../domains/pricing/utils/pricing/refunds/preview');
const { validateRefundPayload } = require('../domains/pricing/utils/pricing/refunds/judge');

const nbsp = (text) => String(text).replace(/ /g, ' ');
const line = (key, label, unitPrice, refundableTtc, availableTtc) => ({
  key, label, bucket: 'options', unitPrice, refundableTtc, availableTtc, vatRate: 0,
});
const LINES = [line('a', 'Petit-déjeuner', 9.99, 100, 100), line('b', 'Bain', 3, 50, 50), line('c', 'Hébergement', null, 600, 0)];

function ask(lines, body, { method = 'transfer', collectedTtc = 1000, refundableLines = LINES } = {}) {
  const full = { refundDate: '2026-12-18', method, lines, ...body }; // date-literal-ok: the request carries its own date
  const judged = validateRefundPayload(full, {
    refundableLines, finalPrice: 100000, touristTaxTotal: 0, vatRate: 0, today: '2026-12-18', liveCollectedTtc: collectedTtc, // date-literal-ok: the judge is given its own today
  });
  const answer = previewRefund({ body: full, refundableLines, collectedTtc, cancelled: null, judged: judged.error ? { refusal: judged } : judged });
  return { answer, judged, text: answer.refusal && nbsp(answer.refusal.text) };
}
const figures = (answer) => answer.lines.map((l) => [l.key, l.amountTtc, l.quantity, l.refused]);

test('(1) one line at exactly its ceiling is accepted', () => {
  const { answer, judged } = ask([{ key: 'a', amountTtc: 100 }]);
  assert.deepEqual([answer.totalTtc, figures(answer), answer.refusal, answer.canSubmit], [100, [['a', 100, null, false]], null, true]);
  assert.ok(judged.refund);
});

test('(2) one cent over its ceiling: refused, « dépasse le remboursable de 0,01 € »', () => {
  const { answer, text } = ask([{ key: 'a', amountTtc: 100.01 }]);
  assert.deepEqual([answer.totalTtc, figures(answer)], [100.01, [['a', 100.01, null, true]]]);
  assert.equal(text, 'Petit-déjeuner : dépasse le remboursable de 0,01 €.');
  assert.equal(answer.canSubmit, false);
});

test('(3) several lines 12,5 + 7,33 + a free 0,005 total 19,84', () => {
  const lines = [line('x', 'X', null, 100, 100), line('y', 'Y', null, 100, 100)];
  const { answer } = ask([{ key: 'x', amountTtc: 12.5 }, { key: 'y', amountTtc: 7.33 }, { label: 'Geste', bucket: 'options', amountTtc: 0.005 }], {}, { refundableLines: lines });
  assert.equal(answer.totalTtc, 19.84);
  assert.deepEqual(figures(answer), [['x', 12.5, null, false], ['y', 7.33, null, false], [null, 0.01, null, false]]);
});

test('(4) 1.005 rounds to 1,00 (float Math.round, as the client did)', () => {
  const { answer } = ask([{ key: 'x', amountTtc: 1.005 }], {}, { refundableLines: [line('x', 'X', null, 100, 100)] });
  assert.deepEqual([answer.totalTtc, figures(answer)], [1, [['x', 1, null, false]]]);
});

test('(5) quantity 3 × 9,99 is 29,97 and reads back 3 whole units', () => {
  const { answer } = ask([{ key: 'a', quantity: 3 }]);
  assert.deepEqual([answer.totalTtc, figures(answer)], [29.97, [['a', 29.97, 3, false]]]);
});

test('(6) 10,00 on a 3,00 unit is a free amount (quantity null)', () => {
  const { answer } = ask([{ key: 'b', amountTtc: 10 }]);
  assert.deepEqual(figures(answer), [['b', 10, null, false]]);
  assert.equal(answer.totalTtc, 10);
});

test('(7) caisse interne above the collected: a warning, the save stays possible', () => {
  const { answer } = ask([{ key: 'a', amountTtc: 30 }], {}, { method: 'internal', collectedTtc: 20 });
  assert.equal(answer.refusal.tone, 'warning');
  assert.equal(nbsp(answer.refusal.text), 'Dépasse l’encaissé de 10,00 €.');
  assert.deepEqual([answer.totalTtc, answer.canSubmit], [30, true]);
});

test('(8) a book means above the collected: an error with the excess', () => {
  const { answer, text } = ask([{ key: 'a', amountTtc: 30 }], {}, { collectedTtc: 20 });
  assert.equal(answer.refusal.tone, 'error');
  assert.equal(text, 'Dépasse l’encaissé de 10,00 €.');
  assert.deepEqual([answer.totalTtc, answer.canSubmit], [30, false]);
});

test('(9) availableTtc 0: « rien d’encaissé » on a book means, no refusal on the caisse interne', () => {
  const book = ask([{ key: 'c', amountTtc: 10 }]);
  assert.equal(book.text, 'Hébergement : rien d’encaissé sur cette ligne.');
  assert.deepEqual(figures(book.answer), [['c', 10, null, true]]);
  const cash = ask([{ key: 'c', amountTtc: 10 }], {}, { method: 'internal' });
  assert.deepEqual([cash.answer.refusal, figures(cash.answer), cash.answer.canSubmit], [null, [['c', 10, null, false]], true]);
});

test('(10) a negative or unreadable quantity is refused by the judge as an invalid amount; two lines add up (10 + 3 = 13)', () => {
  for (const quantity of [-1, 1.5, 'abc']) {
    const { judged, answer } = ask([{ key: 'a', quantity }]);
    assert.equal(judged.code, 'REFUND_INVALID_AMOUNT', String(quantity));
    assert.deepEqual([answer.totalTtc, answer.canSubmit], [0, false]);
  }
  const next = ask([{ key: 'a', quantity: -1 }, { key: 'b', amountTtc: 3 }]);
  assert.equal(next.answer.refusal.code, 'REFUND_INVALID_AMOUNT');
  const sum = ask([{ key: 'a', amountTtc: 10 }, { key: 'b', amountTtc: 3 }]);
  assert.deepEqual([sum.answer.totalTtc, figures(sum.answer)], [13, [['a', 10, null, false], ['b', 3, 1, false]]]);
});
