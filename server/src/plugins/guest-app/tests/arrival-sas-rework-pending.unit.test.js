// specs/sas/arrival-sas-rework.md rules 3-8, 13 — « En attente »: the caution and the arrival complement the guest still owes after the
// arrival SAS, derived from the stored markers, and the notices the guest app home draws from them.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, rowOf, NO_ACOMPTE, S, forced, fiche, pay,
} = require('../../../tests/moneyLedgerFixture');
const model = require('../../../domains/reservations/models/reservationsModel');
const { pendingOf, cautionPending, complementPending } = require('../../../domains/reservations/utils/pendingStayItems');
const { noticesOf } = require('../notices');

const SAS_DONE = { arrivalSasDoneAt: '2026-01-01 10:00:00' }; // date-literal-ok: a stored stamp nothing compares with today

test('rule 4 — a caution is pending once the SAS is done, the amount > 0, and it is neither received nor waived', () => {
  assert.deepEqual(cautionPending({ ...SAS_DONE, cautionAmount: 500 }), { amount: 500 });
  assert.equal(cautionPending({ cautionAmount: 500 }), null, 'SAS not done');
  assert.equal(cautionPending({ ...SAS_DONE, cautionAmount: 0 }), null, 'no caution asked');
  assert.equal(cautionPending({ ...SAS_DONE, cautionAmount: 500, cautionReceived: 1 }), null);
  assert.equal(cautionPending({ ...SAS_DONE, cautionAmount: 500, cautionWaived: 1 }), null);
});

test('rule 7 — a complement is pending when due, unpaid and not deferred to the check-out', () => {
  const base = { ...SAS_DONE, complementAmount: 123 };
  assert.equal(complementPending(base).amount, 123);
  assert.equal(complementPending({ ...base, complementPaid: 1 }), null);
  assert.equal(complementPending({ ...base, complementPaidCash: 1 }), null);
  assert.equal(complementPending({ ...base, complementDeferredToCheckout: 1 }), null, 'En fin de séjour stays for the departure');
  assert.equal(complementPending({ complementAmount: 123 }), null, 'SAS not done');
  assert.equal(complementPending({ ...SAS_DONE, complementAmount: 0 }), null);
});

test('rule 8 — the detail carries one line per item, built from the arrival complement lines', () => {
  const pending = pendingOf({ ...SAS_DONE, complementAmount: 30 }, {
    detailOf: () => ({ detail: [{ label: 'Linge de bain', qty: 2, amount: 20 }, { label: 'Offert', qty: 1, amount: 0 }, { label: 'Peignoir', amount: 10 }] }),
  });
  assert.deepEqual(pending.complement.lines, [
    { label: 'Linge de bain', quantity: 2, amount: 20 },
    { label: 'Peignoir', quantity: 1, amount: 10 },
  ]);
});

test('rules 12-13 — notices: caution first, then the complement with its detail; none when nothing is pending', () => {
  const pending = { caution: { amount: 500 }, complement: { amount: 123, lines: [{ label: 'A', quantity: 1, amount: 123 }] } };
  const notices = noticesOf(pending, 'fr');
  assert.deepEqual(notices.map((n) => n.kind), ['caution', 'complement']);
  assert.equal(notices[0].text, 'Pensez à nous remettre votre caution');
  assert.equal(notices[0].detail, undefined, 'the caution notice has no detail');
  assert.equal(notices[1].text, 'Il vous reste un complément à régler de 123 €');
  assert.deepEqual(notices[1].detail, { lines: [{ label: 'A', quantity: 1, amount: 123, amountLabel: '123 €' }], total: 123, totalLabel: '123 €' });
  assert.deepEqual(noticesOf({ caution: null, complement: null }), []);
  assert.deepEqual(noticesOf(null), []);
  assert.match(noticesOf(pending, 'en')[1].text, /€123/);
});

// ── the SAS answer « En attente » on a real stay ───────────────────────────────────────────────────────

const stayWithComplement = () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  pay(stay.id, S);
  return stay.id;
};

test('rule 6 — « En attente » leaves the complement unpaid and NOT deferred; « En fin de séjour » marks it deferred', () => {
  const id = stayWithComplement();
  model.commitArrivalSas(id, { complementSettled: false, complementPending: true });
  assert.equal(rowOf(id).complementPaid, 0);
  assert.equal(rowOf(id).complementDeferredToCheckout, 0);
  const pending = pendingOf(model.getByIdWithDetails(id), { detailOf: (r) => model.arrivalComplementDetailOf(r) });
  assert.equal(pending.complement.amount, 20);
  assert.ok(pending.complement.lines.length >= 1);

  model.commitArrivalSas(id, { complementSettled: false });
  assert.equal(rowOf(id).complementDeferredToCheckout, 1);
  assert.equal(pendingOf(model.getByIdWithDetails(id)).complement, null, 'a deferred complement is for the departure');
});

test('rule 5 — the complement leaves the pending list as soon as it is collected', () => {
  const id = stayWithComplement();
  model.commitArrivalSas(id, { complementSettled: false, complementPending: true });
  assert.ok(pendingOf(model.getByIdWithDetails(id)).complement);
  model.settleArrivalBuckets(id, { mode: 'card', date: '2026-01-02' }); // date-literal-ok: a payment date nothing compares with today
  assert.equal(pendingOf(model.getByIdWithDetails(id)).complement, null);
});

test('rules 3-5 — the caution answer « En attente » stores neither received nor waived, and it leaves when received', () => {
  const id = stayWithComplement();
  db.prepare('UPDATE properties SET defaultCautionAmount = 500 WHERE id = (SELECT propertyId FROM reservations WHERE id = ?)').run(id);
  model.commitArrivalSas(id, { cautionReceived: false, cautionWaived: false });
  const row = rowOf(id);
  assert.equal(Number(row.cautionReceived), 0);
  assert.equal(Number(row.cautionWaived || 0), 0);
  const view = model.getByIdWithDetails(id);
  assert.ok(view.arrivalSasDoneAt);
  assert.deepEqual(pendingOf(view).caution, { amount: 500 });
  model.commitArrivalSas(id, { cautionReceived: true });
  assert.equal(pendingOf(model.getByIdWithDetails(id)).caution, null);
});
