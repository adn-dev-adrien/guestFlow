// specs/devis/devis-extras-parity-and-price-lock.md rule 23 (D-L2-6 / D-L2-7, 2026-12-10): a devis is direct and nothing else.
// A row stored on another channel is normalized to `direct` with the engine's price columns, and every reader agrees on it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const { refreshDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');

const { db, inDays } = f;
f.seed();
db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES ('Airbnb', 1, 1, 1, 0)").run();
db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES ('Booking', 1, 0, 0, 0)").run();
db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES ('Lodgify', 0, 0, 0, 1)").run();
refreshDirectChannels(db);

const row = (id) => db.prepare('SELECT platform, finalPrice, touristTaxTotal, depositAmount, balanceAmount, balanceDueDate, devisStatus FROM reservations WHERE id = ?').get(id);
// A devis stored on another channel before rule 23, with the columns that channel's old engine wrote.
function legacyDevis(platform, start = 60) {
  const created = devisModel.create(f.stayBody({ startDate: inDays(start), endDate: inDays(start + 3), adults: 2 }));
  assert.ok(created.ok, JSON.stringify(created));
  const id = created.data.id;
  db.prepare('UPDATE reservations SET platform = ?, touristTaxTotal = 0, balanceAmount = 300 WHERE id = ?').run(platform, id);
  return id;
}

test('rule 23 (d1): a paid-link conversion of a legacy remitting-platform devis gives a DIRECT stay worth what the link charges', () => {
  const id = legacyDevis('Airbnb');
  const link = devisModel.recomputeQuote(id);
  assert.ok(link.touristTaxTotal > 0, 'the direct read carries the tourist tax');
  const out = devisModel.convertToReservation(id, { allowConflict: true, paidLinkType: 'full' });
  assert.ok(out.ok, JSON.stringify(out));
  const stay = db.prepare('SELECT platform, finalPrice, touristTaxTotal, depositAmount, balanceAmount FROM reservations WHERE id = ?').get(out.data.reservationId);
  assert.equal(stay.platform, 'direct');
  assert.equal(stay.touristTaxTotal, link.touristTaxTotal);
  assert.equal(stay.finalPrice, link.finalPrice);
  assert.equal(Math.round((stay.depositAmount + stay.balanceAmount) * 100), Math.round((link.depositAmount + link.balanceAmount) * 100));
});

test('rule 23 (d2): the schedule reads one channel — findById, recomputeQuote and the stored columns agree on a legacy Booking devis', () => {
  const id = legacyDevis('Booking', 10);
  const quote = devisModel.recomputeQuote(id);
  const read = devisModel.findById(id);
  assert.equal(read.balanceDueDate, quote.balanceDueDate);
  assert.equal(read.depositAmount, quote.depositAmount);
  devisModel.normalizeChannelOf(id);
  const stored = row(id);
  assert.equal(stored.platform, 'direct');
  assert.equal(stored.balanceDueDate, quote.balanceDueDate);
  assert.equal(devisModel.findById(id).balanceDueDate, quote.balanceDueDate);
});

test('rule 23: the startup migration normalizes every non-direct devis (named platform and counts-as-direct), refreshes open ones, and is idempotent', () => {
  const air = legacyDevis('Airbnb', 80);
  const lodgify = legacyDevis('Lodgify', 90);
  const direct = devisModel.create(f.stayBody({ startDate: inDays(100), endDate: inDays(102) })).data.id;
  const untouched = row(direct);
  const converted = legacyDevis('Booking', 110);
  db.prepare("UPDATE reservations SET devisStatus = 'converted', convertedReservationId = 999999 WHERE id = ?").run(converted);
  const convertedBefore = row(converted);
  const done = devisModel.normalizeLegacyChannels().sort((a, b) => a - b);
  assert.deepEqual(done, [air, lodgify, converted].sort((a, b) => a - b));
  for (const id of [air, lodgify]) {
    const q = devisModel.recomputeQuote(id);
    assert.equal(row(id).platform, 'direct');
    assert.equal(row(id).finalPrice, q.finalPrice);
    assert.equal(row(id).touristTaxTotal, q.touristTaxTotal);
    assert.equal(row(id).balanceAmount + row(id).depositAmount, q.balanceAmount + q.depositAmount);
  }
  assert.deepEqual(row(direct), untouched);
  assert.deepEqual({ ...row(converted), platform: null }, { ...convertedBefore, platform: null }, 'a converted devis only changes its label');
  assert.equal(row(converted).platform, 'direct');
  assert.deepEqual(devisModel.normalizeLegacyChannels(), [], 'second boot writes nothing');
});

test('rule 23 (d4): a devis save whose sent channel is not direct is refused, a counts-as-direct channel included', () => {
  const id = devisModel.create(f.stayBody({ startDate: inDays(120), endDate: inDays(122) })).data.id;
  for (const platform of ['Lodgify', 'Booking', 'airbnb']) {
    const created = devisModel.create(f.stayBody({ startDate: inDays(120), endDate: inDays(122), platform }));
    assert.equal(created.code, 'DEVIS_DIRECT_ONLY', platform);
    const updated = devisModel.update(id, f.stayBody({ startDate: inDays(120), endDate: inDays(122), platform }));
    assert.equal(updated.code, 'DEVIS_DIRECT_ONLY', platform);
    assert.equal(updated.error, 'Un devis se fait en vente directe.');
  }
  assert.ok(devisModel.update(id, f.stayBody({ startDate: inDays(120), endDate: inDays(122), platform: 'direct' })).ok);
});
