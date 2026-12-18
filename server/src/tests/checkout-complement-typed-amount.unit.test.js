// specs/payments/refund-and-complement-math-on-the-server.md rules 9 and 12 — the merged complement card draws the server's figures and the server
// turns the total the operator typed into the arrival adjustment the save stores. The expected figures are what the former client arithmetic
// (FinanceSection.jsx `mergedAutoAmount`, `mergedFloor`, `mergedOverrideValue`, `commitArrivalOverride`) gave on each case: obtained by running a
// verbatim copy of it, not by re-deriving them here.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, S, forced, fiche, pay, ficheView,
} = require('./moneyLedgerFixture');
const { liveQuote } = require('./ledgerFixture');
const { buildLiveCheckoutComplement, liveEndOfStayLines, arrivalOverrideFromTyped, adjustDisabledReasonOf } = require('../domains/reservations/utils/checkoutComplement');

const ONLY_ACCOMMODATION = 'Ce complément ne contient que de l\'hébergement. Pour le réduire, utilisez « Prix hébergement ajusté ».';
const DEFERRED = { complementDeferredToCheckout: 1, complementPaid: 0, endOfStayComplementDetail: '[]' };

// The block the live quote answers, and what the typed total becomes, as `calculatePrice` does.
function ask({ row = DEFERRED, auto, eos, floor, tax = 3, override = '', typed }) {
  const quote = { complementAmount: auto, complementAmountAuto: auto, endOfStayComplementTotal: eos, complementDetailLines: [] };
  const block = buildLiveCheckoutComplement({ row, quote, adjustment: { floor, tax }, override });
  const derived = typed == null ? null : arrivalOverrideFromTyped({ typed, floor, endOfStayAmount: block.endOfStayAmount, deferred: block.deferred && block.amount > 0 });
  return { block, derived };
}
const card = ({ autoAmount, floor, overrideTotal }) => ({ autoAmount, floor, overrideTotal });

test('(1) end of stay 0: the merged figures equal the arrival ones, the typed total is stored as typed', () => {
  const { block, derived } = ask({ auto: 30, eos: 0, floor: 12, typed: 20 });
  assert.deepEqual(card(block), { autoAmount: 30, floor: 12, overrideTotal: null });
  assert.equal(derived, 20);
});

test('(2) floor above the auto amount: the floor is drawn as is, the typed total is clamped to it', () => {
  const { block, derived } = ask({ auto: 10, eos: 5, floor: 12, typed: 11 });
  assert.deepEqual(card(block), { autoAmount: 15, floor: 17, overrideTotal: null });
  assert.equal(derived, 12);
});

test('(3) typed total below the end of stay, floor 0: the stored arrival adjustment is 0', () => {
  const { block, derived } = ask({ auto: 50, eos: 30, floor: 0, typed: 20 });
  assert.deepEqual(card(block), { autoAmount: 80, floor: 30, overrideTotal: null });
  assert.equal(derived, 0);
});

test('(4) typed total below the end of stay, floor 12: the stored arrival adjustment falls to the floor', () => {
  const { block, derived } = ask({ auto: 50, eos: 30, floor: 12, typed: 20 });
  assert.deepEqual(card(block), { autoAmount: 80, floor: 42, overrideTotal: null });
  assert.equal(derived, 12);
});

test('(5) the 0.005 edge: 100,005 typed on a 30 € end of stay stores 70,01, and an adjusted draft reads back arrival + end of stay', () => {
  const { block, derived } = ask({ auto: 50, eos: 30, floor: 12, override: 40, typed: 100.005 });
  assert.equal(derived, 70.01);
  assert.deepEqual(card(block), { autoAmount: 80, floor: 42, overrideTotal: 70 });
});

test('(6) not deferred: the stored adjustment is the typed amount, never under the floor', () => {
  const row = { complementDeferredToCheckout: 0, complementPaid: 0, endOfStayComplementDetail: '[]' };
  assert.equal(ask({ row, auto: 50, eos: 30, floor: 12, typed: 15 }).derived, 15);
  assert.equal(ask({ row, auto: 50, eos: 30, floor: 12, typed: 10 }).derived, 12);
});

test('(7) end of stay settled apart (specs/sas/defer-arrival-complement-to-checkout.md rule 22): the merged card holds the arrival part alone', () => {
  const row = { ...DEFERRED, endOfStayComplementPaid: 1, endOfStayComplementPaidDate: '2026-12-01' }; // date-literal-ok: a stored payment date, never compared with today
  const { block, derived } = ask({ row, auto: 50, eos: 30, floor: 12, typed: 40 });
  assert.equal(block.endOfStayAmount, 0);
  assert.deepEqual(card(block), { autoAmount: 50, floor: 12, overrideTotal: null });
  assert.equal(derived, 40);
});

