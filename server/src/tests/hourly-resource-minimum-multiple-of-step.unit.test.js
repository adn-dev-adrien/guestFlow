// specs/resources/resource-hourly-scheduling.md rule 20 and specs/options/options-resources-ux.md rule 21 (loop Dec r2 hourly-resources-3) —
// a resource sold by the hour refuses a minimum that is not a multiple of its step, and its payload tells the fiche picker the first session length.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const resourcesController = require('../domains/catalogue/controllers/resourcesController');
const resourcesModel = require('../domains/catalogue/models/resourcesModel');
const { skipWithout } = require('../plugins/sdk/testing');
const { liveHourlyResources } = require('./hourlyResourcesFixture');

liveHourlyResources();

const fakeModel = (stored = null) => ({
  list: () => [], findById: () => stored, insert: () => 42, update: () => {}, remove: () => {},
});
const fakeRes = () => ({
  statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; },
});
const hourly = (over = {}) => ({
  name: 'Bain', quantity: 1, price: 30, priceType: 'per_hour', isComplex: 1, slotDuration: 60, minimumUsageMinutes: 60, openTime: '10:00', closeTime: '22:00', ...over,
});
const create = (body) => {
  const res = fakeRes();
  resourcesController.buildController(fakeModel()).create({ body }, res);
  return res;
};

test('a minimum that is not a multiple of the step is refused 422 on the minimum (rule 20)', () => {
  const res = create(hourly({ slotDuration: 60, minimumUsageMinutes: 90 }));
  assert.equal(res.statusCode, 422, JSON.stringify(res.body));
  assert.deepEqual(res.body.details.map((d) => d.field), ['minimumUsageMinutes']);
});

test('a minimum that is a multiple of the step, or no minimum, is accepted (rule 20)', { skip: skipWithout(['hourly-resources']) }, () => {
  assert.equal(create(hourly({ slotDuration: 30, minimumUsageMinutes: 90 })).statusCode, 200);
  assert.equal(create(hourly({ slotDuration: 120, minimumUsageMinutes: 0 })).statusCode, 200);
  assert.equal(create(hourly({ slotDuration: 60, minimumUsageMinutes: 60 })).statusCode, 200);
});

test('the rule only judges a resource sold by the hour (rule 20)', () => {
  assert.equal(create(hourly({ priceType: 'per_stay', slotDuration: 60, minimumUsageMinutes: 90 })).statusCode, 200);
});

test('an inconsistent pair a resource already stores, sent back unchanged, is not re-judged (rule 20; stored values: specs/options/options-resources-ux.md rule 31)', { skip: skipWithout(['hourly-resources']) }, () => {
  const stored = { id: 5, slotDuration: 60, minimumUsageMinutes: 90 };
  const res = fakeRes();
  resourcesController.buildController(fakeModel(stored)).update({ params: { id: 5 }, body: hourly({ slotDuration: 60, minimumUsageMinutes: 90 }) }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const changed = fakeRes();
  resourcesController.buildController(fakeModel(stored)).update({ params: { id: 5 }, body: hourly({ slotDuration: 60, minimumUsageMinutes: 100 }) }, changed);
  assert.equal(changed.statusCode, 422);
});

test('the resource payload carries the length of a first session: the larger of the step and the minimum (rule 20)', () => {
  const parse = resourcesModel.parseResource;
  assert.equal(parse({ id: 1, slotDuration: 120, minimumUsageMinutes: 0 }).firstSessionMinutes, 120);
  assert.equal(parse({ id: 1, slotDuration: 60, minimumUsageMinutes: 180 }).firstSessionMinutes, 180);
  assert.equal(parse({ id: 1, slotDuration: null, minimumUsageMinutes: null }).firstSessionMinutes, 60);
});
