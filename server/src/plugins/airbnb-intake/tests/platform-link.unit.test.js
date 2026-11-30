// specs/platforms/ical-date-change-auto-approval.md rule 7 — Airbnb provides the link of a stay: the reservation page its
// confirmation mail named, when the mail's sender was verified; nothing otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { requirePlugins } = require('../../sdk/testing');
if (!requirePlugins(['airbnb-intake'])) return;

const { buildModel, TABLE_SQL, addSenderVerifiedColumn, addParserVersionColumn } = require('../intakesModel');

function registered() {
  const db = new Database(':memory:');
  db.exec(TABLE_SQL);
  addSenderVerifiedColumn(db);
  addParserVersionColumn(db);
  const captured = [];
  const noop = new Proxy(function noop() {}, { get: () => noop, apply: () => noop });
  const ctx = new Proxy({}, {
    get(_, key) {
      if (key === 'db') return db;
      if (key === 'id') return 'airbnb-intake';
      if (key === 'migrations') return () => {};
      if (key === 'settings') return { declare: () => {}, get: () => '', set: () => {} };
      if (key === 'platformLinks') return { provide: (platformKey, resolve) => captured.push({ platformKey, resolve }) };
      return noop;
    },
  });
  require('../index').register(ctx);
  return { db, provider: captured.find((c) => c.platformKey === 'airbnb'), intakes: buildModel(db) };
}

const PAGE = 'https://www.airbnb.fr/hosting/reservations/details/HMABCDE12';

test('rule 7: the plugin provides the airbnb platform', () => {
  assert.ok(registered().provider);
});

test('rule 7: a stay with a verified confirmation mail opens the reservation page that mail named', () => {
  const { db, provider, intakes } = registered();
  // date-literal-ok: a mail timestamp, never compared with today
  intakes.insert({ messageId: '<m1>', receivedAt: '2026-11-01T10:00:00Z', confirmationCode: 'HMABCDE12', parsed: { reservationUrl: PAGE }, status: 'applied', senderVerified: true });
  db.prepare('UPDATE airbnb_intakes SET reservationId = 31').run();
  assert.equal(provider.resolve({ id: 31 }), PAGE);
});

test('rule 7: a stay with no intake, or whose sender could not be verified, has no link', () => {
  const { db, provider, intakes } = registered();
  assert.equal(provider.resolve({ id: 31 }), null);
  // date-literal-ok: a mail timestamp, never compared with today
  intakes.insert({ messageId: '<m2>', receivedAt: '2026-11-01T10:00:00Z', parsed: { reservationUrl: PAGE }, status: 'proposed', senderVerified: false });
  db.prepare('UPDATE airbnb_intakes SET reservationId = 31').run();
  assert.equal(provider.resolve({ id: 31 }), null);
});
