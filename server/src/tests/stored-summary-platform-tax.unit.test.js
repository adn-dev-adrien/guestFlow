// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 37 (and rule 3, tourist-tax-6) — the stored fiche prints the platform's tax as the
// report and the live quote read it: what the platform withheld when stated, else the party it sold (`touristTaxSoldParty.total`), else the tax less the added guests.

process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, controller, respond, seed, createStay, ADMIN } = require('./ledgerFixture');

seed();
db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform) VALUES ('Offerte', 1, 1)").run();

function stored(id) {
  const res = respond();
  controller.getById({ params: { id: String(id) }, user: ADMIN }, res);
  return res.body.storedSummary;
}

const stay = (set) => {
  const id = createStay({ platform: 'Offerte' });
  db.prepare(`UPDATE reservations SET ${set.sql} WHERE id = ?`).run(...set.args, id);
  return id;
};

test('rule 3 — no « Taxe retenue » typed: the platform part is the sold party the row keeps, in both keys', () => {
  const s = stored(stay({ sql: 'touristTaxTotal = ?, touristTaxSoldParty = ?', args: [7.2, JSON.stringify({ total: 4.8 })] }));
  assert.equal(s.touristTaxPlatformAmount, 4.8);
  assert.equal(s.touristTaxPlatformEstimate, 4.8);
});

test('rule 3 — a withheld amount typed wins for the amount, the estimate stays the sold party', () => {
  const s = stored(stay({ sql: 'touristTaxTotal = ?, touristTaxSoldParty = ?, platformTouristTaxAmount = ?', args: [0, JSON.stringify({ total: 4.8 }), 4] }));
  assert.equal(s.touristTaxPlatformAmount, 4);
  assert.equal(s.touristTaxPlatformEstimate, 4.8);
});

test('rule 3 — a remitting platform keeps a tax of 0 and no sold party: the engine\'s reading, as the report', () => {
  const s = stored(stay({ sql: 'touristTaxTotal = 0, touristTaxSoldParty = NULL', args: [] }));
  assert.ok(s.touristTaxPlatformEstimate > 0);
  assert.equal(s.touristTaxPlatformAmount, s.touristTaxPlatformEstimate);
});
