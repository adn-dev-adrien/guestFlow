// specs/settings/settings-fewer-fields.md rule 19 — a new lodging campaign starts with the stay VAT rate in force, not a fixed 10 %.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCampaignsController } = require('../controllers/campaignsController');

const answer = (stayVatRate) => {
  const controller = buildCampaignsController({ campaigns: {}, catalogue: {}, offerService: {}, stayVatRate });
  let body;
  controller.defaults({}, { json: (value) => { body = value; } });
  return body;
};

test('rule 19 — the rate offered is the stay rate in force', () => {
  assert.deepEqual(answer(() => 10), { vatRatePercent: 10 });
  assert.deepEqual(answer(() => 5.5), { vatRatePercent: 5.5 });
});

test('rule 19 — without VAT the rate offered is 0', () => {
  assert.deepEqual(answer(() => 0), { vatRatePercent: 0 });
  assert.deepEqual(answer(undefined), { vatRatePercent: 0 });
});
