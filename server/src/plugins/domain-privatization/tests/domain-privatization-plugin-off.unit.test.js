// specs/reservations/domain-privatization.md rule 1 — while the plugin is off, a stored privatization keeps its figures: any save that would re-price it is refused
// 400 STAY_COMPOSITION_UNAVAILABLE instead of re-pricing it as a one-property stay.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();

  const user = { email: 'admin@example.test' };
  const MESSAGE = 'Le module Privatisation est désactivé : cette fiche ne peut pas être modifiée.';
  const { stayComposition, ...WITHOUT_COMPOSITION } = fx.body();
  const live = (on) => fx.registry.configure({ isActive: (id) => (id === fx.ID ? on : false), allows: () => true });

  test('rule 1 — a stored privatization reservation is not re-priced while the plugin is off: the save is refused, the figures stay', async () => {
    const created = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(800), endDate: fx.inDays(802) }), user, query: {} }, created);
    const id = created.body.id;
    const before = db.prepare('SELECT adults, finalPrice, propertyId FROM reservations WHERE id = ?').get(id);
    live(false);
    try {
      const res = fx.fakeRes();
      await reservationsController.update({ params: { id: String(id) }, body: { ...WITHOUT_COMPOSITION, startDate: fx.inDays(800), endDate: fx.inDays(802), id }, user, query: {} }, res);
      assert.equal(res.statusCode, 400, JSON.stringify(res.body));
      assert.deepEqual([res.body.code, res.body.error], ['STAY_COMPOSITION_UNAVAILABLE', MESSAGE]);
      assert.deepEqual(db.prepare('SELECT adults, finalPrice, propertyId FROM reservations WHERE id = ?').get(id), before);
    } finally {
      live(true);
    }
    const again = fx.fakeRes();
    await reservationsController.update({ params: { id: String(id) }, body: { ...fx.body({ startDate: fx.inDays(800), endDate: fx.inDays(802) }), id }, user, query: {} }, again);
    assert.equal(again.statusCode, 200, 'the plugin back on, the fiche is editable again');
  });

  test('rule 1 — the same for a stored privatization devis', () => {
    const id = devisModel.create(fx.body()).data.id;
    live(false);
    try {
      const refused = devisModel.update(id, { ...WITHOUT_COMPOSITION, id });
      assert.equal(refused.status, 400);
      assert.deepEqual([refused.code, refused.error], ['STAY_COMPOSITION_UNAVAILABLE', MESSAGE]);
    } finally {
      live(true);
    }
  });

  test('rule 1 — an ordinary fiche is untouched by the plugin being off', async () => {
    live(false);
    try {
      const plain = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, reservationNumber)
        VALUES ('reservation', 1, 1, ?, ?, 2, 'direct', 'PLAIN1')`).run(fx.inDays(900), fx.inDays(902)).lastInsertRowid);
      const res = fx.fakeRes();
      await reservationsController.update({ params: { id: String(plain) }, body: { clientId: 1, propertyId: 1, startDate: fx.inDays(900), endDate: fx.inDays(902), adults: 2, platform: 'direct', id: plain }, user, query: {} }, res);
      assert.notEqual(res.body && res.body.code, 'STAY_COMPOSITION_UNAVAILABLE');
    } finally {
      live(true);
    }
  });

  // Rule 33 (2026-11-28, loop r5 schedule-r5-1; specs/payments/direct-installments.md rule 72) — the plan gestures and the SAS commit are saves of the fiche's money: refused while the plugin is off.
  const installments = require('../../../domains/payments/controllers/installmentsController');
  const reservationsModel = require('../../../domains/reservations/models/reservationsModel');
  const { recordInstallmentPayment } = require('../../../domains/payments/utils/installmentPayment');
  const COLS = 'finalPrice, touristTaxTotal, depositAmount, balanceAmount, complementAmount, installmentsTarget, installmentsUnpaidAmount, depositDueDate, balanceDueDate';
  const figures = (id) => ({
    row: db.prepare(`SELECT ${COLS} FROM reservations WHERE id = ?`).get(id),
    rows: db.prepare('SELECT amountCents, dueDate, paid FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(id),
  });
  const call = async (fn, req) => {
    const res = fx.fakeRes();
    await fn({ user, query: {}, ...req }, res);
    return res;
  };
  async function privatizationWithPlan(offset) {
    fx.setSetting('balanceDaysBefore', 10);
    fx.setSetting('depositPercent', 40);
    const created = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(offset), endDate: fx.inDays(offset + 3) }), user, query: {} }, created);
    const id = created.body.id;
    const made = await call(installments.put, { params: { id: String(id) }, body: { count: 3 } });
    assert.equal(made.statusCode, 200, JSON.stringify(made.body));
    return id;
  }

  test('rule 33 — plan removal, creation, resize and amounts are refused while the plugin is off, nothing written', async () => {
    const id = await privatizationWithPlan(1000);
    const before = figures(id);
    live(false);
    try {
      for (const [fn, body] of [[installments.remove, {}], [installments.put, { count: 2 }], [installments.put, { amounts: [{ number: 2, amount: 400 }] }]]) {
        const res = await call(fn, { params: { id: String(id) }, body });
        assert.equal(res.statusCode, 400, JSON.stringify(res.body));
        assert.deepEqual([res.body.code, res.body.error], ['STAY_COMPOSITION_UNAVAILABLE', MESSAGE]);
        assert.deepEqual(figures(id), before);
      }
    } finally {
      live(true);
    }
    assert.equal((await call(installments.remove, { params: { id: String(id) } })).statusCode, 200, 'the plugin back on, the plan can be removed');
  });

  test('rule 33 — a payment received at another amount while the plugin is off is recorded and leaves the stored buckets alone', async () => {
    const id = await privatizationWithPlan(1010);
    const [first, second, third] = db.prepare('SELECT id, amountCents FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(id);
    // Every other row pinned: the plan reads closed and the engine would restate the complement (specs/payments/direct-installments.md rule 54).
    db.prepare('UPDATE reservation_installments SET amountEdited = 1 WHERE id IN (?, ?)').run(second.id, third.id);
    db.prepare('UPDATE reservations SET complementAmount = 123.45 WHERE id = ?').run(id);
    const before = figures(id).row;
    live(false);
    try {
      const outcome = recordInstallmentPayment({ db }, { installmentId: first.id, method: 'cash', amountCents: first.amountCents + 5000 });
      assert.equal(outcome.flipped, true);
    } finally {
      live(true);
    }
    assert.equal(db.prepare('SELECT paid FROM reservation_installments WHERE id = ?').get(first.id).paid, 1);
    assert.equal(figures(id).row.complementAmount, before.complementAmount);
  });

  test('rule 33 — the arrival SAS commit is refused while the plugin is off, nothing written', () => {
    const created = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(1020), endDate: fx.inDays(1023) }), user, query: {} }, created);
    const id = created.body.id;
    const before = figures(id).row;
    live(false);
    try {
      let refusal = null;
      try {
        reservationsModel.commitArrivalSas(id, { cautionReceived: false });
      } catch (err) {
        refusal = err.refusal;
      }
      assert.ok(refusal, 'the commit is refused');
      assert.equal(refusal.status, 400);
      assert.equal(refusal.body.error, 'STAY_COMPOSITION_UNAVAILABLE');
      assert.deepEqual(figures(id).row, before);
    } finally {
      live(true);
    }
  });
}
