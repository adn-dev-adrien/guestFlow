// specs/guest-app/guest-app-bath-session-access.md rules 13, 14 — the gate keys of the outside bath sessions: `session-<bookingId>` created in the same window as a lodging’s (3 h before, 2 h after),
// labelled « <ressource> · séance · <prénom> », with no `stay` block; their results stored against that string; a booking that is gone — or whose gate was switched off — is revoked.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { freshDb, addStay, fakePush, silent } = require('./gateKeysFixtures');
const { buildKeyList, describeSession } = require('../keys');
const { receiveResults, parseResult } = require('../results');
const { createGateKeysModel, migrateTextId } = require('../keysModel');
const { keyUrlOf } = require('../../guest-app/gate');
const { usableInvitation } = require('../invitationView');

const at = (iso) => new Date(iso);
// A session 19:00-21:00 Paris on 2026-10-07 (CEST): its key opens at 16:00 Paris (14:00Z) and closes at 23:00 Paris (21:00Z).
const session = (over = {}) => ({
  bookingId: 7, resourceName: 'Bain nordique', firstName: 'Marie', date: '2026-10-07', start: '19:00', end: '21:00', ...over, // date-literal-ok: the suite hands its own clock, never the real today
});
const NOW = at('2026-10-05T10:00:00.000Z'); // date-literal-ok: the suite hands its own clock, never the real today

test('rule 13: a session is listed with the contract’s opaque id, the lodging’s margins, its own label and no stay block', () => {
  const { model } = freshDb();
  const list = buildKeyList(model, NOW, { sessions: [session()] });
  assert.deepEqual(list.keys, [{
    reservationId: 'session-7', action: 'create', label: 'Bain nordique · séance · Marie', startsAt: '2026-10-07T14:00:00.000Z', endsAt: '2026-10-07T21:00:00.000Z', // date-literal-ok: the suite hands its own clock, never the real today
  }]);
  assert.equal('stay' in list.keys[0], false);
  assert.equal(describeSession(session({ start: 'x' })), null);
});

test('rule 13: it enters the list a week ahead, like a stay, and leaves it once its window is over', () => {
  const { model } = freshDb();
  assert.deepEqual(buildKeyList(model, at('2026-09-30T13:59:59.000Z'), { sessions: [session()] }).keys, []); // date-literal-ok: the suite hands its own clock, never the real today
  assert.equal(buildKeyList(model, at('2026-09-30T14:00:00.000Z'), { sessions: [session()] }).keys.length, 1); // date-literal-ok: the suite hands its own clock, never the real today
  assert.deepEqual(buildKeyList(model, at('2026-10-07T21:00:00.000Z'), { sessions: [session()] }).keys, []); // date-literal-ok: the suite hands its own clock, never the real today
});

test('rule 13: stays and sessions share the list; an extended session is listed with its new end', () => {
  const { db, model } = freshDb();
  addStay(db, { startDate: '2026-10-06', endDate: '2026-10-08' }); // date-literal-ok: the suite hands its own clock, never the real today
  const keys = buildKeyList(model, NOW, { sessions: [session({ end: '22:00' })] }).keys;
  assert.equal(keys.length, 2);
  assert.equal(keys.find((k) => k.reservationId === 'session-7').endsAt, '2026-10-07T22:00:00.000Z'); // date-literal-ok: the suite hands its own clock, never the real today
});

test('rule 13: the result of a session key is filed against its string id, with the window it was listed with', async () => {
  const { model } = freshDb();
  const sessionKeys = () => new Map([['session-7', describeSession(session())]]);
  const out = await receiveResults({
    model, pushService: fakePush(), logger: silent, now: NOW, sessionKeys,
  }, { results: [{ reservationId: 'session-7', action: 'create', ok: true, state: 'not_yet', code: '1234', url: 'https://acces.example.test/#i=1' }, { reservationId: 'session-0x', action: 'create', ok: true }] });
  assert.equal(out.body.stored, 1, 'an id that is neither a reservation nor a session key is not filed');
  const row = model.get('session-7');
  assert.deepEqual([row.reservationId, row.label, row.startsAt, row.url], ['session-7', 'Bain nordique · séance · Marie', '2026-10-07T14:00:00.000Z', 'https://acces.example.test/#i=1']); // date-literal-ok: the suite hands its own clock, never the real today
  assert.equal(parseResult({ reservationId: 'session-7', action: 'create', ok: true }).reservationId, 'session-7');
  assert.equal(parseResult({ reservationId: '12', action: 'create', ok: true }).reservationId, 12, 'a stay’s id stays a number');
});

