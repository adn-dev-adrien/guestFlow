require('./isolatedDb');
const test = require('node:test');
const assert = require('node:assert/strict');

// The public boundary refuses a stay starting before today (specs/site/public-api.md rule 8) and these
// fixtures' dates are fixed: today is pinned before all of them.
require('../../../domains/pricing/utils/reservationHelpers').getTodayIsoDate = () => '2026-01-01';
const Module = require('module');
const { testDb, settings, property, option, insertRow } = require('../../../tests/testDb');

/**
 * End-to-end regression guard for PROGRESSIVE-PER-PARTICIPANT options on the PUBLIC API
 * (specs/site/public-api.md). These options carry `priceType = 'per_participant_progressive'`: the
 * quantity sent by the client is the NUMBER OF PARTICIPANTS, and each successive participant is
 * billed at a (usually degressive) tier price.
 *
 * The WordPress booking widget asks the visitor for a participant count and sends it as the option
 * `quantity`; it does NO maths and relies entirely on the public `/quote` total. This test locks
 * that contract by driving the REAL public quote controller through the REAL pricing engine over an
 * in-memory DB, and asserting the public projection's `options[0].total` for several participant
 * counts — mirroring the values verified live on the Gîte (tiers 55 / 45 / 35).
 *
 * Only the applicability lookups and the availability helper are stubbed; pricing is the real thing.
 */

function withMocks(modules, fn) {
  const origRequire = Module.prototype.require;
  Module.prototype.require = function patched(id) {
    if (Object.prototype.hasOwnProperty.call(modules, id)) return modules[id];
    return origRequire.call(this, id);
  };
  try { return fn(); } finally { Module.prototype.require = origRequire; }
}

const { fakeRes } = require('../../../tests/fakeRes');

// In-memory DB with exactly the tables the pricing engine reads. Seeds one property, one fixed
// nightly rule, and the two progressive options that exist on the real Gîte.
function createDb() {
  const db = testDb();
  settings(db, { vatRate: 20 });
  // Room for the four participants: the public quote checks the capacity (public-api rule 8).
  property(db, { id: 1, name: 'Le Gite', maxGuests: 6, maxBabies: 0, depositPercent: 30, defaultCheckIn: '15:00' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, pricingMode: 'fixed', minNights: 1 });

  // "Animation enfants + bain nordique": 1->55, 2->100 (55+45), 3->135 (55+45+35), 4->170 (+35).
  option(db, { id: 15, title: 'Animation enfants + bain nordique', priceType: 'per_participant_progressive', price: 55, optionProgressiveTiers: JSON.stringify([
      { participantNumber: 1, unitPrice: 55 },
      { participantNumber: 2, unitPrice: 45 },
      { participantNumber: 3, unitPrice: 35 },
    ]) });
  // "Anim-visite animaux": no tier for participant 1 -> falls back to base price 30. 1->30, 2->60 (30+30), 3->65 (30+30+5).
  option(db, { id: 11, title: 'Anim-visite animaux', priceType: 'per_participant_progressive', price: 30, optionProgressiveTiers: JSON.stringify([
      { participantNumber: 2, unitPrice: 30 },
      { participantNumber: 3, unitPrice: 5 },
    ]) });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 15 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 11 });
  return db;
}

// Build the REAL controller (real pricing engine + real validation/projection); stub only the
// applicability lookups and the availability helper. `db` is injected as the in-memory database.
function buildController(db) {
  return withMocks({
    '../../database': db,
    '../../domains/catalogue/models/optionsModel': {
      listForProperty: () => [{ id: 15 }, { id: 11 }],
      getCancellationInsurance: () => null,
    },
    '../../domains/catalogue/models/resourcesModel': { list: () => [], getBabyBedAvailability: () => ({ available: 5 }) },
    './publicCatalogController': { computeBlockedDates: () => [], rangeHasBlockedNight: () => false },
  }, () => {
    const m = '../controllers/publicQuoteController';
    delete require.cache[require.resolve(m)];
    return require(m);
  });
}

async function quoteFor(controller, optionId, participants, extra = {}) {
  const res = fakeRes();
  await controller.quote({ body: {
    propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12',
    adults: 4, children: 0, teens: 0, babies: 0,
    options: [{ optionId, quantity: participants }],
    ...extra,
  } }, res);
  return res;
}

test('public quote prices a progressive option by participant count (degressive tiers 55/45/35)', async () => {
  const controller = buildController(createDb());

  // Mirrors the live Gite checks: the quantity IS the participant count and drives the degressive sum.
  const cases = [
    { participants: 1, total: 55 },
    { participants: 2, total: 100 },
    { participants: 3, total: 135 },
    { participants: 4, total: 170 }, // 4th participant keeps the last tier (35)
  ];
  for (const c of cases) {
    const res = await quoteFor(controller, 15, c.participants);
    assert.equal(res.statusCode, 200, `${c.participants} participants → 200`);
    const line = res.body.data.options.find((o) => o.optionId === 15);
    assert.ok(line, `${c.participants} participants → option line present`);
    assert.equal(line.quantity, c.participants, 'participant count surfaced as the option quantity');
    assert.equal(line.total, c.total, `${c.participants} participants → ${c.total} €`);
    assert.equal(res.body.data.optionsTotal, c.total, 'optionsTotal reflects the degressive line');
  }
});

test('participant 1 falls back to the base price when no tier covers it (30 base, tiers at 2 and 3)', async () => {
  const controller = buildController(createDb());
  // 1 -> 30 (fallback base), 2 -> 60 (30+30), 3 -> 65 (30+30+5).
  for (const c of [{ p: 1, t: 30 }, { p: 2, t: 60 }, { p: 3, t: 65 }]) {
    const res = await quoteFor(controller, 11, c.p);
    assert.equal(res.statusCode, 200);
    const line = res.body.data.options.find((o) => o.optionId === 11);
    assert.equal(line.total, c.t, `${c.p} participants → ${c.t} €`);
  }
});

test('changing the participant count re-prices the option through the public quote (no client-side maths)', async () => {
  const controller = buildController(createDb());
  // The widget refreshes the quote on every +/-; assert two successive counts yield the tiered totals.
  const two = (await quoteFor(controller, 15, 2)).body.data.options.find((o) => o.optionId === 15).total;
  const three = (await quoteFor(controller, 15, 3)).body.data.options.find((o) => o.optionId === 15).total;
  assert.equal(two, 100);
  assert.equal(three, 135);
  assert.notEqual(two, three, 'a different participant count must yield a different total');
});
