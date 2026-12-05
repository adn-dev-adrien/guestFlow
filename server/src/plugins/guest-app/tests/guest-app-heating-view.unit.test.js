// specs/guest-app/guest-app-heating-control.md rules 1-3, 6-7, 15-17, 19 — the guest's rooms with their heating as the
// server writes it: who is pilotable, the state and its words, the setpoint, the curve scaled 0-1.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildHomeView } = require('../homeView');
const { validateHomeBlocks } = require('../homeBlocksValidation');
const { selectionOf } = require('../homeRoles');
const { HEATING_CATALOG, HEATING_BLOCKS, heatingReadingsAt, hourlyTemperature } = require('./heatingFixtures');

// date-literal-ok: an injected clock — the model reads no « today »
const NOW = new Date('2026-12-05T17:42:30Z');
const blocks = () => validateHomeBlocks(HEATING_BLOCKS, HEATING_CATALOG, (() => { let n = 0; return () => `item${String(n += 1).padStart(2, '0')}`; })()).blocks;
const POLLED = new Date(NOW.getTime() - 30 * 1000).toISOString();
const view = ({ over, series = [hourlyTemperature(NOW)], ...rest } = {}) => buildHomeView({
  blocks: blocks(), catalog: HEATING_CATALOG, readings: heatingReadingsAt(NOW, over), series, lastPollAt: POLLED, now: NOW, lang: 'fr', ...rest,
});
const rooms = (v) => v.blocks.find((b) => b.kind === 'rooms').items;
const room = (v, label) => rooms(v).find((r) => r.label === label);

test('rule 1 — one pre-heated heating opens every entrusted room of the lodging, and the pilotable ones come first', () => {
  const v = view();
  assert.deepEqual(rooms(v).map((r) => r.label), ['Chambre Marron', 'Chambre Rose', 'Séjour']);
  assert.equal(room(v, 'Chambre Marron').heating.pilotable, true);
  // Sud was never pre-heated itself: Nord's pre-heat opens it (Q1 a).
  assert.equal(room(v, 'Chambre Rose').heating.pilotable, true);
  assert.equal(room(v, 'Séjour').heating, null);
});

test('rules 2-3 — without a pre-heat that had to heat, the page is today’s: no heating anywhere', () => {
  const v = view({ over: { 'th-nord': { preheated: false } } });
  assert.deepEqual(rooms(v).map((r) => r.label), ['Séjour', 'Chambre Marron', 'Chambre Rose']);
  assert.ok(rooms(v).every((r) => r.heating === null));
});

test('rule 1 — the opening closes at departure: preheated reset, the rooms are plain again', () => {
  const v = view({ over: { 'th-nord': { preheated: false, guestMode: '', guestSetpoint: null } } });
  assert.ok(rooms(v).every((r) => r.heating === null));
});

test('rule 1 — a heating Sowel no longer entrusts, or gone, never opens nor shows', () => {
  const catalog = HEATING_CATALOG.map((e) => (e.id === 'th-nord' ? { ...e, guestHeatable: false } : e));
  const v = buildHomeView({ blocks: blocks(), catalog, readings: heatingReadingsAt(NOW), series: [], lastPollAt: POLLED, now: NOW, lang: 'fr' });
  assert.ok(rooms(v).every((r) => r.heating === null));
});

test('rule 1 — a demo session (heating: false) sees plain rooms', () => {
  assert.ok(rooms(view({ heating: false })).every((r) => r.heating === null));
});

test('rule 7 — an untouched room is on at the recipe’s target; rule 15 — states and their words', () => {
  const v = view({ over: { 'th-sud': { heating: false, guestMode: '' } } });
  const sud = room(v, 'Chambre Rose').heating;
  assert.deepEqual([sud.on, sud.setpoint, sud.setpointValue, sud.state, sud.stateLabel, sud.statusLine], [true, '20,0', 20, 'reached', 'À température', '20,0 °C atteints']);
  const nord = room(v, 'Chambre Marron').heating;
  assert.deepEqual([nord.state, nord.stateLabel, nord.statusLine, nord.editable], ['heat', 'Chauffe', 'Chauffe jusqu’à 20,0 °C', true]);
  assert.deepEqual([nord.min, nord.max, nord.step], [17, 22, 0.5]);
});

