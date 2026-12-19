// specs/payments/complement-payment-request.md rules 7-8 — when a save raises an already requested balance, and where the
// added lines go once the operator chose « Ajouter au complément ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { balanceRaiseQuestion, routeAddedLinesToComplement } = require('../domains/reservations/utils/balanceRaiseChoice');

const open = (type) => ({ type, status: 'open', basketJson: null });
const stored = { balanceAmount: 1200, balancePaid: 0 };

test('rule 7: an open balance request and a higher balance ask the question with both amounts', () => {
  assert.deepEqual(balanceRaiseQuestion({ stored, quote: { balanceAmount: 1380 }, links: [open('balance')], plan: null }), { balanceCents: 120000, addedCents: 18000 });
  assert.ok(balanceRaiseQuestion({ stored, quote: { balanceAmount: 1380 }, links: [open('full')], plan: null }));
});

test('rule 7: no question without a request, without a raise, once the balance is paid, or for a guest order link', () => {
  const quote = { balanceAmount: 1380 };
  assert.equal(balanceRaiseQuestion({ stored, quote, links: [], plan: null }), null);
  assert.equal(balanceRaiseQuestion({ stored, quote, links: [{ type: 'complement', status: 'open', basketJson: '{}' }], plan: null }), null);
  assert.equal(balanceRaiseQuestion({ stored, quote: { balanceAmount: 1200 }, links: [open('balance')], plan: null }), null);
  assert.equal(balanceRaiseQuestion({ stored: { ...stored, balancePaid: 1 }, quote, links: [open('balance')], plan: null }), null);
});

test('rule 8: an instalment plan is never asked', () => {
  assert.equal(balanceRaiseQuestion({ stored, quote: { balanceAmount: 1380 }, links: [open('balance')], plan: { id: 1 } }), null);
});

test('rule 7: only the lines this save adds are routed to the complement', () => {
  const routing = { options: new Map([[1, 0]]), resources: new Map(), optionLines: new Map(), resourceLines: new Map(), customs: [{ id: 5, description: 'Ménage', inComplement: 0 }] };
  const body = {
    options: [{ optionId: 1, quantity: 1 }, { optionId: 2, quantity: 1 }],
    resources: [{ resourceId: 9 }],
    customOptions: [{ customOptionId: 5, description: 'Ménage', price: 40, quantity: 1 }, { description: 'Bois', price: 20, quantity: 1 }],
  };
  routeAddedLinesToComplement(body, routing);
  assert.equal(body.options[0].inComplement, undefined);
  assert.equal(body.options[1].inComplement, 1);
  assert.equal(body.resources[0].inComplement, 1);
  assert.equal(body.customOptions[0].inComplement, undefined);
  assert.equal(body.customOptions[1].inComplement, 1);
});
