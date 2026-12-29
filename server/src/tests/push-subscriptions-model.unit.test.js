const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow } = require('./testDb');

const { create: createModel } = require('../domains/emails/models/pushSubscriptionsModel');

// specs/guest-app/pwa-push-notifications.md §5 — per-(user,device) subscriptions + per-user prefs (default ON).

function freshModel() {
  const db = testDb();
  for (const id of [1, 2]) {
    insertRow(db, 'users', { id, email: `user${id}@test.fr`, passwordHash: 'x' });
    insertRow(db, 'user_roles', { userId: id, role: 'admin' });
  }
  return { db, model: createModel(db) };
}

const sub = (endpoint) => ({ endpoint, keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } });

test('subscribe stores a (user, device) row; re-subscribe upserts by endpoint', () => {
  const { db, model } = freshModel();
  assert.equal(model.subscribe(1, sub('https://push/aaa')).ok, true);
  model.subscribe(1, sub('https://push/bbb'));
  assert.equal(db.prepare('SELECT COUNT(*) c FROM push_subscriptions WHERE userId = 1').get().c, 2);
  // Same endpoint, different user → upsert (no duplicate row, userId updated).
  model.subscribe(2, sub('https://push/aaa'));
  assert.equal(db.prepare('SELECT COUNT(*) c FROM push_subscriptions').get().c, 2);
  assert.equal(db.prepare("SELECT userId FROM push_subscriptions WHERE endpoint = 'https://push/aaa'").get().userId, 2);
});

test('subscribe rejects a malformed subscription', () => {
  const { model } = freshModel();
  assert.equal(model.subscribe(1, { endpoint: 'x' }).error, 'INVALID_SUBSCRIPTION');
  assert.equal(model.subscribe(1, null).error, 'INVALID_SUBSCRIPTION');
});

test('unsubscribe / removeByEndpoint delete the row (idempotent)', () => {
  const { db, model } = freshModel();
  model.subscribe(1, sub('https://push/aaa'));
  model.unsubscribe('https://push/aaa');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM push_subscriptions').get().c, 0);
  model.removeByEndpoint('https://push/aaa'); // no throw on absent
});

test('preferences default to all-ON with no row; setPreferences is a partial update', () => {
  const { model } = freshModel();
  assert.deepEqual(model.getPreferences(1), { newReservation: true, arrivals: true, departures: true, breakfast: true, purchaseReminder: true });
  model.setPreferences(1, { arrivals: false });
  assert.deepEqual(model.getPreferences(1), { newReservation: true, arrivals: false, departures: true, breakfast: true, purchaseReminder: true });
  // A plugin channel is read and written only when the caller names it (the live plugins' channels).
  model.setPreferences(1, { newReservation: false, breakfast: false, neat: false }, ['neat']);
  assert.deepEqual(model.getPreferences(1, ['neat']), { newReservation: false, arrivals: false, departures: true, breakfast: false, purchaseReminder: true, neat: false });
  assert.deepEqual(model.getPreferences(1), { newReservation: false, arrivals: false, departures: true, breakfast: false, purchaseReminder: true });
});

test('subscriptionsForPref returns subs of users whose pref is ON (default ON when no prefs row)', () => {
  const { model } = freshModel();
  model.subscribe(1, sub('https://push/u1')); // no prefs row → all ON
  model.subscribe(2, sub('https://push/u2'));
  model.setPreferences(2, { arrivals: false });

  const arrivals = model.subscriptionsForPref('arrivals').map((s) => s.endpoint).sort();
  assert.deepEqual(arrivals, ['https://push/u1'], 'user 2 opted out of arrivals');
  const news = model.subscriptionsForPref('newReservation').map((s) => s.endpoint).sort();
  assert.deepEqual(news, ['https://push/u1', 'https://push/u2']);
  // Breakfast pref: default ON, individually opt-out-able (specs/sas/sas-breakfast-bread-and-push.md rule 6).
  assert.deepEqual(model.subscriptionsForPref('breakfast').map((s) => s.endpoint).sort(), ['https://push/u1', 'https://push/u2']);
  model.setPreferences(1, { breakfast: false });
  assert.deepEqual(model.subscriptionsForPref('breakfast').map((s) => s.endpoint), ['https://push/u2']);
  assert.deepEqual(model.subscriptionsForPref('bogus'), []);
});
