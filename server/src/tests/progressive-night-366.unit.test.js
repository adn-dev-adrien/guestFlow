// specs/pricing/tariff-recipes.md §3.6 rule 39 + D7 (loop r1, C16) — a progressive season carries its last tier to EVERY night of a stay,
// night 366 (the longest stay D7 allows) included: it is never billed at the full base rate.
const test = require('node:test');
const assert = require('node:assert/strict');
const { getProgressiveExtraNightPrice, buildProgressivePreview } = require('../domains/pricing/utils/pricing/nights');
const { MAX_STAY_NIGHTS } = require('../domains/reservations/utils/stayDates');

const RULE = { pricePerNight: 100, progressiveTiers: [{ nightNumber: 2, extraNightPrice: 50 }] };

test('rule 39 — the last night of a 366-night stay carries the last tier', () => {
  assert.equal(MAX_STAY_NIGHTS, 366);
  for (const night of [2, 364, 365, 366]) assert.equal(getProgressiveExtraNightPrice(RULE, night, 100), 50, `night ${night}`);
  assert.equal(getProgressiveExtraNightPrice(RULE, 1, 100), 100, 'night 1 is the base night (no tier: the base price)');
});

test('rule 39 — the default preview reaches the longest stay', () => {
  const preview = buildProgressivePreview(100, RULE.progressiveTiers);
  const last = preview.rows.slice(-1)[0];
  assert.equal(Number(last.nightNumber), 366);
});
