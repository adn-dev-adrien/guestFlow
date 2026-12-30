// specs/platforms/mail-intake-on-ical-arrival.md rules 7-10 — « Réservations à compléter ».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const { buildController } = require('../domains/dashboard/controllers/unfilledStaysController');
const { CORE_SUMMARIES } = require('../domains/dashboard/utils/dashboardAttention');
const { createContext } = require('../plugins/sdk/createContext');
const registry = require('../plugins/sdk/registry');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8');

function setup({ records = [], live = () => true } = {}) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.pragma('foreign_keys = OFF');
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'La Granja')").run();
  const stay = (over = {}) => {
    const v = { sourceType: 'ical', age: '-2 hours', end: '+32 days', cancelled: 0, locked: 0, gross: null, ...over };
    return Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, kind, sourceType, createdAt, cancelledAt, icalSyncLocked, platformGrossAmount)
      VALUES (1, 1, date('now', '-1 day'), date('now', ?), 'greengo', 'reservation', ?, datetime('now', ?), CASE WHEN ? THEN datetime('now') END, ?, ?)`)
      .run(v.end, v.sourceType, v.age, v.cancelled, v.locked, v.gross).lastInsertRowid);
  };
  const controller = buildController({ db, registry: { all: () => records, isLive: live }, logger: { warn() {} } });
  const ids = () => { let body; controller.get({}, { json: (b) => { body = b; } }); return body.items.map((i) => i.reservationId); };
  return { db, stay, controller, ids };
}

test('rule 7: an unfilled iCal stay shows after one hour, ready to display', () => {
  const s = setup();
  const id = s.stay();
  s.stay({ age: '-50 minutes' });
  let body;
  s.controller.get({}, { json: (b) => { body = b; } });
  assert.deepEqual(body.items.map((i) => [i.reservationId, i.platform, i.propertyName]), [[id, 'GreenGo', 'La Granja']]);
});

test('rule 7: filled, saved, cancelled, over or manual is absent', () => {
  const s = setup();
  s.stay({ gross: 120 });
  s.stay({ locked: 1 });
  s.stay({ cancelled: 1 });
  s.stay({ end: '-3 days' });
  s.stay({ sourceType: 'manual' });
  assert.deepEqual(s.ids(), []);
});

test('rule 8: a fiche a live plugin speaks of is left out; an inactive, failed or throwing one hides nothing', () => {
  const speaks = { id: 'a', staySpokenFor: () => true };
  const shows = (options) => { const s = setup(options); s.stay(); return s.ids().length; };
  assert.equal(shows({ records: [speaks] }), 0);
  assert.equal(shows({ records: [speaks], live: () => false }), 1);
  assert.equal(shows({ records: [{ ...speaks, failed: 'x' }] }), 1);
  assert.equal(shows({ records: [{ id: 'b', staySpokenFor: () => { throw new Error('x'); } }] }), 1);
});

test('rule 10: acknowledged only after 24 hours, then gone from the list for good, and deleted with its stay', () => {
  const s = setup();
  const young = s.stay();
  const old = s.stay({ age: '-25 hours' });
  const post = (reservationId) => {
    const out = { status: 200 };
    s.controller.acknowledge({ params: { reservationId: String(reservationId) } }, { status(code) { out.status = code; return this; }, json() {} });
    return out.status;
  };
  assert.equal(post(young), 409);
  assert.equal(post(999), 404);
  assert.equal(post(old), 200);
  assert.equal(post(old), 200, 'idempotent');
  assert.deepEqual(s.ids(), [young]);
  s.db.pragma('foreign_keys = ON');
  s.db.prepare('DELETE FROM reservations WHERE id = ?').run(old);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM unfilled_stay_acknowledgements').get().n, 0);
});

test('ctx.staySpokenFor records one function on the plugin record', () => {
  const ctx = createContext('spoken-test', { db: null });
  assert.throws(() => ctx.staySpokenFor('no'), /function/);
  const fn = () => true;
  ctx.staySpokenFor(fn);
  assert.equal(registry.get('spoken-test').staySpokenFor, fn);
  assert.throws(() => ctx.staySpokenFor(fn), /already/);
  registry.discard('spoken-test');
});

test('rule 7: the home line counts the fiches', () => {
  const summary = CORE_SUMMARIES['unfilled-stays'];
  assert.equal(summary({ items: [] }), null);
  assert.deepEqual(summary({ items: [{}] }), { count: 1, title: 'Réservations à compléter', detail: '1 fiche à compléter', severity: 'todo' });
  assert.equal(summary({ items: [{}, {}] }).detail, '2 fiches à compléter');
});
