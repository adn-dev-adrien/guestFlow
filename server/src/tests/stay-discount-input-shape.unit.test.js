// specs/devis/devis-discount-line.md rule 5 (a refused value is never saved) — the fields are judged for shape before the engine judges the figure — loop-dec finance-devis-7.
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateStayFinance, financeErrorBody } = require('../domains/pricing/utils/financeValidation');
const { stayDiscountOf, stayDiscountFields } = require('../domains/pricing/utils/stayDiscountInput');

test('rule 5 — a boolean, an array or an object as the value, a non-text mode or label is a 400, nothing written', () => {
  for (const value of [true, false, [5], { a: 1 }]) {
    const code = validateStayFinance({ stayDiscountMode: 'percent', stayDiscountValue: value });
    assert.ok(code, `value ${JSON.stringify(value)} is refused`);
    assert.equal(financeErrorBody(code).code, code);
  }
  assert.ok(validateStayFinance({ stayDiscountMode: ['percent'], stayDiscountValue: 5 }), 'array mode');
  assert.ok(validateStayFinance({ stayDiscountMode: 'percent', stayDiscountValue: 5, stayDiscountLabel: ['x'] }), 'array label');
  assert.ok(validateStayFinance({ stayDiscountMode: 'percent', stayDiscountValue: 5, stayDiscountLabel: 7 }), 'number label');
});

test('rule 5 — the shapes the fiche sends pass: number, numeric text, blank, null, absent, a text label', () => {
  for (const value of [5, '5', '5,5', '', null, undefined, 0]) {
    assert.equal(validateStayFinance({ stayDiscountMode: 'percent', stayDiscountValue: value, stayDiscountLabel: 'Fidélité' }), null);
  }
  assert.equal(validateStayFinance({ stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null }), null);
  assert.equal(validateStayFinance({}), null);
});

test('rule 5 — a stored value is built from a request only when it is a plain number or text: true is not 1 %, [5] is not 5 %', () => {
  assert.deepEqual(stayDiscountFields({ stayDiscountMode: 'percent', stayDiscountValue: true }), { stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null });
  assert.deepEqual(stayDiscountFields({ stayDiscountMode: 'percent', stayDiscountValue: [5] }), { stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null });
  assert.equal(stayDiscountOf({ stayDiscountMode: 'percent', stayDiscountValue: [5], stayDiscountLabel: ['x'] }).label, '');
  assert.deepEqual(stayDiscountFields({ stayDiscountMode: 'percent', stayDiscountValue: 5, stayDiscountLabel: ['x'] }).stayDiscountLabel, null);
});
