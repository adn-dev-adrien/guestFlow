/**
 * specs/plugins/meetch-cancellation-insurance.md rules 33 and 38 — the operator never owes a premium the guest has not paid on the
 * insurance line itself: a line added once the stay was paid, a line given back, a line sold on other terms.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { runMeetchSubscriptionPass } = require('../subscriptionRunner');
const { createInsuranceProcessor } = require('../pricing');
const { registry } = require('../../../domains/settings/ports/pluginHost');
const { quoteStoredReservation } = require('../../../domains/reservations/utils/storedReservationQuote');
const { insertRow } = require('../../../tests/testDb');
const {
  freshMeetchDb, fakeMeetchSettings, insertReservation, fakeMeetchClientFactory, silentLogger, INSURANCE_OPTION_ID,
} = require('./meetchFixtures');

const NOW = () => new Date('2027-06-01T10:00:00Z'); // date-literal-ok: the clock injected into the pass.

function setup({ states = new Map(), register = null, client = {} } = {}) {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const clientFactory = fakeMeetchClientFactory({ premium: 15, ...client });
  const pass = () => runMeetchSubscriptionPass({
    db, settingsModel: fakeMeetchSettings(), model, buildClient: clientFactory, statesOf: () => states, registerOf: () => register, now: NOW, logger: silentLogger,
  }, 'test');
  return { db, model, clientFactory, pass, jobOf: (id) => model.getByReservationId(id, 'preprod') };
}

// 300 € of nights and a 15 € line; `captured` = what the paid receipts captured on the line.
function stay(db, reservation, { columns = {}, captured = [null, null] } = {}) {
  const id = insertReservation(db, reservation);
  db.prepare(`UPDATE reservation_options SET totalPrice = 15, unitPrice = 15, billedUnits = 1, priceType = 'per_stay', insurancePremiumCents = 1500,
    insuranceMarginVatRate = 0, acompteContribTtc = ?, soldeContribTtc = ? WHERE reservationId = ?`).run(...captured, id);
  for (const [column, value] of Object.entries({ totalPrice: 300, finalPrice: 315, ...columns })) db.prepare(`UPDATE reservations SET ${column} = ? WHERE id = ?`).run(value, id);
  return id;
}

test('a line added once the stay was paid waits for its own payment at arrival, then qualifies', async () => {
  const { db, pass, jobOf } = setup();
  const id = stay(db, { balancePaid: 1 }, { columns: { complementAmount: 15 } });
  await pass();
  assert.equal(jobOf(id), null);
  db.prepare('UPDATE reservations SET complementPaid = 1, complementPaidCash = 1 WHERE id = ?').run(id);
  await pass();
  assert.equal(jobOf(id).status, 'active');
});

test('the complement that pays the line must be reconciled too', async () => {
  const states = new Map();
  const { db, pass, jobOf } = setup({ states });
  const id = stay(db, { balancePaid: 1 }, { columns: { complementAmount: 15, complementPaid: 1 } });
  states.set('complement', { state: 'awaited' });
  await pass();
  assert.equal(jobOf(id), null);
  states.set('complement', { state: 'done' });
  await pass();
  assert.equal(jobOf(id).status, 'active');
});

test('another option due at arrival does not hold back a line the plan paid', async () => {
  const { db, pass, jobOf } = setup();
  const id = stay(db, { balancePaid: 1 }, { columns: { complementAmount: 40 }, captured: [4.5, 10.5] });
  await pass();
  assert.equal(jobOf(id).status, 'active');
});

test('a plan by installments fully paid: a line added since waits', async () => {
  const { db, pass, jobOf } = setup();
  const id = stay(db, { depositPaid: 0 }, { columns: { complementAmount: 15 } });
  insertRow(db, 'reservation_installments', { reservationId: id, number: 1, dueDate: '2027-05-01', amountCents: 30000, paid: 1, paidMethod: 'cash' }); // date-literal-ok: fixed input.
  await pass();
  assert.equal(jobOf(id), null);
  db.prepare('UPDATE reservations SET complementAmount = 0 WHERE id = ?').run(id);
  await pass();
  assert.equal(jobOf(id).status, 'active');
});

test('an insurance given back before the subscription is never bought', async () => {
  const register = { payload: { refunds: [{ method: 'transfer', lines: [{ lineKey: `opt:${INSURANCE_OPTION_ID}`, amountTtc: 15 }] }], refundTotals: { withCash: 15 } } };
  const { db, pass, jobOf, clientFactory } = setup({ register });
  const paid = stay(db, { balancePaid: 1 }, { captured: [4.5, 10.5] });
  const acompte = stay(db, {});
  await pass();
  assert.deepEqual([jobOf(paid), jobOf(acompte), clientFactory.calls.createSubscription.length], [null, null, 0]);
});

test('a credit matched to the cent with only its date to correct is money in hand; an amount gap is not', async () => {
  const states = new Map([['deposit', { state: 'gap', tone: 'gap' }]]);
  const { db, pass, jobOf } = setup({ states });
  const id = stay(db, {}, { columns: { depositPaidCash: 0 } });
  await pass();
  assert.equal(jobOf(id), null);
  states.set('deposit', { state: 'gap', tone: 'warning' });
  await pass();
  assert.equal(jobOf(id).status, 'active');
});

test('an adopted policy is sent the full item, since it may hold older figures', async () => {
  const { db, pass, clientFactory } = setup({ client: { createError: Object.assign(new Error('duplicate'), { status: 422 }), existing: { reference: 'MT-OLD' } } });
  stay(db, {});
  await pass();
  await pass();
  assert.equal(clientFactory.calls.updateSubscription.length, 1);
  assert.equal(clientFactory.calls.updateSubscription[0].body.items[0].price, 300);
});

test('once paid, only a line sold at the premium follows; a cold cache prices it at the measured rate', (t) => {
  const cold = createInsuranceProcessor({
    settings: fakeMeetchSettings(), logger: silentLogger, buildClient: () => null, cacheModel: () => ({ getCachedPremium: () => null }),
  });
  t.mock.method(registry, 'all', () => [{ id: cold.id, quotePostProcessor: cold }]);
  t.mock.method(registry, 'isLive', () => true);
  const { db } = setup();
  const id = stay(db, {}, { columns: { depositAmount: 94.5, balanceAmount: 220.5 } });
  insertRow(db, 'reservation_options', { reservationId: id, optionId: 20, quantity: 1, unitPrice: 80, billedUnits: 1, priceType: 'per_stay', totalPrice: 80, offered: 0 });
  const line = () => quoteStoredReservation(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(id)).optionLines.find((l) => Number(l.optionId) === INSURANCE_OPTION_ID);
  assert.equal(line().totalPrice, 19);
  db.prepare('UPDATE reservation_options SET insurancePremiumCents = 1000, insuranceMarginVatRate = 20 WHERE reservationId = ? AND optionId = ?').run(id, INSURANCE_OPTION_ID);
  assert.deepEqual([line().totalPrice, line().insurancePremiumCents], [15, 1000], 'a line sold with a margin keeps what was agreed');
});
