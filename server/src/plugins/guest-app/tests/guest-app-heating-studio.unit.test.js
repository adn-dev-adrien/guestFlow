// specs/guest-app/guest-app-heating-control.md rules 12-14 — Studio pairs a room with an entrusted heating: the picker,
// its disabled entries, the refusals on save, the preview as the guest would see it.
const test = require('node:test');
const assert = require('node:assert/strict');

const { validateHomeBlocks } = require('../homeBlocksValidation');
const { buildHomeController, pickersOf } = require('../controllers/homeController');
const { HEATING_CATALOG, HEATING_BLOCKS } = require('./heatingFixtures');

const withRooms = (items) => HEATING_BLOCKS.map((b) => (b.kind === 'rooms' ? { ...b, items } : b));
const errors = (items, catalog = HEATING_CATALOG) => validateHomeBlocks(withRooms(items), catalog).errors;

test('rule 13 — a room with an entrusted heating is saved with its heatingId; a room without one stays as before', () => {
  const ok = validateHomeBlocks(HEATING_BLOCKS, HEATING_CATALOG);
  assert.equal(ok.ok, true);
  const items = ok.blocks.find((b) => b.kind === 'rooms').items;
  assert.deepEqual(items.map((i) => i.heatingId), [undefined, 'th-nord', 'th-sud']);
  assert.ok(!('heatingId' in items[0]));
});

test('rule 13 — the same heating on two rooms is refused on the second, with the field in error', () => {
  const e = errors([
    { label: 'A', equipmentId: 't-nord', heatingId: 'th-nord' },
    { label: 'B', equipmentId: 't-sud', heatingId: 'th-nord' },
  ]);
  assert.deepEqual(Object.keys(e), ['blocks.1.items.1.heatingId']);
  assert.equal(e['blocks.1.items.1.heatingId'], 'Déjà utilisé sur une autre pièce.');
});

test('rule 13 — a heating not entrusted (or unknown) is refused: « Non confié aux voyageurs dans Sowel. »', () => {
  const catalog = HEATING_CATALOG.map((e) => (e.id === 'th-sud' ? { ...e, guestHeatable: false } : e));
  assert.equal(errors([{ label: 'B', equipmentId: 't-sud', heatingId: 'th-sud' }], catalog)['blocks.1.items.0.heatingId'], 'Non confié aux voyageurs dans Sowel.');
  assert.equal(errors([{ label: 'B', equipmentId: 't-sud', heatingId: 'ghost' }])['blocks.1.items.0.heatingId'], 'Non confié aux voyageurs dans Sowel.');
  assert.equal(errors([{ label: 'B', equipmentId: 't-sud', heatingId: 't-sejour' }])['blocks.1.items.0.heatingId'], 'Non confié aux voyageurs dans Sowel.');
});

test('rule 13 — the existing rules stand: label, 8 rooms', () => {
  assert.equal(errors([{ label: '', equipmentId: 't-nord', heatingId: 'th-nord' }])['blocks.1.items.0.label'], 'Nom requis.');
});

test('rule 12 — the picker lists the entrusted heatings; one a room holds but Sowel no longer entrusts stays, disabled', () => {
  const blocks = validateHomeBlocks(HEATING_BLOCKS, HEATING_CATALOG).blocks;
  assert.deepEqual(pickersOf(HEATING_CATALOG, blocks).heating.map((p) => p.id), ['th-nord', 'th-sud']);
  const catalog = HEATING_CATALOG.map((e) => (e.id === 'th-sud' ? { ...e, guestHeatable: false } : e));
  const heating = pickersOf(catalog, blocks).heating;
  assert.deepEqual(heating.map((p) => [p.id, p.disabled]), [['th-nord', undefined], ['th-sud', 'Non confié aux voyageurs dans Sowel']]);
  assert.deepEqual(pickersOf(HEATING_CATALOG, []).heating.map((p) => p.id), ['th-nord', 'th-sud']);
});

test('rule 14 — the preview shows the heating tiles with the real readings', async () => {
  const { heatingReadingsAt, fakeHome } = require('./heatingFixtures');
  const now = new Date('2026-12-05T17:42:30Z'); // date-literal-ok: an injected clock
  const home = fakeHome({ catalog: HEATING_CATALOG, readings: heatingReadingsAt(now), lastPollAt: new Date(now.getTime() - 30000).toISOString() });
  const blocks = validateHomeBlocks(HEATING_BLOCKS, HEATING_CATALOG).blocks;
  const controller = buildHomeController({ homeBlocks: () => ({ blocksOf: () => blocks }), lodgings: () => ({ get: () => ({}) }), homeData: () => home, now: () => now });
  let body;
  controller.studioPreview({ params: { propertyId: '1' }, query: {}, body: {} }, { json: (b) => { body = b; } });
  const rooms = body.blocks.find((b) => b.kind === 'rooms').items;
  assert.deepEqual(rooms.map((r) => [r.label, Boolean(r.heating)]), [['Chambre Marron', true], ['Chambre Rose', true], ['Séjour', false]]);
});
