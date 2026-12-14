// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 32 and rule 3 (owner decision D-L2-3, round 3 pass 3) — a platform that collects AND remits the tax,
// sale WITHOUT a brut: the party sold is the one the solde was paid for (captured when the solde is paid, `touristTaxSoldAdults` / `touristTaxSoldOccupants`,
// a brut-less later save never wipes it). Adults added afterwards owe their tax in the arrival complement and the declaration rows; the platform's own
// part (struck amount, report row) stays the SOLD party's tax.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { catchUpTouristTaxSnapshots } = require('../domains/reservations/models/touristTaxSnapshotRepairModel');
const { PLATFORM, PCT, NO_ACOMPTE, S, C, fiche, put, pay, rowOf, preview, ficheOf, reportOf, db } = require('./touristTaxLoopFixture');

test('P3 — remitting platform, no brut, solde paid, 2 → 3 adults: 2,40 in the complement, platform row stays 4,80', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2 });
  pay(stay.id, S);
  assert.deepEqual(reportOf(stay.id), { us: 0, platform: 4.8 });
  await put(stay, { adults: 3 });
  const row = rowOf(stay.id);
  assert.equal(row.touristTaxTotal, 2.4);
  assert.equal(row.touristTaxAddedGuestsAmount, 2.4);
  assert.equal(row.complementAmount, 2.4);
  assert.equal(row.platformPaidGuests, null, 'no extra-guest supplement is billed');
  assert.deepEqual(reportOf(stay.id), { us: 0, platform: 4.8 }, 'the added row is declared once the complement is collected');
  pay(stay.id, C);
  assert.deepEqual(reportOf(stay.id), { us: 2.4, platform: 4.8 });
  assert.equal(ficheOf(stay.id).touristTaxTotal, 2.4);
  assert.equal((await preview(stay)).touristTaxTotal, 2.4);
});

test('P3 — the sold party survives later brut-less saves and the complement mark', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2 });
  pay(stay.id, S);
  await put(stay, { adults: 3 });
  await put(stay, { adults: 3, notes: 'again' });
  assert.equal(rowOf(stay.id).touristTaxTotal, 2.4);
  pay(stay.id, C);
  await put(stay, { adults: 3, notes: 'once more' });
  assert.equal(rowOf(stay.id).touristTaxTotal, 2.4);
  assert.deepEqual(reportOf(stay.id), { us: 2.4, platform: 4.8 });
});

test('P3 — a party that shrinks after the payout adds nothing', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 0);
  assert.equal(rowOf(stay.id).complementAmount, 0);
});

test('P3 — percentage property: a child added after the payout owes only its share', async () => {
  const stay = fiche(PCT, PLATFORM.remitted, { adults: 2 });
  pay(stay.id, S);
  const before = reportOf(stay.id);
  await put(stay, { children: 1 });
  assert.equal(reportOf(stay.id).platform, before.platform, 'the platform part never moves');
  assert.equal(rowOf(stay.id).touristTaxTotal, rowOf(stay.id).touristTaxAddedGuestsAmount);
});

test('P3 — a stay not paid yet has no sold party: nothing is stamped', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2 });
  await put(stay, { adults: 3 });
  const row = db.prepare('SELECT touristTaxSoldAdults, touristTaxSoldOccupants FROM reservations WHERE id = ?').get(stay.id);
  assert.deepEqual({ ...row }, { touristTaxSoldAdults: null, touristTaxSoldOccupants: null });
  assert.equal(rowOf(stay.id).touristTaxTotal, 0);
});


test('P3 — a direct stay holds no sold party', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  const row = db.prepare('SELECT touristTaxSoldAdults FROM reservations WHERE id = ?').get(stay.id);
  assert.equal(row.touristTaxSoldAdults, null);
});

test('P3 — the every-boot catch-up gives a platform stay already paid the party of today, once', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2 });
  pay(stay.id, S);
  db.prepare('UPDATE reservations SET touristTaxSoldAdults = NULL, touristTaxSoldOccupants = NULL WHERE id = ?').run(stay.id);
  catchUpTouristTaxSnapshots(db);
  const held = () => ({ ...db.prepare('SELECT touristTaxSoldAdults, touristTaxSoldOccupants FROM reservations WHERE id = ?').get(stay.id) });
  assert.deepEqual(held(), { touristTaxSoldAdults: 2, touristTaxSoldOccupants: 2 });
  db.prepare('UPDATE reservations SET adults = 3 WHERE id = ?').run(stay.id);
  catchUpTouristTaxSnapshots(db);
  assert.deepEqual(held(), { touristTaxSoldAdults: 2, touristTaxSoldOccupants: 2 }, 'a party held is never rewritten');
});
