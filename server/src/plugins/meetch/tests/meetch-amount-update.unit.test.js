/**
 * specs/plugins/meetch-cancellation-insurance.md rules 33 and 38 — a changed amount is sent with a PUT of the full item;
 * a failure is retried; a higher premium waits for the money.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { runMeetchSubscriptionPass } = require('../subscriptionRunner');
const { createMeetchController } = require('../controller');
const { insertRow } = require('../../../tests/testDb');
const {
  freshMeetchDb, fakeMeetchSettings, insertReservation, silentLogger,
} = require('./meetchFixtures');

const at = (iso) => () => new Date(iso);
const NOW = at('2027-06-01T10:00:00Z'); // date-literal-ok: the clock injected into the pass.

function setup() {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const meetch = { puts: [], failing: false };
  const buildClient = () => ({
    async computePricing(productId, amount) { return { price: Math.round(amount * 5) / 100, taxes: 0 }; },
    async createSubscription() { return { reference: 'MT1' }; },
    async findByOrderReference() { return null; },
    async updateSubscription(ref, body) {
      if (meetch.failing) throw Object.assign(new Error('down'), { status: 503 });
      meetch.puts.push(body);
      return { reference: ref };
    },
  });
  const deps = { db, model, settingsModel: fakeMeetchSettings(), buildClient, logger: silentLogger };
  const pass = (now = NOW) => runMeetchSubscriptionPass({ ...deps, now }, 'test');
  const controller = createMeetchController({ ...deps, now: NOW });
  const block = (id) => controller.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id));
  return { db, model, meetch, pass, block, controller };
}

const addCleaning = (db, id, price = 80) => insertRow(db, 'reservation_options', { reservationId: id, optionId: 20, quantity: 1, unitPrice: price, billedUnits: 1, priceType: 'per_stay', totalPrice: price, offered: 0 });
const setLine = (db, id, total) => db.prepare('UPDATE reservation_options SET totalPrice = ? WHERE reservationId = ? AND optionId = 10').run(total, id);
const jobOf = (model, id) => model.getByReservationId(id, 'preprod');

test('a higher and a lower amount are both sent with the full item and the live premium', async () => {
  const { db, model, meetch, pass, block } = setup();
  const id = insertReservation(db);
  await pass();
  addCleaning(db, id);
  assert.equal(block(id).warning, 'amount_line_behind');
  await pass();
  assert.equal(meetch.puts.length, 0, 'the guest is still billed the old premium: nothing goes');
  setLine(db, id, 19);
  assert.equal(block(id).warning, 'amount_changed');
  await pass();
  assert.deepEqual([meetch.puts[0].items[0].price, meetch.puts[0].items[0].insurance_amount], [380, 19]);
  assert.deepEqual([jobOf(model, id).insuredAmount, jobOf(model, id).premiumAmount], [380, 19]);
  db.prepare('DELETE FROM reservation_options WHERE reservationId = ? AND optionId = 20').run(id);
  setLine(db, id, 15);
  await pass();
  assert.equal(meetch.puts[1].items[0].price, 300);
  assert.equal(block(id).warning, null);
  await pass();
  assert.equal(meetch.puts.length, 2);
});

test('a failed PUT stores nothing, shows on the fiche, and « Réessayer maintenant » sends it', async () => {
  const { db, model, meetch, pass, block, controller } = setup();
  const id = insertReservation(db);
  await pass();
  addCleaning(db, id);
  setLine(db, id, 19);
  meetch.failing = true;
  await pass();
  assert.equal(jobOf(model, id).insuredAmount, 300);
  assert.deepEqual([block(id).status, block(id).warning], ['active', 'amount_not_sent']);
  assert.equal(block(id).lastError, 'Réponse de Meetch : down');
  meetch.failing = false;
  await pass();
  assert.equal(meetch.puts.length, 0, 'not due before the back-off');
  const res = { status() { return this; }, json(body) { this.body = body; return this; } };
  await controller.retry({ params: { id: String(id) } }, res);
  assert.equal(meetch.puts[0].items[0].price, 380);
  assert.equal(res.body.meetch.warning, null);
});

test('rule 38 — an increase the money in hand does not cover waits, the dates still go', async () => {
  const { db, model, meetch, pass, block } = setup();
  const id = insertReservation(db);
  db.prepare('UPDATE reservations SET depositAmount = 16 WHERE id = ?').run(id);
  await pass();
  addCleaning(db, id);
  db.prepare("UPDATE reservation_options SET totalPrice = 19 WHERE reservationId = ? AND optionId != 20").run(id);
  assert.equal(block(id).warning, 'amount_waiting_payment');
  await pass();
  assert.equal(meetch.puts.length, 0);
  db.prepare("UPDATE reservations SET endDate = '2027-07-05' WHERE id = ?").run(id); // date-literal-ok: fixed input.
  await pass();
  assert.equal(meetch.puts[0].items[0].price, 300, 'the dates go with the amount Meetch holds');
  db.prepare('UPDATE reservations SET depositAmount = 100 WHERE id = ?').run(id);
  setLine(db, id, 24);
  await pass();
  assert.ok(meetch.puts[1].items[0].price > 380);
  assert.equal(jobOf(model, id).insuredAmount, meetch.puts[1].items[0].price);
});
