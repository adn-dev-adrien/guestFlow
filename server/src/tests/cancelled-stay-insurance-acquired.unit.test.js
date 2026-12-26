// specs/payments/cancellation-insurance.md rule 38 and specs/payments/reservation-refunds.md rule 57 — a cancelled stay keeps its insurance line (premium + margin): the refund the fiche
// proposes is offered on every other line first and flags the insurance as acquired; a hand refund of the line stays possible.
const test = require('node:test');
const assert = require('node:assert/strict');
const { budget, refundable } = require('../domains/pricing/utils/pricing/refunds/refundable');

const insurance = (optionId, totalPrice, premiumCents) => ({ optionId, title: 'Assurance annulation', totalPrice, billedUnits: 1, offered: 0, insurancePremiumCents: premiumCents, insuranceMarginVatRate: 20 });
const lines = (collectedTtc, options, finalPrice) => refundable({
  finalPrice, touristTaxTotal: 0, vatRate: 10, options, nights: 3, cancelled: budget({ collectedTtc }),
});
const view = (rows) => rows.map((l) => [l.key, l.refundableTtc, Boolean(l.acquired)]);

test('rule 38 — fully paid, cancelled: everything else is offered in full, the insurance line is flagged acquired and stays tickable', () => {
  assert.deepEqual(view(lines(175, [insurance(5, 65, 5000)], 175)), [['accommodation', 110, false], ['opt:5', 65, true]]);
});

test('rule 38 — only part collected: the insurance gets what the other lines leave, never before them', () => {
  assert.deepEqual(view(lines(100, [insurance(5, 65, 5000)], 175)), [['accommodation', 100, false]]);
  assert.deepEqual(view(lines(150, [insurance(5, 65, 5000)], 175)), [['accommodation', 110, false], ['opt:5', 40, true]]);
});

test('rule 38 — a composed stay: both insured lines are acquired, ranked after the accommodation', () => {
  assert.deepEqual(view(lines(205, [insurance(5, 65, 5000), insurance(6, 30, 2000)], 205)), [['accommodation', 110, false], ['opt:5', 65, true], ['opt:6', 30, true]]);
  assert.deepEqual(view(lines(120, [insurance(5, 65, 5000), insurance(6, 30, 2000)], 205)), [['accommodation', 110, false], ['opt:6', 10, true]]);
});

test('rule 38 — a line without a split (static option) and a live stay are unchanged', () => {
  const plain = { optionId: 7, title: 'Petit-déjeuner', totalPrice: 65, billedUnits: 1, offered: 0 };
  assert.deepEqual(view(lines(175, [plain], 175)), [['accommodation', 110, false], ['opt:7', 65, false]]);
  const live = refundable({ finalPrice: 175, touristTaxTotal: 0, vatRate: 10, options: [insurance(5, 65, 5000)], nights: 3 });
  assert.deepEqual(view(live), [['accommodation', 110, false], ['opt:5', 65, false]]);
});
