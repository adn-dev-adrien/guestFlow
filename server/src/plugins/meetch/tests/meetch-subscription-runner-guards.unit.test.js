/**
 * specs/plugins/meetch-cancellation-insurance.md rules 3, 14, 16 and 22 — the pass needs the connection only, a 0 €
 * line is sold only when « offert », a duplicate lookup that fails keeps the create call's own error, and the fiche
 * block of a stay not yet subscribed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { runMeetchSubscriptionPass } = require('../subscriptionRunner');
const { createMeetchController } = require('../controller');
const {
  freshMeetchDb, fakeMeetchSettings, insertReservation, fakeMeetchClientFactory, silentLogger,
} = require('./meetchFixtures');

const NOW = () => new Date('2027-06-01T10:00:00Z'); // date-literal-ok: the clock injected into the pass.

const pass = (db, model, { settings = fakeMeetchSettings(), clientFactory = fakeMeetchClientFactory() } = {}) => runMeetchSubscriptionPass({
  db, settingsModel: settings, model, buildClient: clientFactory, pushService: null, now: NOW, logger: silentLogger,
}, 'test');

test('rule 3 — a missing margin or notice link never stops the pass: only the connection is needed', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const id = insertReservation(db);
  const summary = await pass(db, model, { settings: fakeMeetchSettings({ marginPoints: null, documentsUrl: '', ratePercent: null }) });
  assert.equal(summary.subscribed, 1);
  assert.equal(model.getByReservationId(id, 'preprod').status, 'active');
  db.close();
});

test('rule 3 — a production connection with no resolvable address is not a connection', async () => {
  const db = freshMeetchDb();
  insertReservation(db);
  const summary = await pass(db, buildModel(db), { settings: fakeMeetchSettings({ environment: 'production', productionApiBase: '' }) });
  assert.deepEqual(summary, { skipped: 'unconfigured' });
  db.close();
});

test('rule 14 — a 0 € line is subscribed only when « offert »; a 0 € left by a pricing fallback is not', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const offered = insertReservation(db, { insuranceOffered: 1 });
  const fallback = insertReservation(db);
  db.prepare('UPDATE reservation_options SET totalPrice = 0, offered = 0 WHERE reservationId = ?').run(fallback);
  const summary = await pass(db, model);
  assert.equal(summary.subscribed, 1);
  assert.equal(model.getByReservationId(offered, 'preprod').status, 'active');
  assert.equal(model.getByReservationId(fallback, 'preprod'), null);
  db.close();
});

test('rule 22 — the fiche says « non souscrite » for a 0 € line that is not offered, « après paiement et rapprochement » for a stay waiting', () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const controller = createMeetchController({ db, settingsModel: fakeMeetchSettings(), model, logger: silentLogger, now: NOW });
  const block = (id) => controller.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id));

  const waiting = insertReservation(db, { depositPaid: 0 });
  assert.deepEqual([block(waiting).status, block(waiting).caption, block(waiting).warning], ['pending', 'Souscription après paiement et rapprochement.', null]);

  const zero = insertReservation(db);
  db.prepare('UPDATE reservation_options SET totalPrice = 0, offered = 0 WHERE reservationId = ?').run(zero);
  assert.deepEqual([block(zero).status, block(zero).warning], ['not_subscribed', 'zero_amount']);

  const noLine = insertReservation(db, { insured: false });
  assert.equal(block(noLine), null);
  const noConnection = createMeetchController({ db, settingsModel: fakeMeetchSettings({ apiKey: '' }), model, logger: silentLogger, now: NOW });
  assert.equal(noConnection.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(waiting)), null);
  db.close();
});

test('rule 16 — a duplicate whose lookup fails or finds nothing keeps the create call\'s own error', async () => {
  for (const lookup of ['fails', 'empty']) {
    const db = freshMeetchDb();
    const model = buildModel(db);
    const id = insertReservation(db);
    const factory = fakeMeetchClientFactory({ createError: Object.assign(new Error('x'), { status: 422, meetchMessage: 'Doublon refusé' }), existing: null });
    const build = (cfg) => ({
      ...factory(cfg),
      async findByOrderReference() { if (lookup === 'fails') throw Object.assign(new Error('down'), { status: 503 }); return null; },
    });
    await pass(db, model, { clientFactory: build });
    const job = model.getByReservationId(id, 'preprod');
    assert.equal([job.status, job.errorKind, job.lastError].join('|'), 'failed|refused|Doublon refusé', lookup);
    db.close();
  }
});
