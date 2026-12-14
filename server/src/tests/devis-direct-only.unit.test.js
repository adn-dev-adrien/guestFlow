// specs/devis/devis-extras-parity-and-price-lock.md rule 23 (owner rule D-L2-4, 2026-12-10): a devis is always a direct sale.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');

const { db, inDays } = f;
f.seed();
const body = (extra = {}) => f.stayBody({ startDate: inDays(40), endDate: inDays(42), ...extra });
const platformOf = (id) => db.prepare('SELECT platform FROM reservations WHERE id = ?').get(Number(id)).platform;

test('rule 23: a devis cannot be created on a platform channel', () => {
  const before = db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE kind = 'devis'").get().n;
  for (const platform of ['Booking', 'Airbnb', 'Booking.com']) {
    const out = devisModel.create(body({ platform }));
    assert.equal(out.status, 400, platform);
    assert.equal(out.code, 'DEVIS_DIRECT_ONLY');
    assert.equal(out.error, 'Un devis se fait en vente directe.');
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE kind = 'devis'").get().n, before);
});

test('rule 23: a direct devis is created, and a save cannot move it onto a platform', () => {
  const created = devisModel.create(body());
  assert.ok(created.ok, JSON.stringify(created));
  const id = created.data.id;
  assert.equal(platformOf(id), 'direct');
  const refused = devisModel.update(id, body({ platform: 'Booking' }));
  assert.equal(refused.code, 'DEVIS_DIRECT_ONLY');
  assert.equal(refused.status, 400);
  assert.equal(platformOf(id), 'direct');
  const kept = devisModel.update(id, body({ platform: 'direct' }));
  assert.ok(kept.ok, JSON.stringify(kept));
});
