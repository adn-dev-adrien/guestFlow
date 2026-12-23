// specs/resources/resource-advised-ignition.md rules 4, 9 — the resource form refuses a thermal duration out of [0, 1440] and an advised
// lead under the heat-up, with a 422 `details`; the lead (null included) is stored. Own file: the core database comes from the shared fixture.

process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('../plugins/hourly-resources/tests/outsideBookingFixture');
const resourcesController = require('../domains/catalogue/controllers/resourcesController');
const resourcesModel = require('../domains/catalogue/models/resourcesModel');

const respond = () => ({
  statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; },
});
const sent = (over) => ({
  name: 'Bain', quantity: 1, price: 0, priceType: 'per_hour', ...over,
});
function refusals(id, over) {
  const res = respond();
  resourcesController.update({ params: { id: String(id) }, body: sent(over), query: {}, user: { role: 'admin' } }, res);
  return res.statusCode === 200 ? [] : res.body.details.map((d) => `${d.field}:${d.message}`);
}
const storedLead = (id) => fx.db.prepare('SELECT ignitionLeadMinutes FROM resources WHERE id = ?').get(Number(id)).ignitionLeadMinutes;

test('rules 4, 9 — the durations are integers within [0, 1440], the lead from the heat-up, null accepted', () => {
  const id = resourcesModel.insert(sent({ heatUpMinutes: 300 }));
  const low = 'ignitionLeadMinutes:Au moins la montée en chauffe';
  const range = (field) => `${field}:Nombre entier de minutes entre 0 et 1440`;
  assert.deepEqual(refusals(id, { heatUpMinutes: 300, heatRetentionMinutes: 90, ignitionLeadMinutes: 480 }), []);
  assert.equal(storedLead(id), 480);
  assert.deepEqual(refusals(id, { heatUpMinutes: 300, ignitionLeadMinutes: null }), []);
  assert.equal(storedLead(id), null, 'null accepted and stored');
  assert.deepEqual(refusals(id, { heatUpMinutes: 300, ignitionLeadMinutes: 300 }), []);
  assert.deepEqual(refusals(id, { heatUpMinutes: 300, ignitionLeadMinutes: 299 }), [low]);
  assert.deepEqual(refusals(id, { ignitionLeadMinutes: 100 }), [low], 'judged against the stored heat-up');
  assert.deepEqual(refusals(id, { ignitionLeadMinutes: 1441 }), [range('ignitionLeadMinutes')]);
  assert.deepEqual(refusals(id, { ignitionLeadMinutes: -1 }), [range('ignitionLeadMinutes')]);
  assert.deepEqual(refusals(id, { ignitionLeadMinutes: 90.5 }), [range('ignitionLeadMinutes')]);
  assert.deepEqual(refusals(id, { heatUpMinutes: 1441 }), [range('heatUpMinutes')]);
  assert.deepEqual(refusals(id, { heatRetentionMinutes: 30000 }), [range('heatRetentionMinutes')]);
  assert.deepEqual(refusals(id, { heatUpMinutes: 1.5 }), [range('heatUpMinutes')]);
  assert.deepEqual(refusals(id, { heatUpMinutes: 1440, ignitionLeadMinutes: 1440 }), []);
  assert.equal(storedLead(id), 1440);
  assert.deepEqual(refusals(id, { heatUpMinutes: 1440 }), [], 'a save that does not send the lead keeps it');
  assert.equal(storedLead(id), 1440);
  assert.deepEqual(refusals(id, { heatUpMinutes: 300, ignitionLeadMinutes: 480 }), []);
  assert.deepEqual(refusals(id, { heatUpMinutes: 600 }), [low], 'a heat-up raised above the stored lead is refused');
  assert.equal(storedLead(id), 480);
});
