// specs/resources/outside-booking-fiche-page.md rule 26 — GET /resource-bookings/proposed-options?resourceId=N: the resource's « Options proposées » with their price rule, none switched on,
// for the fiche of a booking not yet created (it has no booking to read them from).
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const call = (query) => {
  const res = f.reply();
  f.page.proposedOptions({ query, params: {}, user: f.ADMIN }, res);
  return res;
};

test('rule 26 — the proposed options of a resource come in the list\'s order with their price rule, none on', () => {
  const resourceId = f.newResource();
  f.proposeDrinks(resourceId);
  const res = call({ resourceId: String(resourceId) });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.options.map((o) => [o.articleRef, o.label, o.priceRule.unitCents, o.selected, o.quantity, o.proposed]), [
    [`option:${f.beer}`, 'Bière locale', 650, false, 0, true],
    [`option:${f.lemonade}`, 'Limonade', 400, false, 0, true],
  ]);
});

test('rule 26 — a resource with no proposed option answers an empty list; a missing or bad resource is refused', () => {
  assert.deepEqual(call({ resourceId: String(f.newResource()) }).body.options, []);
  for (const query of [{}, { resourceId: 'x' }, { resourceId: '0' }]) assert.deepEqual([call(query).code, call(query).body.code], [400, 'RESOURCE_REQUIRED']);
});