test('rule 13: a cancelled or deleted booking, or a gate switched off, holding a key is revoked until its window is over', async () => {
  const { model } = freshDb();
  await receiveResults({ model, pushService: fakePush(), logger: silent, now: NOW, sessionKeys: () => new Map([['session-7', describeSession(session())]]) }, { results: [{ reservationId: 'session-7', action: 'create', ok: true, state: 'not_yet', code: '1234' }] });
  const revoked = buildKeyList(model, NOW, { sessions: [] }).keys;
  assert.deepEqual(revoked.map((k) => [k.reservationId, k.action, k.endsAt]), [['session-7', 'revoke', '2026-10-07T21:00:00.000Z']]); // date-literal-ok: the suite hands its own clock, never the real today
  assert.equal(revoked[0].label, 'Bain nordique · séance · Marie');
  assert.deepEqual(buildKeyList(model, at('2026-10-07T21:00:00.000Z'), { sessions: [] }).keys, [], 'nothing to revoke once the window is over'); // date-literal-ok: the suite hands its own clock, never the real today
  await receiveResults({ model, pushService: fakePush(), logger: silent, now: NOW }, { results: [{ reservationId: 'session-7', action: 'revoke', ok: true }] });
  assert.deepEqual(buildKeyList(model, NOW, { sessions: [] }).keys, [], 'a successful revoke is not asked again');
});

test('rule 14: the guest’s gate screen reads the session key as a stay’s — the link the house reported', async () => {
  const { db, model } = freshDb();
  await receiveResults({ model, pushService: fakePush(), logger: silent, now: NOW, sessionKeys: () => new Map([['session-7', describeSession(session())]]) }, { results: [{ reservationId: 'session-7', action: 'create', ok: true, state: 'active', code: '1234', url: 'https://acces.example.test/#i=1' }] });
  assert.equal(usableInvitation(db, 'session-7').url, 'https://acces.example.test/#i=1');
  assert.equal(typeof keyUrlOf, 'function');
});

test('the migration to a TEXT key keeps every stay’s result, and a second run changes nothing', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE gate_key_results (reservationId INTEGER PRIMARY KEY, action TEXT NOT NULL, ok INTEGER NOT NULL, state TEXT, code TEXT, url TEXT, error TEXT, message TEXT, label TEXT, startsAt TEXT, endsAt TEXT, receivedAt TEXT NOT NULL, alertedError TEXT, propertyId INTEGER)`);
  db.prepare("INSERT INTO gate_key_results (reservationId, action, ok, code, receivedAt, propertyId) VALUES (12, 'create', 1, 'AB', '2026-10-01T00:00:00Z', 3), (130, 'revoke', 1, NULL, '2026-10-02T00:00:00Z', NULL)").run(); // date-literal-ok: the suite hands its own clock, never the real today
  migrateTextId(db);
  assert.deepEqual(db.prepare('SELECT reservationId, action, code, propertyId FROM gate_key_results ORDER BY CAST(reservationId AS INTEGER)').all(), [
    { reservationId: '12', action: 'create', code: 'AB', propertyId: 3 }, { reservationId: '130', action: 'revoke', code: null, propertyId: null },
  ]);
  const model = createGateKeysModel(db);
  assert.equal(model.get(12).code, 'AB', 'a number still finds its row');
  model.upsertResult({ reservationId: 'session-9', action: 'create', ok: true, receivedAt: 'now' });
  assert.equal(model.get('session-9').action, 'create');
  migrateTextId(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gate_key_results').get().n, 3);
});
