// specs/sas/arrival-sas-rework.md rule 40 — a sale landing on a stay withdraws its open « Régler ma note » link (the amount it was minted for is stale);
// a link whose withdrawal returns « expired » is closed like a cancelled one, a provider error leaves it open.
process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js): the day these tests read is Paris's
const fx = require('./guestOrderFixtures');
const { optionalPlugin, skipWithout } = require('../../sdk/testing');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, fakeProvider, isoPlus, openOrdering, seedStay, sell,
} = fx;
const extraSale = require('../../../domains/reservations/utils/extraSale');
const reservations = require('../../../domains/reservations/models/reservationsModel');
const { pendingOf } = require('../../../domains/reservations/utils/pendingStayItems');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const CIDER = addOption({ id: 991, title: 'Cidre', price: 6 });
sell('option', CIDER);

function withStay(name, fn, seed = { start: 5, end: 9, checkedIn: 0 }, options = {}) {
  test(name, options, async () => {
    const stayId = seedStay(seed);
    const card = fakeProvider();
    const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
    try {
      await fn({ stayId, card, ...ctx });
    } finally {
      await ctx.close();
    }
  });
}

const place = (call, lines) => call('POST', '/public/v1/guest/orders', { lines, payment: 'note' });
const sasPending = (id) => reservations.commitArrivalSas(id, { complementSettled: false, complementPending: true });
const settleTick = () => new Promise((resolve) => { setTimeout(resolve, 50); });
const noteStatuses = (stayId) => db.prepare('SELECT status FROM guest_note_payments WHERE reservationId = ? ORDER BY id').all(stayId).map((r) => r.status);

withStay('rule 40 — a sale after the link was minted withdraws it: the stale amount can never be paid', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  sasPending(stayId);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  assert.deepEqual(noteStatuses(stayId), ['open']);
  await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  await settleTick();
  assert.deepEqual(noteStatuses(stayId), ['failed']);
  assert.equal(db.prepare("SELECT status FROM payment_links WHERE type = 'complement' AND reservationId = ?").get(stayId).status, 'cancelled');
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  assert.deepEqual(noteStatuses(stayId), ['failed', 'open']);
});

withStay('rule 40 — a line the staff moves to the arrival grows the amount due: the open link is withdrawn, not left to be paid short', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  sasPending(stayId);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  assert.deepEqual(noteStatuses(stayId), ['open']);
  const lineId = db.prepare('SELECT lineId FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(stayId, CIDER).lineId;
  const moved = extraSale.changeLine(stayId, `option:${lineId}`, { collectAt: 'arrival' });
  assert.equal(moved.status, 200);
  await settleTick();
  assert.deepEqual(noteStatuses(stayId), ['failed']);
}, { start: -1, end: 3, checkedIn: 0 });

withStay('rule 40 — a fiche save that grows the arrival complement withdraws the open link', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  sasPending(stayId);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  db.prepare('UPDATE reservations SET complementAmount = complementAmount + 10 WHERE id = ?').run(stayId);
  require('../../../domains/settings/ports/pluginHost').emit('reservation.updated', { reservationId: stayId });
  await settleTick();
  assert.deepEqual(noteStatuses(stayId), ['failed']);
});

withStay('rule 40 — a save that leaves the amount due as it is keeps the open link', async ({ stayId, call }) => {
  await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  sasPending(stayId);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  require('../../../domains/settings/ports/pluginHost').emit('reservation.updated', { reservationId: stayId });
  await settleTick();
  assert.deepEqual(noteStatuses(stayId), ['open']);
});

const { buildNoteController } = require('../controllers/noteController');

function controllerWith(status) {
  const failed = [];
  const controller = buildNoteController({
    db,
    payments: () => ({ withdrawBasketLink: async () => { if (status instanceof Error) throw status; return status; } }),
    notePayments: () => ({ openFor: () => [{ id: 7, paymentLinkId: 3 }], markFailed: (id) => failed.push(id) }),
  });
  return { controller, failed };
}

