/**
 * specs/plugins/meetch-cancellation-insurance.md rule 38 — a policy is bought only once the guest's money is in hand:
 * reconciled with the bank, or of a kind that never reaches it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { runMeetchSubscriptionPass } = require('../subscriptionRunner');
const { createMeetchController } = require('../controller');
const { insertRow } = require('../../../tests/testDb');
const {
  freshMeetchDb, fakeMeetchSettings, insertReservation, fakeMeetchClientFactory, fakePushService, silentLogger,
} = require('./meetchFixtures');

const NOW = () => new Date('2027-06-01T10:00:00Z'); // date-literal-ok: the clock injected into the pass.

function setup() {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const states = new Map();
  const statesOf = () => states;
  const push = fakePushService();
  const clientFactory = fakeMeetchClientFactory({ premium: 15 });
  const pass = () => runMeetchSubscriptionPass({
    db, settingsModel: fakeMeetchSettings(), model, buildClient: clientFactory, pushService: push, statesOf, now: NOW, logger: silentLogger,
  }, 'test');
  const jobOf = (id) => model.getByReservationId(id, 'preprod');
  const controller = createMeetchController({ db, model, settingsModel: fakeMeetchSettings(), statesOf, now: NOW, logger: silentLogger });
  const captionOf = (id) => controller.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id)).caption;
  return { db, model, states, push, pass, jobOf, captionOf, clientFactory };
}

// An acompte of 100 € recorded as received by a bank method (transfer, payment link, cheque): no cash flag.
function banked(db, extra = {}) {
  const id = insertReservation(db, extra);
  db.prepare('UPDATE reservations SET depositPaidCash = 0 WHERE id = ?').run(id);
  return id;
}

test('a transfer, payment link or cheque counts once reconciled; awaited and gap do not', async () => {
  const { db, states, pass, jobOf, captionOf } = setup();
  const id = banked(db);
  for (const state of [null, 'awaited', 'gap']) {
    if (state) states.set('deposit', { state });
    await pass();
    assert.equal(jobOf(id), null, String(state));
    assert.equal(captionOf(id), 'Paiement reçu, souscription après rapprochement.');
  }
  states.set('deposit', { state: 'done' });
  await pass();
  assert.equal(jobOf(id).status, 'active');
});

test('unpaid reads « après paiement et rapprochement »; cash counts as received', async () => {
  const { db, pass, jobOf, captionOf } = setup();
  const unpaid = insertReservation(db, { depositPaid: 0 });
  const cash = insertReservation(db);
  await pass();
  assert.equal(jobOf(unpaid), null);
  assert.equal(captionOf(unpaid), 'Souscription après paiement et rapprochement.');
  assert.equal(jobOf(cash).status, 'active');
});

test('a receipt below the insurance line is not enough; an offered line needs one receipt in hand', async () => {
  const { db, pass, jobOf } = setup();
  const small = insertReservation(db);
  db.prepare('UPDATE reservation_options SET totalPrice = 150 WHERE reservationId = ?').run(small);
  const offeredPaid = insertReservation(db, { insuranceOffered: 1 });
  const offeredUnpaid = insertReservation(db, { insuranceOffered: 1, depositPaid: 0 });
  await pass();
  assert.equal(jobOf(small), null);
  assert.equal(jobOf(offeredPaid).status, 'active');
  assert.equal(jobOf(offeredUnpaid), null);
});

test('installments count by their own ledger row; holiday vouchers count without the bank', async () => {
  const { db, states, pass, jobOf } = setup();
  const plan = insertReservation(db, { depositPaid: 0 });
  insertRow(db, 'reservation_installments', { reservationId: plan, number: 1, dueDate: '2027-05-01', amountCents: 10000, paid: 1, paidMethod: 'transfer' }); // date-literal-ok: fixed input.
  const vouchers = insertReservation(db, { depositPaid: 0 });
  const settlementId = insertRow(db, 'payment_settlements', {
    reservationId: vouchers, targetKind: 'bucket', targetKey: 'deposit', paidDate: '2027-05-01', dueCents: 10000, parts: '[{"kind":"deposit","cents":10000}]', // date-literal-ok: fixed input.
  });
  insertRow(db, 'payment_tenders', { settlementId, position: 1, method: 'holidayVoucher', amountCents: 10000 });
  await pass();
  assert.equal(jobOf(plan), null);
  assert.equal(jobOf(vouchers).status, 'active');
  states.set('installment-1', { state: 'done' });
  await pass();
  assert.equal(jobOf(plan).status, 'active');
});

test('a reconciliation undone before the subscription drops the job; undone afterwards the policy stays', async () => {
  const { db, model, states, pass, jobOf, clientFactory } = setup();
  const waiting = banked(db);
  model.enqueue(waiting, 'preprod');
  states.set('deposit', { state: 'awaited' });
  await pass();
  assert.equal(jobOf(waiting), null);
  assert.equal(clientFactory.calls.createSubscription.length, 0);

  states.set('deposit', { state: 'done' });
  await pass();
  assert.equal(jobOf(waiting).status, 'active');
  states.set('deposit', { state: 'awaited' });
  await pass();
  assert.equal(jobOf(waiting).status, 'active');
  assert.equal(clientFactory.calls.updateSubscription.length + clientFactory.calls.cancelSubscription.length, 0);
});

test('paid but not reconciled with the arrival within 2 days: one push per stay', async () => {
  const { db, push, pass } = setup();
  const soon = banked(db, { startDate: '2027-06-03', endDate: '2027-06-05' }); // date-literal-ok: two days after the injected clock.
  banked(db, { startDate: '2027-06-10', endDate: '2027-06-12' }); // date-literal-ok: further away.
  insertReservation(db, { depositPaid: 0, startDate: '2027-06-02', endDate: '2027-06-04' }); // date-literal-ok: soon, unpaid.
  await pass();
  await pass();
  assert.equal(push.sent.length, 1);
  assert.equal(push.sent[0].prefKey, 'meetch');
  assert.equal(push.sent[0].payload.url, `/reservations/${soon}`);
});
