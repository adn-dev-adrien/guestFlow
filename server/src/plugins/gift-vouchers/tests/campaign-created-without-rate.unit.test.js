// specs/settings/settings-fewer-fields.md rule 19 — a lodging campaign created through the API without a rate starts at the stay rate in force
// (0 without VAT), never at a fixed 10 %; a rate sent is kept, a blank one is refused as before, and a campaign already stored is not touched.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { MIGRATIONS } = require('../migrations');
const createCampaignsModel = require('../models/campaignsModel');
const { buildCampaignsController } = require('../controllers/campaignsController');

const BODY = { name: 'Séjour été', title: 'Bon cadeau', kind: 'lodging', validityMonths: 12, minAmountCents: 2000, maxAmountCents: 200000, ideas: [] };

function setup(stayVatRate) {
  const db = new Database(':memory:');
  MIGRATIONS.forEach((m) => m.up(db));
  const campaigns = createCampaignsModel(db);
  const controller = buildCampaignsController({ campaigns, catalogue: { element: () => null }, offerService: { campaignStatus: () => ({}), invalidateIdeas: () => {} }, stayVatRate });
  return { db, campaigns, controller };
}
const call = (handler, req) => {
  let out;
  handler({ body: {}, params: {}, ...req }, { status(code) { out = { status: code }; return this; }, json(body) { out = { ...(out || { status: 200 }), body }; return this; } });
  return out;
};
const rateOf = (db, id) => db.prepare('SELECT vatRatePercent FROM gift_voucher_campaigns WHERE id = ?').get(id).vatRatePercent;

test('rule 19 — created without a rate, the campaign takes the stay rate in force', () => {
  for (const [stay, expected] of [[() => 10, 10], [() => 5.5, 5.5], [() => 0, 0]]) {
    const { db, controller } = setup(stay);
    const created = call(controller.create, { body: { ...BODY, slug: 'ete' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(rateOf(db, created.body.id), expected);
  }
});

test('rule 19 — a rate sent is kept, a blank one is refused, a stored campaign keeps its own', () => {
  const { db, campaigns, controller } = setup(() => 0);
  const kept = call(controller.create, { body: { ...BODY, slug: 'a', vatRatePercent: 20 } });
  assert.equal(rateOf(db, kept.body.id), 20);
  assert.equal(call(controller.create, { body: { ...BODY, slug: 'b', vatRatePercent: '' } }).status, 422);
  const seeded = campaigns.list()[0];
  assert.equal(rateOf(db, seeded.id), 10);
  const updated = call(controller.update, { params: { id: String(seeded.id) }, body: { title: 'Autre titre' } });
  assert.equal(updated.status, 200);
  assert.equal(rateOf(db, seeded.id), 10);
});
