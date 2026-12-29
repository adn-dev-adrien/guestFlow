/**
 * specs/plugins/meetch-cancellation-insurance.md rule 34 — a cancelled stay: the amount left to refund on the insured base
 * is computed by the server and sent only on the operator's click.
 */
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { createMeetchController } = require('../controller');
const { insertRow } = require('../../../tests/testDb');
// The refund register reads the application's own handle, so the stays live on it.
const appDb = require('../../../database');
require('../migrations').createTables(appDb);
for (const migration of require('../migrations').MIGRATIONS) migration.up(appDb);
require('../../../db/readViews').refreshReadViews(appDb);
const { createFunding } = require('../funding');
const {
  freshMeetchDb, fakeMeetchSettings, insertReservation, fakeMeetchClientFactory, silentLogger,
} = require('./meetchFixtures');

const NOW = () => new Date('2027-06-01T10:00:00Z'); // date-literal-ok: the clock injected into the controller.

const res = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

// 300 € of nights + 15 € of insurance, all paid in cash, then cancelled, with an active policy.
function cancelledStay({ failWith = null } = {}) {
  const db = appDb;
  for (const table of ['reservations', 'properties', 'clients', 'options', 'app_settings', 'meetch_subscriptions']) db.prepare(`DELETE FROM ${table}`).run();
  freshMeetchDb(db);
  const model = buildModel(db);
  const id = insertReservation(db, { balancePaid: 1 });
  db.prepare("UPDATE reservation_options SET totalPrice = 15, unitPrice = 15, billedUnits = 1, priceType = 'per_stay' WHERE reservationId = ?").run(id);
  db.prepare(`UPDATE reservations SET totalPrice = 300, finalPrice = 315, depositAmount = 94.5, balanceAmount = 220.5,
    kind = 'cancelled', cancelledAt = '2027-05-20 09:00:00' WHERE id = ?`).run(id); // date-literal-ok: fixed input.
  model.enqueue(id, 'preprod');
  model.markActive(model.getByReservationId(id, 'preprod').id, { reference: 'MT1', insuredAmount: 300, premiumAmount: 15, billedAmount: 15 });
  const clientFactory = fakeMeetchClientFactory({ failWith });
  const controller = createMeetchController({ db, model, settingsModel: fakeMeetchSettings(), buildClient: clientFactory, now: NOW, logger: silentLogger });
  const block = () => controller.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id));
  const send = async () => { const r = res(); await controller.refundableAmount({ params: { id: String(id) } }, r); return r; };
  return { db, model, id, block, send, clientFactory };
}

test('the insurance line is left out; nothing is sent until the click', async () => {
  const { block, send, clientFactory } = cancelledStay();
  assert.deepEqual([block().refundableAmount, block().refundableSentAmount], [300, null]);
  assert.equal(clientFactory.calls.sendRefundableAmount.length, 0);
  const r = await send();
  assert.deepEqual(clientFactory.calls.sendRefundableAmount, [{ ref: 'MT1', body: { refundable_amount: 300, cancellation_date: '2027-05-20' } }]); // date-literal-ok: fixed input.
  assert.equal(r.body.meetch.refundableSentAmount, 300);
});

test('a partial refund lowers the amount, which is then proposed again', async () => {
  const { db, id, block, send } = cancelledStay();
  await send();
  const refundId = insertRow(db, 'reservation_refunds', { reservationId: id, refundDate: '2027-05-25', method: 'transfer', totalTtc: 100 }); // date-literal-ok: fixed input.
  insertRow(db, 'reservation_refund_lines', { refundId, lineKey: 'accommodation', label: 'Hébergement', bucket: 'accommodation', amountTtc: 100, vatRate: 10 });
  assert.deepEqual([block().refundableAmount, block().refundableSentAmount], [200, 300]);
});

test('a refusal of Meetch stores nothing (502); a live stay is refused (409)', async () => {
  const { db, id, block, send } = cancelledStay({ failWith: Object.assign(new Error('no'), { status: 422 }) });
  assert.equal((await send()).statusCode, 502);
  assert.equal(block().refundableSentAmount, null);
  db.prepare("UPDATE reservations SET kind = 'reservation' WHERE id = ?").run(id);
  assert.equal((await send()).statusCode, 409);
});

test('rule 38 — money given back is no longer in hand', () => {
  const { db, id } = cancelledStay();
  const funding = createFunding({ db });
  const stay = () => db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);
  assert.equal(funding.inHandCents(stay()), 31500);
  insertRow(db, 'reservation_refunds', { reservationId: id, refundDate: '2027-05-25', method: 'transfer', totalTtc: 100 }); // date-literal-ok: fixed input.
  assert.equal(funding.inHandCents(stay()), 21500);
});
