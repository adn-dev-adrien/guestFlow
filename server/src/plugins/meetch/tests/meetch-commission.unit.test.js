// specs/plugins/meetch-cancellation-insurance.md rule 39 — the commission of a policy is booked: dated movements, the difference only.
// The lines the export writes from them: accounting-export's `insurance-commission-entry`.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { runMeetchSubscriptionPass } = require('../subscriptionRunner');
const { createMeetchController } = require('../controller');
const { createCommissions, commissionCentsOf } = require('../commissions');
const { freshMeetchDb, fakeMeetchSettings, insertReservation, silentLogger } = require('./meetchFixtures');

const WINDOW = { from: '2027-01-01', to: '2027-12-31' }; // date-literal-ok: read against the injected clock below.
const PRODUCTION = { environment: 'production', productionApiBase: 'https://meetch.example/v1', commissionPercent: 30 };

function setup(config = PRODUCTION) {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const state = { at: '2027-06-01T10:00:00', config, taxed: true }; // date-literal-ok: the injected clock.
  const now = () => new Date(state.at);
  const settingsModel = { config: () => fakeMeetchSettings(state.config).config(), upsert: () => {} };
  // 5.5 % all taxes included, 9 % of insurance tax inside.
  const buildClient = () => ({
    async computePricing(productId, amount) {
      const price = Math.round(amount * 5.5) / 100;
      return { price, taxes: state.taxed ? Math.round((price * 900) / 109) / 100 : null };
    },
    async createSubscription(body) { return { reference: `MT-${body.order_reference}` }; },
    async updateSubscription() {},
    async cancelSubscription() {},
  });
  const deps = { db, settingsModel, model, buildClient, statesOf: () => new Map(), now, logger: silentLogger };
  return {
    db, state, pass: () => runMeetchSubscriptionPass({ ...deps, registerOf: () => null }, 'test'),
    controller: createMeetchController(deps),
    movements: () => createCommissions(db).journal(WINDOW).entries,
  };
}

const stay = (db) => {
  const id = insertReservation(db, { balancePaid: 1 });
  db.prepare("UPDATE reservation_options SET totalPrice = 20, unitPrice = 20, billedUnits = 1, priceType = 'per_stay', acompteContribTtc = 20 WHERE reservationId = ?").run(id);
  return id;
};

test('30 % of the premium excluding tax: 55 € with 4,54 € of tax earn 15,14 €; an unknown tax or rate earns nothing yet', () => {
  assert.equal(commissionCentsOf({ premiumAmount: 55, premiumTaxes: 4.54 }, 30), 1514);
  assert.equal(commissionCentsOf({ premiumAmount: 55, premiumTaxes: null }, 30), null);
  assert.equal(commissionCentsOf({ premiumAmount: 55, premiumTaxes: 4.54 }, null), null);
});

test('one movement at the subscription, dated that day, and no second one at the next passes', async () => {
  const { db, state, pass, movements } = setup();
  stay(db);
  await pass();
  state.at = '2027-06-02T10:00:00'; // date-literal-ok: the injected clock.
  await pass();
  const found = movements();
  assert.equal(found.length, 1);
  assert.equal(found[0].date, '2027-06-01'); // date-literal-ok: the injected clock.
  // 300 € insured → 16,50 € of premium, 1,36 € of tax.
  assert.equal(found[0].amountCents, 454);
  // specs/accounting/finance-insurance-commission.md rule 4 — the Suivi financier names the premium and the policy's state.
  assert.deepEqual([found[0].premiumCents, found[0].cancelled], [1650, false]);
});

test('pre-production books nothing', async () => {
  const { db, pass, movements } = setup({ commissionPercent: 30 });
  stay(db);
  await pass();
  assert.equal(db.prepare("SELECT status FROM meetch_subscriptions").get().status, 'active');
  assert.deepEqual(movements(), []);
});

test('a rate set later books the policy that day; a rate changed afterwards leaves it alone', async () => {
  const { db, state, pass, movements } = setup({ ...PRODUCTION, commissionPercent: null });
  stay(db);
  await pass();
  assert.deepEqual(movements(), []);
  state.config = PRODUCTION;
  await pass();
  state.config = { ...PRODUCTION, commissionPercent: 20 };
  await pass();
  assert.deepEqual(movements().map((m) => m.amountCents), [454]);
});

test('a tax Meetch states late is asked again, and the policy booked that day', async () => {
  const { db, state, pass, movements } = setup();
  stay(db);
  state.taxed = false;
  await pass();
  await pass();
  assert.deepEqual(movements(), []);
  state.taxed = true;
  state.at = '2027-06-03T10:00:00'; // date-literal-ok: the injected clock.
  await pass();
  assert.deepEqual(movements().map((m) => [m.date.slice(8), m.amountCents]), [['03', 454]]);
});

test('new dates book nothing; a premium that drops, then a policy cancelled at Meetch: two reversals dated their own day, down to zero', async () => {
  const { db, state, pass, controller, movements } = setup();
  const id = stay(db);
  await pass();
  const taxes = () => db.prepare('SELECT premiumTaxes FROM meetch_subscriptions').get().premiumTaxes;
  assert.equal(taxes(), 1.36);
  // Meetch states no tax during the date change: the one already known stays.
  state.taxed = false;
  db.prepare("UPDATE reservations SET startDate = date(startDate, '+1 day'), endDate = date(endDate, '+1 day') WHERE id = ?").run(id);
  await pass();
  assert.equal(taxes(), 1.36);
  assert.equal(movements().length, 1);
  state.taxed = true;
  // The insured amount falls from 300 € to 200 €.
  db.prepare("UPDATE reservations SET endDate = date(endDate, '-1 day') WHERE id = ?").run(id);
  state.at = '2027-06-10T10:00:00'; // date-literal-ok: the injected clock.
  await pass();
  assert.equal(taxes(), 0.91);
  state.at = '2027-06-12T10:00:00'; // date-literal-ok: the injected clock.
  await controller.cancel({ params: { id } }, { json: () => {}, status: () => ({ json: (body) => assert.fail(JSON.stringify(body)) }) });
  const found = movements();
  assert.deepEqual(found.map((m) => [m.date.slice(8), m.amountCents]), [['01', 454], ['10', -151], ['12', -303]]);
  assert.ok(found.every((m) => m.cancelled && m.premiumCents === 1100));
});

test('a cancelled stay keeps the commission; a deleted one keeps its entry, named by the policy', async () => {
  const { db, pass, movements } = setup();
  const id = stay(db);
  await pass();
  db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(id);
  await pass();
  assert.equal(movements().length, 1);
  db.pragma('foreign_keys = ON');
  db.prepare('DELETE FROM reservations WHERE id = ?').run(id);
  const [left] = movements();
  assert.equal(left.reservationId, null);
  assert.deepEqual([left.client, left.amountCents], [{ firstName: '', lastName: '' }, 454]);
  assert.match(left.reference, /^MT-/);
});