test('rule 6 — frost: off, « Hors gel »; the setpoint comes back at 20 when the guest switches on again', () => {
  const h = room(view({ over: { 'th-nord': { guestMode: 'frost', guestSetpoint: null, heating: false, target: 7 } } }), 'Chambre Marron').heating;
  assert.deepEqual([h.on, h.state, h.stateLabel, h.statusLine, h.setpointValue, h.curve.setpointY], [false, 'frost', 'Hors gel', 'Hors gel', 20, null]);
});

test('rule 17 — the owner’s pill and an open window lock the controls and say why', () => {
  const owner = room(view({ over: { 'th-nord': { ownerMode: 'pause' } } }), 'Chambre Marron').heating;
  assert.deepEqual([owner.state, owner.stateLabel, owner.editable], ['host', 'Réglé par l’hôte', false]);
  const window = room(view({ over: { 'th-nord': { cut: 'window' } } }), 'Chambre Marron').heating;
  assert.deepEqual([window.state, window.statusLine, window.editable], ['window', 'Fenêtre ouverte', false]);
});

test('rule 8 — a half degree keeps its decimal; the guest’s setpoint wins over the target; out of range falls back', () => {
  assert.equal(room(view({ over: { 'th-nord': { guestSetpoint: 20.5 } } }), 'Chambre Marron').heating.setpoint, '20,5');
  assert.equal(room(view({ over: { 'th-nord': { guestSetpoint: 25 } } }), 'Chambre Marron').heating.setpointValue, 20);
  assert.equal(room(view({ over: { 'th-nord': { guestSetpoint: 18 } }, lang: 'en' }), 'Chambre Marron').heating.setpoint, '18.0');
});

test('rule 19 — the curve: 10 hourly means then the current reading, scaled 0-1 with the setpoint inside', () => {
  const c = room(view(), 'Chambre Marron').heating.curve;
  assert.equal(c.points.length, 11);
  assert.ok(c.points.every((p) => p > 0 && p < 1));
  assert.ok(c.points[0] < c.points[9], 'rising series stays rising');
  assert.ok(c.setpointY > c.points[10], 'the 20 °C setpoint is above the 18,4 reading');
  assert.deepEqual([c.min, c.max], ['12,0', '18,4']);
});

test('rule 19 — fewer than 2 points: no curve, the header stays', () => {
  const none = room(view({ series: [] }), 'Chambre Marron').heating;
  assert.equal(none.curve, null);
  const old = hourlyTemperature(new Date(NOW.getTime() - 48 * 3600000));
  assert.equal(room(view({ series: [old] }), 'Chambre Marron').heating.curve, null);
});

test('rule 19 — a winter below zero scales like any other', () => {
  const series = hourlyTemperature(NOW);
  series.buckets = series.buckets.map((b, i) => ({ ...b, value: -3 + i * 0.3 }));
  const c = room(view({ series: [series] }), 'Chambre Marron').heating.curve;
  assert.ok(c.points.every((p) => p >= 0 && p <= 1));
  assert.equal(c.min, '-3,0');
});

test('rule 4 of home automation — the selection reads the paired heatings only when entrusted', () => {
  const pairs = selectionOf([blocks()], HEATING_CATALOG).map((p) => p.equipmentId);
  assert.ok(pairs.includes('th-nord') && pairs.includes('th-sud'));
  const without = selectionOf([blocks()], HEATING_CATALOG.map((e) => (e.id === 'th-sud' ? { ...e, guestHeatable: false } : e))).map((p) => p.equipmentId);
  assert.ok(!without.includes('th-sud'));
});

test('English words', () => {
  const h = room(view({ lang: 'en' }), 'Chambre Marron').heating;
  assert.deepEqual([h.stateLabel, h.statusLine], ['Heating', 'Heating to 20.0 °C']);
});

test('rules 7 and 11 — the state is the house’s readings: without a wish for this stay, the setpoint is the device’s live target; with one, the wish', () => {
  const none = room(view({ over: { 'th-nord': { guestMode: '', guestSetpoint: null, target: 19.5 } } }), 'Chambre Marron').heating;
  assert.deepEqual([none.on, none.setpointValue], [true, 19.5]);
  const wish = room(view({ over: { 'th-nord': { guestMode: 'comfort', guestSetpoint: 21, target: 19.5 } } }), 'Chambre Marron').heating;
  assert.equal(wish.setpointValue, 21);
});