test('rule 40 — a withdrawal answering « expired » closes the record like a cancelled one', async () => {
  const { controller, failed } = controllerWith('expired');
  await controller.sold({ reservationId: 1 });
  assert.deepEqual(failed, [7]);
});

test('rule 40 — a provider error keeps the record open; a paid link is left to its paid effect', async () => {
  const error = controllerWith(new Error('provider down'));
  await error.controller.sold({ reservationId: 1 });
  assert.deepEqual(error.failed, []);
  const paid = controllerWith('paid');
  await paid.controller.sold({ reservationId: 1 });
  assert.deepEqual(paid.failed, []);
});

test('rule 40 — a save on a stay with no open link computes nothing payable', async () => {
  let computed = 0;
  const controller = buildNoteController({
    db,
    payments: () => ({ withdrawBasketLink: async () => null }),
    notePayments: () => ({ openFor: () => [], markFailed: () => {} }),
    settlement: () => ({ payableOf: () => { computed += 1; return {}; } }),
  });
  await controller.changed({ reservationId: 1 });
  assert.equal(computed, 0);
});

const sasController = optionalPlugin(() => require('../../sas/controller'));
const BEER = addOption({ id: 992, title: 'Panier', price: 8, category: 'Restauration' });

withStay('rule 40 — a re-opened arrival SAS that grows the complement withdraws the open link', async ({ stayId, call }) => {
  if (!sasController) return; // skipped above without the sas plugin; the guard keeps the binding's use conditional (removal rule 27)
  await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
  sasPending(stayId);
  assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
  assert.deepEqual(noteStatuses(stayId), ['open']);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(b) { this.body = b; return this; } };
  sasController.commitArrival({
    params: { id: String(stayId) },
    body: { complementSettled: false, complementPending: true, soldOptions: [{ optionId: BEER, units: 1 }] },
    user: { id: 1, roles: ['admin'] },
  }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  await settleTick();
  assert.deepEqual(noteStatuses(stayId), ['failed']);
}, undefined, { skip: skipWithout(['sas']) });

const sasPending_ = optionalPlugin(() => require('../../sas/pendingController'));

for (const mode of ['card', 'cash', 'end']) {
  // Deferred to the check-out (« end »), the complement stays payable by card (rule 44): the amount is the same, the link is kept.
  withStay(`rule 40 — the home « En attente » action « ${mode} » on the arrival complement ${mode === 'end' ? 'keeps' : 'withdraws'} the open link`, async ({ stayId, call }) => {
    if (!sasPending_) return; // skipped above without the sas plugin; the guard keeps the binding's use conditional (removal rule 27)
    await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
    sasPending(stayId);
    assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
    assert.deepEqual(noteStatuses(stayId), ['open']);
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(b) { this.body = b; return this; } };
    sasPending_.settle({ params: { id: String(stayId) }, body: { item: 'complement', mode }, user: { id: 1, roles: ['admin'] } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    await settleTick();
    assert.deepEqual(noteStatuses(stayId), [mode === 'end' ? 'open' : 'failed']);
  }, undefined, { skip: skipWithout(['sas']) });
}

// loop 2 reservations-calendar-sas-b1 — the fiche's own payment marks (PATCH /payment) are saves too.
const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

for (const body of [{ complementPaid: true }, { complementPaidCash: true }, { complementDeferredToCheckout: true }]) {
  withStay(`rule 40 — the fiche mark ${JSON.stringify(body)} (PATCH /payment) ${body.complementDeferredToCheckout ? 'keeps' : 'withdraws'} the open link`, async ({ stayId, call }) => {
    await place(call, [{ kind: 'option', id: CIDER, quantity: 1 }]);
    sasPending(stayId);
    assert.equal((await call('POST', '/public/v1/guest/note/pay')).status, 200);
    assert.deepEqual(noteStatuses(stayId), ['open']);
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(b) { this.body = b; return this; } };
    reservationsController.updatePayment({ params: { id: String(stayId) }, body, user: { id: 1, roles: ['admin'] } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    await settleTick();
    assert.deepEqual(noteStatuses(stayId), [body.complementDeferredToCheckout ? 'open' : 'failed']);
  });
}
