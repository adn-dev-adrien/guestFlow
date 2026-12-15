// specs/devis/devis-extras-parity-and-price-lock.md rule 23 (owner rule D-L2-4, 2026-12-10, loop 2 round 3 finance-devis-d1):
// a devis stored on a platform before the rule is read as direct by « Prolonger » and by a website request update.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const { refreshDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');

const { db, inDays } = f;
f.seed();
db.prepare(`INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES ('Booking', 1, 0, 0, 0)`).run();
refreshDirectChannels(db);

const legacyDevis = () => {
  const created = devisModel.create(f.stayBody({ startDate: inDays(60), endDate: inDays(62) }));
  assert.ok(created.ok, JSON.stringify(created));
  db.prepare("UPDATE reservations SET platform = 'Booking' WHERE id = ?").run(created.data.id);
  return created.data.id;
};
const platformOf = (id) => db.prepare('SELECT platform FROM reservations WHERE id = ?').get(Number(id)).platform;

test('rule 23: « Prolonger » of a legacy platform devis succeeds and stores direct', () => {
  const id = legacyDevis();
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(inDays(-2), id);
  assert.ok(devisModel.previewExtension(id).ok);
  const out = devisModel.extend(id);
  assert.ok(out.ok, JSON.stringify(out));
  assert.equal(platformOf(id), 'direct');
});

test('rule 23: a website request on a legacy platform devis succeeds and stores direct', () => {
  const id = legacyDevis();
  const out = devisModel.updateFromPublicRequest(id, { adults: 3, children: 0, teens: 0, babies: 0 }, { note: 'again' });
  assert.ok(out.ok, JSON.stringify(out));
  assert.equal(platformOf(id), 'direct');
});

test('rule 23: a direct devis is untouched by the channel reading', () => {
  const created = devisModel.create(f.stayBody({ startDate: inDays(70), endDate: inDays(72) }));
  const out = devisModel.updateFromPublicRequest(created.data.id, { adults: 2, children: 0, teens: 0, babies: 0 }, { note: 'x' });
  assert.ok(out.ok, JSON.stringify(out));
  assert.equal(platformOf(created.data.id), 'direct');
});

test('rule 23: recomputeQuote (PDF, payment link, quote mail) reads a legacy devis on a remitting platform as direct', () => {
  db.prepare(`INSERT OR IGNORE INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES ('Airbnb', 1, 1, 1, 0)`).run();
  refreshDirectChannels(db);
  const created = devisModel.create(f.stayBody({ startDate: inDays(80), endDate: inDays(83), adults: 2 }));
  assert.ok(created.ok, JSON.stringify(created));
  const id = created.data.id;
  const pick = (q) => ({ price: q.finalPrice, tax: q.touristTaxTotal, deposit: q.depositAmount, balance: q.balanceAmount });
  const asDirect = pick(devisModel.recomputeQuote(id));
  db.prepare("UPDATE reservations SET platform = 'Airbnb' WHERE id = ?").run(id);
  assert.deepEqual(pick(devisModel.recomputeQuote(id)), asDirect);
});
