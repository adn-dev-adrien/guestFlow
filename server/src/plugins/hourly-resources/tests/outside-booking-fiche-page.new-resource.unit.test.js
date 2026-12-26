// specs/resources/outside-booking-fiche-page.md rule 43 — GET /resource-bookings/new-resource?resourceId=N: the fiche of a booking not yet created reads the same `resource` block as a stored fiche,
// equipment `{ label, included }` included, so the Participants note names the equipment and the included people.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const call = (query) => {
  const res = f.reply();
  f.page.newResource({ query, params: {}, user: f.ADMIN }, res);
  return res;
};

test('rule 43 — the resource of a new session carries its equipment label and included people, as the stored fiche does', () => {
  const resourceId = f.newResource();
  f.db.prepare('UPDATE resources SET equipmentArticleRef = ?, equipmentIncludedExternal = 2, sessionMaxPeople = 6 WHERE id = ?').run(`option:${f.lemonade}`, resourceId);
  const res = call({ resourceId: String(resourceId) });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.resource.equipment, { label: 'Limonade', included: 2 });
  assert.equal(res.body.resource.capacity, 6);
});

test('rule 43 — a resource with no equipment answers equipment null; a missing, bad or unknown resource is refused', () => {
  assert.equal(call({ resourceId: String(f.newResource()) }).body.resource.equipment, null);
  for (const query of [{}, { resourceId: 'x' }]) assert.deepEqual([call(query).code, call(query).body.code], [400, 'RESOURCE_REQUIRED']);
  assert.deepEqual([call({ resourceId: '99999' }).code, call({ resourceId: '99999' }).body.code], [404, 'RESOURCE_NOT_FOUND']);
});