test('(8) cents: 99,99 typed on 7,77 of end of stay with a 12,34 floor stores 92,22; the card reads 57,78 / 20,11 / 87,77', () => {
  const { block, derived } = ask({ auto: 50.01, eos: 7.77, floor: 12.34, override: 80, typed: 99.99 });
  assert.equal(derived, 92.22);
  assert.deepEqual(card(block), { autoAmount: 57.78, floor: 20.11, overrideTotal: 87.77 });
});

test('specs/sas/adjustable-complement-amounts.md rule 34 — « only accommodation » refuses the adjustment while nothing is adjusted, with a 0,005 tolerance', () => {
  const reason = (args) => adjustDisabledReasonOf(args);
  assert.equal(reason({ adjusted: false, autoAmount: 10, adjustment: { floor: 12, tax: 0 } }), ONLY_ACCOMMODATION);
  assert.equal(reason({ adjusted: false, autoAmount: 10, adjustment: { floor: 9.996, tax: 0 } }), ONLY_ACCOMMODATION);
  assert.equal(reason({ adjusted: false, autoAmount: 10, adjustment: { floor: 9.99, tax: 0 } }), '');
  assert.equal(reason({ adjusted: true, autoAmount: 10, adjustment: { floor: 12, tax: 0 } }), '');
  assert.equal(reason({ adjusted: false, autoAmount: 10, adjustment: { floor: 12, tax: 3 } }), '');
  assert.equal(reason({ adjusted: false, autoAmount: 0, adjustment: { floor: 0, tax: 0 } }), '');
});

test('rule 14 — the live end-of-stay lines are the stored detail minus its mid-stay extras plus the engine\'s own', () => {
  const stored = [{ label: 'Ménage', amount: 40 }, { label: 'Ancien extra', amount: 5, source: 'midStayExtra' }];
  const lines = liveEndOfStayLines({ endOfStayComplementDetail: JSON.stringify(stored) }, { midStayExtrasLines: [{ label: 'Extra', amount: 8, source: 'midStayExtra' }] });
  assert.deepEqual(lines.map((l) => l.label), ['Ménage', 'Extra']);
  assert.deepEqual(liveEndOfStayLines({ endOfStayComplementDetail: JSON.stringify(stored) }, {}).map((l) => l.label), ['Ménage']);
});

test('calculate-price converts the typed total into `complementAmountOverrideDerived`, and carries the card figures of the block', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  pay(stay.id, S);
  db.prepare('UPDATE reservations SET complementDeferredToCheckout = 1, endOfStayComplementAmount = 12, endOfStayComplementDetail = ? WHERE id = ?')
    .run(JSON.stringify([{ label: 'Bois', qty: 1, unitPrice: 12, amount: 12 }]), stay.id);
  const plain = await liveQuote(stay.id, { complementAmountOverride: null });
  assert.equal(plain.complementAmountOverrideDerived, undefined);
  const block = plain.checkoutComplement;
  assert.equal(typeof block.autoAmount, 'number');
  assert.equal(block.overrideTotal, null);
  assert.equal(plain.complementAdjustDisabledReason, block.adjustDisabledReason);
  assert.deepEqual(plain.endOfStayComplementLines.map((l) => l.label), ['Bois']);
  assert.equal(block.floor, Math.round((ficheView(stay.id).complementAdjustment.floor + block.endOfStayAmount) * 100) / 100);

  const typed = await liveQuote(stay.id, { complementAmountOverride: null, complementTypedAmount: 1 });
  assert.equal(typed.complementAmountOverrideDerived, arrivalOverrideFromTyped({ typed: 1, floor: ficheView(stay.id).complementAdjustment.floor, endOfStayAmount: block.endOfStayAmount, deferred: block.deferred }));
  assert.ok(typed.complementAmountOverrideDerived >= ficheView(stay.id).complementAdjustment.floor);
});

test('the stored block carries the same card fields before any quote answers', () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  const view = ficheView(stay.id);
  assert.equal(typeof view.checkoutComplement.autoAmount, 'number');
  assert.equal(view.checkoutComplement.floor, Math.round((view.complementAdjustment.floor + view.checkoutComplement.endOfStayAmount) * 100) / 100);
  assert.deepEqual(view.endOfStayComplementLines, []);
});

test('a new fiche has no stored floor: the typed total is stored as typed', async () => {
  const quote = await liveQuote(null, { complementTypedAmount: 33 });
  assert.equal(quote.complementAmountOverrideDerived, 33);
});
