// specs/gift-vouchers/gift-voucher-campaigns.md §5, rules 3, 11 and specs/tech/prune-run-migrations.md rule 11 — a new plugin starts with the one `lodging` campaign `sejour`, a draft at the defaults;
// the campaign is made once by the first migration, and what is written after it without a campaign reads as lodging.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { MIGRATIONS } = require('../migrations');
const createCampaignsModel = require('../models/campaignsModel');

test('a plugin never set up starts the campaign as a draft, at the defaults', () => {
  const db = new Database(':memory:');
  MIGRATIONS[0].up(db);
  const [campaign] = createCampaignsModel(db).list();
  assert.deepEqual([campaign.slug, campaign.kind, campaign.state, campaign.minAmountCents, campaign.maxAmountCents, campaign.validityMonths, campaign.vatRatePercent, campaign.ideas],
    ['sejour', 'lodging', 'draft', 2000, 200000, 18, 10, []]);
  MIGRATIONS[0].up(db);
  assert.equal(createCampaignsModel(db).list().length, 1, 'a second run adds no campaign');
});

test('a voucher or an order written without a campaign reads as lodging; a new database gets the campaign too', () => {
  const db = new Database(':memory:');
  MIGRATIONS.forEach((m) => m.up(db));
  assert.equal(createCampaignsModel(db).list().length, 1);
  db.prepare("INSERT INTO gift_voucher_orders (amountCents, source, createdAt) VALUES (5000, 'manual', '2026-11-03T10:00:00Z')").run(); // date-literal-ok: the suite runs on its own clock, never the real today
  assert.equal(db.prepare('SELECT contents FROM gift_voucher_orders').get().contents, '{"kind":"lodging"}');
});
