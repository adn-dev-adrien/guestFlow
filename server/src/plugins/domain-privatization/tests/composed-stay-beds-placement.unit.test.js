// specs/reservations/composed-stay-shared-options.md rules 21, 22 — the beds typed per property decide how many people sleep there (a double 2 places, a single 1,
// a cot 1 baby); an untyped property keeps its `maxGuests` / `maxBabies`; what does not fit goes to the next property or is left unplaced; « Ajuster » (`override`) is gone.

const test = require('node:test');
const assert = require('node:assert/strict');

const placement = require('../placement');
const { requirePlugins } = require('../../sdk/testing');

const row = (propertyId, name, extra = {}) => ({
  propertyId, name, maxGuests: 10, maxBabies: 2, singleBeds: 4, doubleBeds: 3, occupied: true, adults: 0, children: 0, babies: 0, ...extra,
});
const party = (adults, children = 0, babies = 0) => ({ adults, children, babies });
const people = (placed) => placed.map((p) => p.adults + p.children);

test('rule 21 — typed beds bound the property: 2 doubles and a single hold 5, the rest goes to the next property', () => {
  const properties = [row(1, 'Granja', { typedDoubleBeds: 2, typedSingleBeds: 1 }), row(2, 'Estiva', { maxGuests: 6 })];
  const placed = placement.propose({ party: party(8), properties, auto: false });
  assert.deepEqual(people(placed), [5, 3]);
});

test('rule 21 — typing more beds pulls people back: the party is placed afresh, the property fills up to its typed places', () => {
  // An earlier placement left Granja 4 and Estiva 5; Granja's beds now hold 6.
  const properties = [row(1, 'Granja', { typedDoubleBeds: 2, typedSingleBeds: 2, adults: 4 }), row(2, 'Estiva', { maxGuests: 5, adults: 5 })];
  assert.deepEqual(people(placement.propose({ party: party(9), properties, auto: false })), [6, 3]);
});

test('rule 21 — a property whose beds are not typed holds up to its maxGuests, as before', () => {
  const properties = [row(1, 'Granja'), row(2, 'Estiva', { maxGuests: 6 })];
  assert.deepEqual(people(placement.propose({ party: party(8), properties, auto: false })), [8, 0]);
});

test('rule 21 — adults first, then children, within the typed places; each typed counter is lowered to the inventory', () => {
  const properties = [row(1, 'Granja', { typedDoubleBeds: 2, typedSingleBeds: 0 })];
  const placed = placement.propose({ party: party(3, 2), properties, auto: false });
  assert.deepEqual([placed[0].adults, placed[0].children], [3, 1], 'four places: three adults, one child; one child is left out');
  const lowered = placement.propose({ party: party(9), properties: [row(1, 'Granja', { typedDoubleBeds: 9, typedSingleBeds: 0 })], auto: false });
  assert.equal(lowered[0].adults, 6, 'only 3 doubles in the property: 6 places');
});

test('rule 21 — a person left without a place is refused, band by band', () => {
  const properties = [row(1, 'Granja', { typedDoubleBeds: 1, typedSingleBeds: 1 })];
  const placed = placement.propose({ party: party(5), properties, auto: false });
  const checked = placement.check({ party: party(5), properties: properties.map((p, i) => ({ ...p, ...placed[i] })) });
  assert.deepEqual(checked.refusals.map((r) => [r.code, r.message]), [['UNPLACED', '2 adultes sans couchage']]);
});

test('rule 21 — a body that holds more people than the typed places is refused on the property', () => {
  const checked = placement.check({ party: party(6), properties: [row(1, 'Granja', { typedDoubleBeds: 2, typedSingleBeds: 1, adults: 6 })] });
  assert.deepEqual(checked.refusals.map((r) => [r.field, r.message]), [['properties.1.adults', 'Granja : 5 personnes au plus (lits tapés)']]);
});

