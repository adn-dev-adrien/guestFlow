// specs/gift-vouchers/gift-voucher-campaigns.md rule 47 — a visual is at most 4.5 MB, so a campaign's two visuals and its JSON always fit the
// 10 MB recipe (rule 10): every campaign exports into a recipe the import takes back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_UPLOAD_BYTES } = require('../visualImages');
const { MAX_RECIPE_BYTES, MAX_JSON_BYTES } = require('../recipe');

test('rule 47 — two visuals at the upload limit plus the largest campaign.json stay under the recipe limit', () => {
  assert.equal(MAX_UPLOAD_BYTES, 4.5 * 1024 * 1024);
  assert.ok(2 * MAX_UPLOAD_BYTES + MAX_JSON_BYTES < MAX_RECIPE_BYTES);
});
