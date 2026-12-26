/**
 * specs/plugins/meetch-cancellation-insurance.md rule 26 and specs/payments/cancellation-insurance.md rule 30 (loop dec3 insurance-1) — the insured amount is what the guest really pays for the stay
 * after every discount (the insurance line excluded): declared to Meetch, billed by Meetch, and the base of the guest's line, one figure.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { runMeetchSubscriptionPass, buildStaySnapshot } = require('../subscriptionRunner');
const { createMeetchController } = require('../controller');
const { freshMeetchDb, fakeMeetchSettings, insertReservation, INSURANCE_OPTION_ID, silentLogger } = require('./meetchFixtures');

const NOW = () => new Date('2027-06-01T10:00:00Z'); // date-literal-ok: the clock injected into the pass.

// Meetch's own grid, linear at 5 %: the premium is asked on the amount declared.
function linearFactory(calls) {
  return () => ({
    async computePricing(productId, amount) { calls.priced.push(amount); return { price: Math.round(amount * 5) / 100, taxes: 0 }; },
    async createSubscription(body) { calls.bodies.push(body); return { reference: 'MT1' }; },
    async findByOrderReference() { return null; },
  });
}

// 10 nights × 100 € = 1 000 €, the line sold at 6,5 % (5 + 1,5 pt) = 65 €.
function stay(db, discount, { extra = () => {} } = {}) {
  const id = insertReservation(db, { startDate: '2027-07-01', endDate: '2027-07-11' }); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  db.prepare('UPDATE reservation_options SET totalPrice = 65, unitPrice = 65, billedUnits = 1, priceType = ? WHERE reservationId = ?').run('per_stay', id);
  db.prepare('UPDATE reservations SET stayDiscountMode = ?, stayDiscountValue = ? WHERE id = ?').run(discount.mode, discount.value, id);
  extra(id);
  return id;
}

async function subscribe(db) {
  const calls = { priced: [], bodies: [] };
  const model = buildModel(db);
  await runMeetchSubscriptionPass({ db, settingsModel: fakeMeetchSettings(), model, buildClient: linearFactory(calls), now: NOW, logger: silentLogger }, 'test');
  return { calls, model };
}

test('rule 26 — a 50 % promo code: declared 500, premium 25, guest line 32,50 (6,5 % of 500), margin 7,50', async () => {
  const db = freshMeetchDb();
  const id = stay(db, { mode: 'percent', value: 50 });
  const { calls, model } = await subscribe(db);
  assert.deepEqual(calls.priced, [500]);
  assert.equal(calls.bodies[0].order_amount, 500);
  assert.equal(calls.bodies[0].insurance_amount, 25);
  const job = model.getByReservationId(id, 'preprod');
  assert.equal(job.insuredAmount, 500);
  assert.equal(job.billedAmount, 32.5, 'what the guest really pays for the line');
  const ctl = createMeetchController({ db, model, settingsModel: fakeMeetchSettings(), logger: silentLogger });
  assert.equal(ctl.buildFicheBlock(db.prepare('SELECT * FROM reservations WHERE id = ?').get(id)).marginAmount, 7.5);
  db.close();
});

test('rule 26 — a fixed-amount discount with an option: the options\' share never lowers the insured amount', async () => {
  const db = freshMeetchDb();
  const id = stay(db, { mode: 'amount', value: 216 }, {
    extra: (reservationId) => db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered) VALUES (?, 20, 1, 80, 1, ?, 80, 0)').run(reservationId, 'per_stay'),
  });
  const { calls, model } = await subscribe(db);
  // base 1 000 + 65 + 80 = 1 145, 216 € shared pro rata: accommodation share 188,63 -> insured 811,37; line share 12,26 -> line 52,74.
  const job = model.getByReservationId(id, 'preprod');
  assert.equal(job.insuredAmount, calls.priced[0]);
  assert.ok(job.insuredAmount < 820 && job.insuredAmount > 800, `insured ${job.insuredAmount}`);
  assert.ok(Math.abs(job.billedAmount - job.insuredAmount * 0.065) <= 0.011, `billed ${job.billedAmount} vs ${job.insuredAmount * 0.065}`);
  db.close();
});

test('rule 26 — buildStaySnapshot on a stay without discount is unchanged', () => {
  const db = freshMeetchDb();
  const id = insertReservation(db);
  const snapshot = buildStaySnapshot(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(id));
  assert.equal(snapshot.insuredAmount, 300);
  assert.equal(snapshot.insuranceAmount, 9);
  assert.ok(INSURANCE_OPTION_ID);
  db.close();
});
