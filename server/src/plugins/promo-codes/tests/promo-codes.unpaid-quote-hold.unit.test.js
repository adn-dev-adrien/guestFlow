// specs/site/promo-codes.md rule 9 — an untouched, unpaid public devis holds its use for 72 h only; an operator-touched one, a paid one or a converted one keeps it.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  testDb, reservation, client, insertRow,
} = require('../../../tests/testDb');
const { todayIso } = require('../../../shared/localDate');
const publicPromo = require('../../website-booking/publicPromo');

const HOUR = 60 * 60 * 1000;
const sqliteUtc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

function publicDevis(db, over = {}) {
  const id = reservation(db, {
    kind: 'devis', requestOrigin: 'public', devisStatus: 'draft', clientId: client(db), createdAt: sqliteUtc(Date.now() - 100 * HOUR), validUntil: null, ...over,
  });
  return `lodging:${id}`;
}

test('rule 9 — an untouched unpaid public devis holds its use for 72 h after its creation, then gives it back', () => {
  const db = testDb();
  const old = publicDevis(db);
  const young = publicDevis(db, { createdAt: sqliteUtc(Date.now() - 71 * HOUR) });
  assert.equal(publicPromo.stillHeld(db, old, todayIso()), false);
  assert.equal(publicPromo.stillHeld(db, young, todayIso()), true);
});

test('rule 9 — a devis the operator touched, one with a paid link, a converted one and a quote typed by the operator keep their use', () => {
  const db = testDb();
  const today = todayIso();
  assert.equal(publicPromo.stillHeld(db, publicDevis(db, { devisStatus: 'sent' }), today), true, 'sent by the operator');
  assert.equal(publicPromo.stillHeld(db, publicDevis(db, { operatorSeenAt: sqliteUtc(Date.now()) }), today), true, 'opened by the operator');
  const paid = publicDevis(db);
  insertRow(db, 'payment_links', { reservationId: Number(paid.split(':')[1]), type: 'deposit', status: 'paid' });
  assert.equal(publicPromo.stillHeld(db, paid, today), true, 'paid link');
  assert.equal(publicPromo.stillHeld(db, publicDevis(db, { convertedReservationId: reservation(db) }), today), true, 'converted');
  assert.equal(publicPromo.stillHeld(db, publicDevis(db, { requestOrigin: null }), today), true, 'typed by the operator');
});
