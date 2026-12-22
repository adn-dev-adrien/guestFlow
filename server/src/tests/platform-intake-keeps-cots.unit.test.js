// specs/guest-app/guest-app-baby-bed-offer.md rule 1 — a platform intake writes no `babyBeds`: a fiche it re-applies keeps the cots already on it (booked by the guest or the operator),
// and a new one keeps its default (none).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const sdk = require('../plugins/sdk');

seed();
db.prepare('UPDATE properties SET maxBabies = 3').run();
db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 2, 0, 'free')").run();

test('a patch without `babyBeds` leaves the fiche\'s cots as they are, and the babies are still written', () => {
  const id = stay();
  assert.equal(row(id).babyBeds, 0, 'a new fiche: no cot');
  db.prepare('UPDATE reservations SET babies = 1, babyBeds = 1 WHERE id = ?').run(id);
  const done = sdk.core.reservations.update(id, { babies: 2, adults: 3 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const after = row(id);
  assert.deepEqual([after.babies, after.adults, after.babyBeds], [2, 3, 1]);
});

test('a patch without `babyBeds` on a fiche with none adds none, whatever the babies', () => {
  const id = stay();
  const done = sdk.core.reservations.update(id, { babies: 2 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([row(id).babies, row(id).babyBeds], [2, 0]);
});