test('rule 21 — typed cots bound the babies of a property; an untyped one follows its maxBabies', () => {
  const properties = [row(1, 'Granja', { babyBeds: 1 }), row(2, 'Estiva', { maxBabies: 2 })];
  const placed = placement.propose({ party: party(2, 0, 3), properties, auto: false });
  assert.deepEqual(placed.map((p) => p.babies), [1, 2]);
  const none = placement.propose({ party: party(2, 0, 1), properties: [row(1, 'Granja', { babyBeds: 0 }), row(2, 'Estiva')], auto: false });
  assert.deepEqual(none.map((p) => p.babies), [0, 1]);
});

test('rule 21 — the server chooses the occupied set from the typed places', () => {
  const properties = [row(1, 'Granja', { typedDoubleBeds: 1, typedSingleBeds: 0 }), row(2, 'Estiva', { maxGuests: 6 })];
  const placed = placement.propose({ party: party(4), properties, auto: true });
  assert.deepEqual(placed.map((p) => p.occupied), [true, true], 'two places at Granja are not enough for four');
  assert.deepEqual(people(placed), [2, 2]);
});

test('rule 21, multi-property-stays rule 31 — the spread of a multi stay leaves a property with typed beds alone', () => {
  const properties = [row(1, 'Gite'), row(2, 'Aventura', { maxGuests: 5, typedDoubleBeds: 0, typedSingleBeds: 0 })];
  const placed = placement.propose({ party: party(4), properties, auto: false, spread: true });
  assert.deepEqual(people(placed), [4, 0], 'typed at no bed: it neither takes a person from the other nor holds one');
  const untyped = placement.propose({ party: party(4), properties: [row(1, 'Gite'), row(2, 'Aventura', { maxGuests: 5 })], auto: false, spread: true });
  assert.deepEqual(people(untyped), [3, 1], 'with both untyped, the second property takes one');
});

test('rule 22 — « Ajuster » is gone: an override in the call changes nothing', () => {
  const properties = [row(1, 'Granja'), row(2, 'Estiva', { maxGuests: 6 })];
  const asked = placement.propose({ party: party(8), properties, auto: false, override: { propertyId: 2, people: 6 } });
  assert.deepEqual(people(asked), [8, 0]);
});

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');

  fx.install();
  fx.db.prepare('UPDATE properties SET doubleBeds = 3, singleBeds = 4 WHERE id IN (1, 2)').run();
  const router = fx.registry.get(fx.ID).mounts.find((m) => m.path === '/api/privatizations').router;
  const call = (route, payload) => new Promise((resolve) => {
    const layer = router.stack.find((l) => l.route && l.route.path === route);
    layer.route.stack[0].handle({ body: payload }, { status(code) { this.code = code; return this; }, json(answer) { resolve({ status: this.code || 200, body: answer }); return this; } });
  });
  const asked = { startDate: fx.inDays(400), endDate: fx.inDays(402), adults: 6, children: 0, babies: 0, mode: 'multi' };

  test('rule 21 — the placement route re-places the party when beds are typed, and « Répartir automatiquement » ignores them', async () => {
    const properties = [{ propertyId: 1, occupied: true, doubleBeds: 1, singleBeds: 0 }, { propertyId: 2, occupied: true }];
    const typed = (await call('/placement', { ...asked, properties })).body.placed;
    const byId = (rows, id) => rows.find((r) => r.propertyId === id);
    assert.equal(byId(typed, 1).adults, 2, 'one double at Estiva: two places');
    assert.equal(byId(typed, 2).adults, 4, 'the rest goes to the next property');
    const reset = (await call('/placement', { ...asked, properties, resetBeds: true })).body.placed;
    assert.ok(byId(reset, 1).adults > 2, 'reset: the property is placed up to its maxGuests again');
  });

  test('rule 22 — the placement route no longer reads an override', async () => {
    const properties = [{ propertyId: 1, occupied: true }, { propertyId: 2, occupied: true }];
    const plain = (await call('/placement', { ...asked, properties })).body.placed.map((r) => r.adults);
    const withOverride = (await call('/placement', { ...asked, properties, override: { propertyId: 1, people: 0 } })).body.placed.map((r) => r.adults);
    assert.deepEqual(withOverride, plain);
  });
}
