const test = require('node:test');
const assert = require('node:assert/strict');

// specs/linen/manual-laundry-additions.md §4.3 — GET list behind /api/laundry/manual-additions (the PUT is superseded by PUT /drop-off, see laundry-inline-quantities).
const { create } = require('../manualAdditionsController');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

/** `YYYY-MM-DD`, `days` after today: the dates of this suite hang on it (specs/tech/server-test-isolation.md rule 6). */
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

const ZEROS = { singleBeds: 0, doubleBeds: 0, babyBeds: 0, largeTowels: 0, mediumTowels: 0, smallTowels: 0 };

function fakeRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

// Minimal in-memory stub mirroring the real model's set/listAll contract (clamp + all-zero delete).
function stubModel() {
  const store = {};
  return {
    listAll: () => JSON.parse(JSON.stringify(store)),
    set: (date, counts) => {
      const c = { ...ZEROS, singleBeds: Math.max(0, Math.round(Number(counts.singleBeds) || 0)) };
      if (Object.values(c).every((v) => v === 0)) { delete store[date]; return { ...ZEROS }; }
      store[date] = c; return c;
    },
  };
}

test('GET → { additions } map', () => {
  const m = stubModel(); m.set(inDays(-147), { singleBeds: 2 });
  const res = fakeRes();
  create(m).listAdditions({}, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body.additions), [inDays(-147)]);
});
