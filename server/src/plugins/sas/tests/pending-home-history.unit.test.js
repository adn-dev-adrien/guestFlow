// specs/sas/arrival-sas-rework.md rule 39 — every « En attente » action writes the fiche's history line (the payment ledger's history trace): one line per action.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, S, forced, fiche, pay,
} = require('../../../tests/moneyLedgerFixture');
const model = require('../../../domains/reservations/models/reservationsModel');
const controller = require('../pendingController');

const settle = (id, body) => {
  const out = { statusCode: 200 };
  controller.settle({ params: { id: String(id) }, body, user: {} }, { status(c) { out.statusCode = c; return this; }, json(b) { out.body = b; return this; } });
  return out;
};
function pendingStay() {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  pay(stay.id, S);
  db.prepare('UPDATE properties SET defaultCautionAmount = 500 WHERE id = (SELECT propertyId FROM reservations WHERE id = ?)').run(stay.id);
  db.prepare("UPDATE reservations SET startDate = date('now', '-1 day'), endDate = date('now', '+3 day') WHERE id = ?").run(stay.id);
  model.commitArrivalSas(stay.id, { cautionReceived: false, cautionWaived: false, complementSettled: false, complementPending: true });
  return stay.id;
}
const historyOf = (id) => db.prepare("SELECT changedFields FROM reservation_history WHERE reservationId = ? AND eventType = 'update'").all(id)
  .flatMap((r) => JSON.parse(r.changedFields));

for (const [item, mode, field] of [
  ['caution', 'received', 'cautionReceived'],
  ['caution', 'waived', 'cautionWaived'],
  ['complement', 'card', 'complementPaid'],
  ['complement', 'cash', 'complementPaid'],
  ['complement', 'end', 'complementDeferredToCheckout'],
]) {
  test(`rule 39 — ${item} « ${mode} » leaves exactly one history line`, () => {
    const id = pendingStay();
    const before = historyOf(id).length;
    assert.equal(settle(id, { item, mode }).statusCode, 200);
    const added = historyOf(id).slice(before);
    assert.deepEqual(added.map((c) => c.field), [field]);
  });
}

test('rule 39 — the guest\'s paid note link flipping the complement leaves the same line', () => {
  const id = pendingStay();
  const before = historyOf(id).length;
  model.settleArrivalComplement(id, { mode: 'card', date: '2099-01-01' });
  assert.deepEqual(historyOf(id).slice(before).map((c) => c.field), ['complementPaid']);
});
