// specs/reservations/domain-privatization.md rules 9, 10, 18, 19 (SDK 2.41.0) — the core side of the stay seams a plugin declares: the ranges a reservation holds
// on other properties as reservation-shaped rows, the save hooks, the tourist-tax split and the devis conversion. A fake plugin stands for the real one.

const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/devis/utils/devisHelpers');
const { createContext } = require('../plugins/sdk/createContext');
const { heldStays } = require('../domains/reservations/utils/stayHolds');
const seams = require('../domains/reservations/utils/staySeams');

const ID = 'fake-holder';
const inDays = (days) => addDaysToIsoDate(todayIso(), days);
const [FROM, TO, WINDOW_END] = [inDays(30), inDays(33), inDays(60)];
const live = () => registry.configure({ isActive: (id) => id === ID, allows: () => true });
const ctxOf = () => createContext(ID, { db: null });

const HOLD = {
  propertyId: 2, reservationId: 900, startDate: FROM, endDate: TO, checkInTime: '16:00', checkOutTime: null, occupied: false, label: 'Mariage',
};

test.afterEach(() => { registry.discard(ID); registry.reset(); });

test('rule 9 — a hold reads as a reservation row of the property it sits on, with the holder\'s id', () => {
  live();
  ctxOf().stayHolds(({ propertyId }) => (propertyId === null || propertyId === 2 ? [HOLD] : []));
  assert.deepEqual(heldStays({ propertyId: 2, from: FROM, to: WINDOW_END }), [{
    id: 900, propertyId: 2, startDate: FROM, endDate: TO, checkInTime: '16:00', checkOutTime: null, occupied: false, label: 'Mariage', held: true,
  }]);
  assert.deepEqual(heldStays({ propertyId: 3, from: FROM, to: WINDOW_END }), []);
  assert.equal(heldStays({ from: FROM, to: WINDOW_END }).length, 1, 'no property: every hold of the window');
});

test('rule 9 — the fiche being edited never conflicts with its own hold (excludeIds)', () => {
  live();
  ctxOf().stayHolds(() => [HOLD]);
  assert.deepEqual(heldStays({ propertyId: 2, from: FROM, to: WINDOW_END, excludeIds: [900] }), []);
  assert.equal(heldStays({ propertyId: 2, from: FROM, to: WINDOW_END, excludeIds: [901, null] }).length, 1);
});

test('rule 1 — holds of a plugin that is not live, or that throws, hold nothing', () => {
  ctxOf().stayHolds(() => [HOLD]);
  registry.configure({ isActive: () => false, allows: () => true });
  assert.deepEqual(heldStays({ propertyId: 2, from: FROM, to: WINDOW_END }), []);
  live();
  registry.discard(ID);
  const quiet = console.error;
  console.error = () => {};
  try {
    ctxOf().stayHolds(() => { throw new Error('boom'); });
    assert.deepEqual(heldStays({ propertyId: 2, from: FROM, to: WINDOW_END }), []);
  } finally { console.error = quiet; }
});

test('the save hooks run only for the plugin the body names, and refusals stop the save', () => {
  live();
  const calls = [];
  ctxOf().staySave({
    normalize: (body) => { calls.push('normalize'); return { ...body, propertyId: 7 }; },
    validate: (body) => (body.adults > 4 ? [{ field: 'adults', code: 'UNPLACED', message: '1 adulte sans couchage' }] : []),
    persist: (id) => calls.push(`persist ${id}`),
  });
  assert.deepEqual(seams.normalizeAndValidate({ adults: 2 }, null), { body: { adults: 2 } }, 'a plain body is left alone');
  const ok = seams.normalizeAndValidate({ adults: 2, stayComposition: { plugin: ID } }, null);
  assert.equal(ok.body.propertyId, 7);
  assert.deepEqual(seams.normalizeAndValidate({ adults: 5, stayComposition: { plugin: ID } }, null).refusals.map((r) => r.code), ['UNPLACED']);
  seams.persist(12, { stayComposition: { plugin: ID } }, {}, null);
  assert.deepEqual(calls, ['normalize', 'normalize', 'persist 12']);
});

test('a composition naming a plugin that is not live is refused, never saved as a one-property stay', () => {
  ctxOf().staySave({ normalize: (b) => b, validate: () => [], persist: () => {} });
  registry.configure({ isActive: () => false, allows: () => true });
  assert.equal(seams.refusesComposition({ stayComposition: { plugin: ID } }), true);
  assert.equal(seams.refusesComposition({ adults: 2 }), false);
});

test('rules 18, 19 — the tourist-tax split is the plugin\'s rows, or null for an ordinary stay', () => {
  live();
  assert.equal(seams.touristTaxSplitOf(5), null);
  ctxOf().touristTaxSplit((id) => (id === 5 ? [{ propertyId: 1, propertyName: 'A', adults: 2, children: 0, teens: 0, babies: 0, share: 4 }] : null));
  assert.equal(seams.touristTaxSplitOf(5).length, 1);
  assert.equal(seams.touristTaxSplitOf(6), null);
});

test('rule 10 — the devis conversion asks the plugin to refuse, and to carry its rows to the new id', () => {
  live();
  assert.equal(seams.conversionRefusal({ id: 1 }), null);
  const carried = [];
  ctxOf().devisConversion({
    refuse: (row) => (row.id === 1 ? { status: 409, code: 'PRIVATIZATION_CONFLICTS', error: 'x', details: { properties: [], resourceBookings: [] } } : null),
    carry: (from, to) => carried.push([from, to]),
  });
  assert.equal(seams.conversionRefusal({ id: 1 }).code, 'PRIVATIZATION_CONFLICTS');
  assert.equal(seams.conversionRefusal({ id: 2 }), null);
  seams.carryOnConversion(1, 30);
  assert.deepEqual(carried, [[1, 30]]);
});

test('every seam is declared once per instance and checks its members', () => {
  live();
  const ctx = ctxOf();
  assert.throws(() => ctx.stayComposer({}), /lacks "compose"/);
  assert.throws(() => ctx.stayHolds('x'), /needs a function/);
  assert.throws(() => ctx.staySave({ normalize() {} }), /lacks "validate"/);
  assert.throws(() => ctx.touristTaxSplit(null), /needs a function/);
  assert.throws(() => ctx.devisConversion({ refuse() {} }), /lacks "carry"/);
  ctx.stayHolds(() => []);
  assert.throws(() => createContext('another', { db: null }).stayHolds(() => []), /already declared/);
  registry.discard('another');
});
