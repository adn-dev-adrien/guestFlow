// specs/pricing/pricing-components.md §3 rules 37 and 23 (amended 2026-12-10, loop 2 r4, reservations-calendar-sas-e1) and specs/payments/fiche-payment-coverage.md
// rule 15b — « paid » is what the fiche's coverage reads, whichever way the money was filed: a payment in several methods (`settlement:n`) or by instalments
// (`installment:n`) files no line, yet the line is paid for the sale detail, the moment gesture, the removal and the lowering of a line, like a bucket mark.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, fiche, mark, rowOf, ficheView, inDays, NO_ACOMPTE, S, C, TODAY,
} = require('./moneyLedgerFixture');
const extraSale = require('../domains/reservations/utils/extraSale');
const { buildModel } = require('../domains/payments/models/installmentsModel');
const { recordInstallmentPayment } = require('../domains/payments/utils/installmentPayment');

const cents = (euros) => Math.round(Number(euros) * 100);
const lineIdOf = (id, description) => db.prepare('SELECT lineId FROM reservation_custom_options WHERE reservationId = ? AND description = ?').get(id, description).lineId;
const detailOf = (id, label) => extraSale.saleDetailOf(id).lines.find((line) => line.label === label);
const split = (total, firstCents) => [{ method: 'cash', amountCents: firstCents, internal: false }, { method: 'card', amountCents: total - firstCents, internal: false }];
const startNow = (id) => db.prepare('UPDATE reservations SET startDate = ?, endDate = ?, checkInDone = 1 WHERE id = ?').run(inDays(-1), inDays(1), id);
const clock = { now: new Date(`${inDays(-1)}T18:00:00`) };
const arrivalStay = () => fiche(NO_ACOMPTE, 'direct', { customOptions: [
  { customKey: 'Bois', description: 'Bois', amount: 100, offered: false, inComplement: 1 },
  { customKey: 'Vin', description: 'Vin', amount: 40, offered: false, inComplement: 1 }] });
const planStay = () => fiche(NO_ACOMPTE, 'direct', { customOptions: [{ customKey: 'Plan', description: 'Plan', amount: 60, offered: false, inComplement: 0 }] });

for (const how of ['bucket', 'settlement']) {
  test(`rule 37 — the arrival complement collected (${how}): the line reads paid, offers no moment and its move is refused LINE_PAID`, () => {
    const { id } = arrivalStay();
    startNow(id);
    const total = cents(rowOf(id).complementAmount);
    assert.equal(mark(id, how === 'bucket' ? C : { ...C, expectedAmountCents: total, tenders: split(total, 4000) }).statusCode, 200);
    const detail = detailOf(id, 'Vin');
    assert.equal(detail.status, 'paid');
    assert.deepEqual(detail.moments, []);
    assert.equal(detail.movable, false);
    const eosBefore = rowOf(id).endOfStayComplementAmount;
    const remainingBefore = ficheView(id).ledger.remaining;
    const refused = extraSale.changeLine(id, `custom:${lineIdOf(id, 'Vin')}`, { collectAt: 'departure' }, clock);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'LINE_PAID');
    assert.equal(rowOf(id).endOfStayComplementAmount, eosBefore, 'the end of stay is not billed again');
    assert.equal(ficheView(id).ledger.remaining, remainingBefore);
  });
}

for (const how of ['bucket', 'settlement']) {
  test(`rule 23 — a plan line paid by the solde (${how}) asks the trop-perçu confirmation before it is offered, then books the obligation`, () => {
    const { id } = planStay();
    const total = cents(rowOf(id).balanceAmount);
    assert.equal(mark(id, how === 'bucket' ? S : { ...S, expectedAmountCents: total, tenders: split(total, 5000) }).statusCode, 200);
    assert.equal(detailOf(id, 'Plan').status, 'paid');
    const ref = `custom:${lineIdOf(id, 'Plan')}`;
    const asked = extraSale.changeLine(id, ref, { offered: true }, { now: new Date(`${inDays(0)}T18:00:00`) });
    assert.equal(asked.status, 409);
    assert.equal(asked.body.code, 'OVERPAID');
    const removed = extraSale.removeLine(id, ref, { now: new Date(`${inDays(0)}T18:00:00`) });
    assert.equal(removed.status, 409, 'removing a paid line is confirmed too');
    assert.equal(removed.body.code, 'LINE_PAID');
    const confirmed = extraSale.changeLine(id, ref, { offered: true }, { now: new Date(`${inDays(0)}T18:00:00`), forceOverpayment: true });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const lowered = db.prepare("SELECT amountCents FROM refund_obligations WHERE reservationId = ? AND origin = 'lineLowered'").all(id);
    assert.equal(lowered.length, 1, 'one lineLowered obligation is booked');
  });
}

test('rule 23 — a plan line paid by instalments asks the same confirmation', () => {
  const { id } = planStay();
  const pre = cents(rowOf(id).depositAmount) + cents(rowOf(id).balanceAmount);
  const model = buildModel(db);
  model.replacePlan(id, [{ number: 1, dueDate: TODAY, amountCents: 30000 }, { number: 2, dueDate: TODAY, amountCents: pre - 30000 }], pre);
  for (const installment of model.listFor(id)) recordInstallmentPayment({ db }, { installmentId: installment.id, paidDate: TODAY, method: 'transfer' });
  assert.equal(detailOf(id, 'Plan').status, 'paid');
  const asked = extraSale.changeLine(id, `custom:${lineIdOf(id, 'Plan')}`, { offered: true });
  assert.equal(asked.status, 409);
  assert.equal(asked.body.code, 'OVERPAID');
});
