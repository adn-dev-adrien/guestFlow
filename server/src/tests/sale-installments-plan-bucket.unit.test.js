// specs/pricing/pricing-components.md §3 rule 93 + specs/payments/direct-installments.md rules 69 and 70 (loop r3 R3-1) — a sale or a line gesture reads the plan
// bucket of a plan stay as its REAL stored shape (deposit 0, balance 0, `installmentsTarget` set), never as deposit + balance.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, stay, beer, todayIso, addDaysToIsoDate } = require('./saleRound1Fixtures');
const extraSale = require('../domains/reservations/utils/extraSale');
const installmentsModel = require('../domains/payments/models/installmentsModel').buildModel(db);

const rowsOf = (id) => db.prepare('SELECT number, amountCents, paid FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(id);
const targetOf = (id) => Number(db.prepare('SELECT installmentsTarget FROM reservations WHERE id = ?').get(id).installmentsTarget);

// The shape a created plan leaves (engine rules 4-5, restampBuckets): both plan columns at 0, the plan's own target, an optional collected acompte.
function planStay({ paid = 0, acompte = 0 } = {}) {
  const id = stay(30);
  db.prepare('UPDATE reservations SET depositAmount = ?, depositPaid = ?, balanceAmount = 0, finalPrice = 300, totalPrice = 300 WHERE id = ?').run(acompte, acompte ? 1 : 0, id);
  const target = 300 - acompte;
  const cents = Math.round(target * 100);
  installmentsModel.replacePlan(id, [0, 1, 2].map((i) => ({ number: i + 1, dueDate: addDaysToIsoDate(todayIso(), 5 + i * 5), amountCents: Math.floor(cents / 3) + (i === 2 ? cents - 3 * Math.floor(cents / 3) : 0) })), cents);
  for (let i = 0; i < paid; i += 1) installmentsModel.markPaid(installmentsModel.listFor(id)[i].id, { paidDate: todayIso(), method: 'transfer' });
  return id;
}

test('R3-1 (a) an arrival sale on a plan stay with nothing paid leaves the target and the three instalments as they stand', () => {
  const id = planStay();
  const before = rowsOf(id).map((r) => r.amountCents);
  const sold = extraSale.sell(id, [{ articleRef: `option:${beer}`, quantity: 1 }], {});
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  assert.equal(targetOf(id), 300);
  assert.deepEqual(rowsOf(id).map((r) => r.amountCents), before);
  assert.equal(Number(db.prepare('SELECT complementAmount FROM reservations WHERE id = ?').get(id).complementAmount), 6);
});

test('R3-1 (b) the same sale with one instalment paid keeps the target', () => {
  const id = planStay({ paid: 1 });
  const sold = extraSale.sell(id, [{ articleRef: `option:${beer}`, quantity: 1 }], {});
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  assert.equal(targetOf(id), 300);
  assert.deepEqual(rowsOf(id).map((r) => r.paid), [1, 0, 0]);
});

test('R3-1 (c) removing or offering the sold line keeps the target of a plan stay', () => {
  const id = planStay();
  extraSale.sell(id, [{ articleRef: `option:${beer}`, quantity: 1 }], {});
  const line = extraSale.saleDetailOf(id, new Date()).lines.find((l) => /Bière/.test(l.label));
  const offered = extraSale.changeLine(id, line.ref, { offered: true }, {});
  assert.ok(offered.status < 300, JSON.stringify(offered.body));
  assert.equal(targetOf(id), 300);
  const removed = extraSale.removeLine(id, line.ref, {});
  assert.ok(removed.status < 300, JSON.stringify(removed.body));
  assert.equal(targetOf(id), 300);
});

test('R3-1 (d) a collected acompte beside a plan: a sale leaves the target and the acompte', () => {
  const id = planStay({ acompte: 60 });
  const sold = extraSale.sell(id, [{ articleRef: `option:${beer}`, quantity: 1 }], {});
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  assert.equal(targetOf(id), 240);
  assert.equal(Number(db.prepare('SELECT depositAmount FROM reservations WHERE id = ?').get(id).depositAmount), 60);
});

// The fiche PUT on the same stay is the reference: a gesture on a plan-bucket line must leave the stored plan where the save would.
const probe = (id) => ({ target: targetOf(id), rows: rowsOf(id).map((r) => r.amountCents), final: Number(db.prepare('SELECT finalPrice FROM reservations WHERE id = ?').get(id).finalPrice) });

function planLineStay(opts) {
  const id = planStay(opts);
  const sold = extraSale.sell(id, [{ articleRef: 'custom', label: 'Ménage', amount: 80 }], { now: new Date(`${addDaysToIsoDate(todayIso(), 0)}T12:00:00`) });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  db.prepare("UPDATE reservation_custom_options SET inComplement = 0, collectAt = 'plan', collectAtDefault = 'plan' WHERE reservationId = ? AND description = 'Ménage'").run(id);
  return id;
}
const menage = (id) => extraSale.saleDetailOf(id, new Date()).lines.find((l) => l.label === 'Ménage');

for (const paid of [0, 2]) {
  test(`R3-1 (c2) offer then un-offer a plan-bucket line, ${paid} instalment(s) paid: the target comes back where it was`, () => {
    const id = planLineStay({ paid });
    const base = probe(id);
    const offered = extraSale.changeLine(id, menage(id).ref, { offered: true }, {});
    assert.ok(offered.status < 300, JSON.stringify(offered.body));
    const lowered = probe(id);
    assert.equal(lowered.final, base.final - 80);
    assert.equal(lowered.target, base.target - 80);
    const back = extraSale.changeLine(id, menage(id).ref, { offered: false }, {});
    assert.ok(back.status < 300, JSON.stringify(back.body));
    assert.equal(probe(id).final, base.final);
    assert.equal(probe(id).target, base.target);
  });

  test(`R3-1 (c3) remove a plan-bucket line, ${paid} instalment(s) paid: the target drops by the line`, () => {
    const id = planLineStay({ paid });
    const base = probe(id);
    const removed = extraSale.removeLine(id, menage(id).ref, {});
    assert.ok(removed.status < 300, JSON.stringify(removed.body));
    assert.equal(probe(id).target, base.target - 80);
  });
}

test('R3-1 (c4) a note save after offer + un-offer on a part-paid plan keeps the target the un-offer restored', () => {
  const id = planLineStay({ paid: 2 });
  const base = probe(id);
  extraSale.changeLine(id, menage(id).ref, { offered: true }, {});
  extraSale.changeLine(id, menage(id).ref, { offered: false }, {});
  const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
  const saved = require('../domains/reservations/controllers/reservationsController').performUpdate(id, storedBody(id), {});
  assert.ok(saved.status < 300, JSON.stringify(saved.body));
  assert.equal(probe(id).target, base.target);
  assert.equal(probe(id).final, base.final);
});
