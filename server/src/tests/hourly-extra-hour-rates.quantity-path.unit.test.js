// specs/resources/hourly-extra-hour-rates.md rule 8 — the quantity path (hours sold on the fiche, placed later in the SAS) is priced like the same hours placed in the day band:
// the following hours at the following-hours rate, the rank restarting after the free minutes. A sold line replays its stored figure.
const test = require('node:test');
const assert = require('node:assert/strict');

const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const { createHourlyContributor } = optionalPlugin(() => require('../plugins/hourly-resources/pricing'));
const NEEDS_PLUGIN = { skip: skipWithout(['hourly-resources']) };

const resource = (extra = {}) => ({
  priceType: 'per_hour', showsPlanningCard: 1, price: 30, hourlyNextDayRate: 20, hourlyEveningRate: 50, hourlyNextEveningRate: 40,
  hourlyEveningStart: '20:00', slotDuration: 30, openTime: '08:00', closeTime: '22:00', minimumUsageMinutes: 0, freeMinutes: 0, ...extra,
});
const contributor = createHourlyContributor ? createHourlyContributor() : null;
const unplaced = (hours, extra) => contributor.priceLine({ resource: resource(extra), selected: { quantity: hours }, sold: false });
const placed = (start, end, extra) => contributor.priceLine({
  resource: resource(extra), selected: { quantity: 0, sessions: [{ date: '2030-01-02', start, end }] }, sold: false, // date-literal-ok: the suite runs on its own clock
});

test('rule 8 — 3 h unplaced cost what 3 h placed in the day band cost (30 + 20 + 20)', NEEDS_PLUGIN, () => {
  const out = unplaced(3);
  assert.equal(out.totalPrice, 70);
  assert.equal(out.totalPrice, placed('14:00', '17:00').totalPrice);
  assert.equal(out.quantity, 3);
  assert.equal(out.billedUnits, 3);
});

test('rule 8 — the free minutes are not a rank: 3 h with a free hour cost 0 + 30 + 20, as placed', NEEDS_PLUGIN, () => {
  const out = unplaced(3, { freeMinutes: 60 });
  assert.equal(out.totalPrice, 50);
  assert.equal(out.totalPrice, placed('14:00', '17:00', { freeMinutes: 60 }).totalPrice);
});

test('rule 8 — a following rate equal to the first (or empty) gives the old figure to the cent', NEEDS_PLUGIN, () => {
  assert.equal(unplaced(3, { hourlyNextDayRate: 30 }).totalPrice, 90);
  assert.equal(unplaced(3, { hourlyNextDayRate: null }).totalPrice, 90);
  assert.equal(unplaced(3, { hourlyNextDayRate: 30, freeMinutes: 60 }).totalPrice, 60);
});

test('rule 8 — a part hour after the first is priced at the following rate; one hour or less at the first', NEEDS_PLUGIN, () => {
  assert.equal(unplaced(1.5).totalPrice, 40);
  assert.equal(unplaced(1).totalPrice, 30);
  assert.equal(unplaced(0.5).totalPrice, 15);
  assert.equal(unplaced(1, { freeMinutes: 60 }).totalPrice, 0);
});

test('rule 8 — a sold line keeps the lock: the contributor still answers the quantity only', NEEDS_PLUGIN, () => {
  const out = contributor.priceLine({ resource: resource(), selected: { quantity: 3 }, sold: true });
  assert.equal(out.totalPrice, undefined);
  assert.equal(out.quantity, 3);
});

test('rule 8 — a resource with no planning card is left to the engine', NEEDS_PLUGIN, () => {
  assert.equal(contributor.priceLine({ resource: resource({ showsPlanningCard: 0 }), selected: { quantity: 3 }, sold: false }), null);
});

test('rule 8 — hours that cannot fit the day band (13 h on a 08:00–20:00 day band) keep the engine\'s plain quantity: no figure of the contributor', NEEDS_PLUGIN, () => {
  const out = unplaced(13);
  assert.equal(out.totalPrice, undefined);
  assert.equal(out.quantity, 13);
  assert.equal(unplaced(12).totalPrice, 30 + 11 * 20);
});
