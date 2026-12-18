/**
 * specs/plugins/meetch-cancellation-insurance.md rules 7, 13-14, 16-20 — the subscription pass: scan and qualification,
 * the live premium, adoption on a duplicate order reference, the back-off, the single push, the date update.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel, retryDelayMs } = require('../subscriptionsModel');
const { runMeetchSubscriptionPass } = require('../subscriptionRunner');
const {
  freshMeetchDb, fakeMeetchSettings, insertReservation, fakeMeetchClientFactory, fakePushService, silentLogger,
} = require('./meetchFixtures');

const NOW_ISO = '2027-06-01T10:00:00Z'; // date-literal-ok: the clock injected into the pass.
const NOW = () => new Date(NOW_ISO);

async function pass(db, model, { settings = fakeMeetchSettings(), clientFactory = fakeMeetchClientFactory(), push = fakePushService(), now = NOW } = {}) {
  const summary = await runMeetchSubscriptionPass({
    db, settingsModel: settings, model, buildClient: clientFactory, pushService: push, now, logger: silentLogger,
  }, 'test');
  return { summary, push, clientFactory };
}

test('rule 15 — premium computed live on the accommodation, then POST with Meetch\'s premium as insurance_amount', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const id = insertReservation(db); // 3 nights × 100 €
  const clientFactory = fakeMeetchClientFactory({ premium: 15, reference: 'MT777' });
  const { summary } = await pass(db, model, { clientFactory });
  assert.equal(summary.subscribed, 1);
  assert.deepEqual(clientFactory.calls.computePricing, [{ productId: 'prod_1', amount: 300 }]);
  const body = clientFactory.calls.createSubscription[0];
  assert.equal(body.order_amount, 300);
  assert.equal(body.insurance_amount, 15, 'the premium, not the guest line');
  assert.equal(body.buyer_email, 'jeanne@x.fr');
  const job = model.getByReservationId(id, 'preprod');
  assert.equal(job.status, 'active');
  assert.equal(job.meetchReference, 'MT777');
  assert.equal(job.insuredAmount, 300);
  assert.equal(job.premiumAmount, 15);
  assert.equal(job.billedAmount, 9, 'the sold line rides along');
  assert.equal(job.sentStartDate, '2027-07-01'); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  db.close();
});

test('rule 14 — qualification: engaged, future, insured, a reservation; an offered line is still subscribed', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const ok = insertReservation(db);
  const offered = insertReservation(db, { insuranceOffered: 1 });
  const noDeposit = insertReservation(db, { depositPaid: 0 });
  const uninsured = insertReservation(db, { insured: false });
  const started = insertReservation(db, { startDate: '2027-05-30', endDate: '2027-06-03' }); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  const devis = insertReservation(db, { kind: 'devis' });
  const cancelled = insertReservation(db, { kind: 'cancelled' });
  const platform = insertReservation(db, { platform: 'booking' });
  await pass(db, model);
  const subscribed = [ok, offered].map((id) => model.getByReservationId(id, 'preprod'));
  assert.deepEqual(subscribed.map((j) => j && j.status), ['active', 'active']);
  for (const id of [noDeposit, uninsured, started, devis, cancelled, platform]) assert.equal(model.getByReservationId(id, 'preprod'), null, `reservation ${id}`);
  db.close();
});

test('rule 3 — unconfigured: no call, nothing enqueued', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  insertReservation(db);
  const clientFactory = fakeMeetchClientFactory();
  const { summary } = await pass(db, model, { settings: fakeMeetchSettings({ marginPoints: null }), clientFactory });
  assert.deepEqual(summary, { skipped: 'unconfigured' });
  assert.equal(clientFactory.calls.computePricing.length, 0);
  db.close();
});

test('rule 16 — a duplicate order reference is adopted: no second policy', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const id = insertReservation(db);
  const clientFactory = fakeMeetchClientFactory({
    createError: Object.assign(new Error('duplicate'), { status: 422 }), existing: { reference: 'MT-OLD', order_reference: 'GF-1' },
  });
  await pass(db, model, { clientFactory });
  assert.equal(clientFactory.calls.findByOrderReference.length, 1);
  assert.equal(model.getByReservationId(id, 'preprod').meetchReference, 'MT-OLD');
  assert.equal(model.getByReservationId(id, 'preprod').status, 'active');
  db.close();
});

test('rule 16 — transient failure: back-off 5 min, 30 min, 2 h, then 6 h; retried when due', async () => {
  assert.deepEqual([1, 2, 3, 4, 9].map(retryDelayMs), [5 * 60e3, 30 * 60e3, 2 * 3600e3, 6 * 3600e3, 6 * 3600e3]);
  const db = freshMeetchDb();
  const model = buildModel(db);
  const id = insertReservation(db);
  const down = fakeMeetchClientFactory({ failWith: Object.assign(new Error('down'), { status: 503 }) });
  await pass(db, model, { clientFactory: down });
  const job = model.getByReservationId(id, 'preprod');
  assert.equal(job.status, 'failed');
  assert.equal(job.errorKind, 'transient');
  assert.equal(job.nextAttemptAt, new Date(new Date(NOW_ISO).getTime() + 5 * 60e3).toISOString());
  const early = fakeMeetchClientFactory();
  await pass(db, model, { clientFactory: early });
  assert.equal(early.calls.createSubscription.length, 0, 'not due yet');
  const later = fakeMeetchClientFactory();
  await pass(db, model, { clientFactory: later, now: () => new Date('2027-06-01T10:06:00Z') }); // date-literal-ok: injected clock.
  assert.equal(model.getByReservationId(id, 'preprod').status, 'active');
  db.close();
});

test('rule 16 — a refusal (other 4xx) is not retried automatically and keeps Meetch\'s message', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const id = insertReservation(db);
  const refused = fakeMeetchClientFactory({ createError: Object.assign(new Error('x'), { status: 422, meetchMessage: 'Montant refusé' }), existing: null });
  await pass(db, model, { clientFactory: refused });
  const job = model.getByReservationId(id, 'preprod');
  assert.equal([job.status, job.errorKind, job.lastError, job.nextAttemptAt].join('|'), 'failed|refused|Montant refusé|');
  const again = fakeMeetchClientFactory();
  await pass(db, model, { clientFactory: again, now: () => new Date('2027-06-02T10:00:00Z') }); // date-literal-ok: injected clock.
  assert.equal(again.calls.createSubscription.length, 0);
  db.close();
});

test('rule 16 — a client without e-mail fails with kind data and no call', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  db.prepare("UPDATE clients SET email = '' WHERE id = 1").run();
  const id = insertReservation(db);
  const clientFactory = fakeMeetchClientFactory();
  await pass(db, model, { clientFactory });
  const job = model.getByReservationId(id, 'preprod');
  assert.equal([job.errorKind, job.lastError].join('|'), 'data|E-mail du client manquant.');
  assert.equal(clientFactory.calls.createSubscription.length, 0);
  db.close();
});

test('rule 16 — a failed job whose stay no longer qualifies is abandoned', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const id = insertReservation(db);
  await pass(db, model, { clientFactory: fakeMeetchClientFactory({ failWith: Object.assign(new Error('down'), { status: 503 }) }) });
  db.prepare('DELETE FROM reservation_options WHERE reservationId = ?').run(id);
  const later = fakeMeetchClientFactory();
  const { summary } = await pass(db, model, { clientFactory: later, now: () => new Date('2027-06-02T10:00:00Z') }); // date-literal-ok: injected clock.
  assert.equal(summary.dropped, 1);
  assert.equal(model.getByReservationId(id, 'preprod'), null);
  assert.equal(later.calls.createSubscription.length, 0);
  db.close();
});

test('rule 17 — the push goes out at the first failure only', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  insertReservation(db);
  const push = fakePushService();
  const down = () => fakeMeetchClientFactory({ failWith: Object.assign(new Error('down'), { status: 503 }) });
  await pass(db, model, { clientFactory: down(), push });
  await pass(db, model, { clientFactory: down(), push, now: () => new Date('2027-06-01T10:06:00Z') }); // date-literal-ok: injected clock.
  assert.equal(push.sent.length, 1);
  assert.equal(push.sent[0].prefKey, 'meetch');
  db.close();
});

test('rule 18 — dates changed on an active policy: a PUT with the full item; a failure is kept for the fiche', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const id = insertReservation(db);
  await pass(db, model);
  db.prepare("UPDATE reservations SET startDate = '2027-07-02', endDate = '2027-07-05' WHERE id = ?").run(id); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  const failing = fakeMeetchClientFactory({ updateError: Object.assign(new Error('down'), { status: 503 }) });
  await pass(db, model, { clientFactory: failing });
  let job = model.getByReservationId(id, 'preprod');
  assert.equal([job.status, job.errorKind].join('|'), 'active|dates');
  const ok = fakeMeetchClientFactory();
  await pass(db, model, { clientFactory: ok, now: () => new Date('2027-06-01T10:06:00Z') }); // date-literal-ok: injected clock.
  const put = ok.calls.updateSubscription[0];
  assert.equal(put.ref, 'MT123456');
  assert.equal(put.body.items.length, 1);
  assert.equal(put.body.items[0].event_date_start.slice(0, 10), '2027-07-02'); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  job = model.getByReservationId(id, 'preprod');
  assert.equal([job.sentStartDate, job.sentEndDate, job.errorKind].join('|'), '2027-07-02|2027-07-05|');
  db.close();
});

test('rule 13 — environments are kept apart: a preprod policy is no cover in production', async () => {
  const db = freshMeetchDb();
  const model = buildModel(db);
  const id = insertReservation(db);
  await pass(db, model);
  const prod = fakeMeetchClientFactory({ reference: 'MT-PROD' });
  await pass(db, model, { settings: fakeMeetchSettings({ environment: 'production', productionApiBase: 'https://api.example/v1' }), clientFactory: prod });
  assert.equal(model.getByReservationId(id, 'preprod').meetchReference, 'MT123456');
  assert.equal(model.getByReservationId(id, 'production').meetchReference, 'MT-PROD');
  db.close();
});
