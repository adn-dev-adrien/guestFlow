// specs/guest-app/guest-app-heating-control.md (amendment 2026-12-08) rules 16, 19, 21 — what the server writes around the
// room curve: one reading per point (value, hour in the house's time, how long ago), the degree marks, the setpoint's name,
// and state lines that say the state only.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildHomeView } = require('../homeView');
const { curveOf } = require('../homeHeating');
const { validateHomeBlocks } = require('../homeBlocksValidation');
const {
  HEATING_CATALOG, HEATING_BLOCKS, STAY, heatingReadingsAt, hourlyTemperature,
} = require('./heatingFixtures');

const HOUR = 3600000;
// date-literal-ok: an injected clock — the model reads no « today »
const NOW = new Date('2026-12-05T17:42:30Z');
const blocks = () => validateHomeBlocks(HEATING_BLOCKS, HEATING_CATALOG, (() => { let n = 0; return () => `item${String(n += 1).padStart(2, '0')}`; })()).blocks;
const view = ({ now = NOW, series = [hourlyTemperature(now)], over, lang = 'fr' } = {}) => buildHomeView({
  blocks: blocks(),
  catalog: HEATING_CATALOG,
  readings: heatingReadingsAt(now, over),
  series,
  lastPollAt: new Date(now.getTime() - 30 * 1000).toISOString(),
  now,
  lang,
  stay: STAY,
});
const heatingOf = (v) => v.blocks.find((b) => b.kind === 'rooms').items.find((r) => r.label === 'Chambre Marron').heating;

const number = (value, step, lang) => {
  const rounded = Math.round(value / step) * step;
  const decimals = step >= 1 || (step === 0.5 && Number.isInteger(Number(rounded.toFixed(1)))) ? 0 : 1;
  const text = rounded.toFixed(decimals);
  return lang === 'en' ? text : text.replace('.', ',');
};
const hourlyOf = (values, now = NOW) => {
  const end = Math.floor(now.getTime() / HOUR) * HOUR;
  return values.map((value, i) => ({ time: new Date(end - (values.length - i) * HOUR).toISOString(), value }));
};
const draw = ({ values, setpoint = 20, on = false, lang = 'fr' }) => curveOf({
  hourly: hourlyOf(values.slice(0, -1)), current: values[values.length - 1], setpoint, on, number, lang, now: NOW, clockAt: '18:42',
});
const labels = (c) => c.ticks.map((t) => t.label);

test('rule 19 — one reading per point: value, the hour in Paris, how long ago; the last is « Maintenant · » the house clock', () => {
  const { readings, points } = heatingOf(view()).curve;
  assert.equal(readings.length, points.length);
  assert.deepEqual(readings[0], { value: '12,0', at: '8 h', ago: 'il y a 10 h' });
  assert.deepEqual(readings[9], { value: '16,5', at: '17 h', ago: 'il y a 1 h' });
  assert.deepEqual(readings[10], { value: '18,4', at: 'Maintenant · 18:42', ago: '' });
});

test('rule 19 — English readings: 12-hour clock, « h ago », « Now · »', () => {
  const { readings } = heatingOf(view({ lang: 'en' })).curve;
  assert.deepEqual(readings[0], { value: '12.0', at: '8 am', ago: '10 h ago' });
  assert.deepEqual(readings[9], { value: '16.5', at: '5 pm', ago: '1 h ago' });
  assert.deepEqual(readings[10], { value: '18.4', at: 'Now · 18:42', ago: '' });
});

test('rule 19 — hours are the house’s wall clock across the autumn DST change; « ago » stays absolute', () => {
  // date-literal-ok: the night Europe/Paris goes back from 03:00 to 02:00 (01:00 UTC)
  const now = new Date('2026-10-25T10:42:00Z');
  const { readings } = heatingOf(view({ now })).curve;
  assert.deepEqual(readings.slice(0, 4).map((r) => r.at), ['2 h', '2 h', '3 h', '4 h']);
  assert.deepEqual(readings.slice(0, 4).map((r) => r.ago), ['il y a 10 h', 'il y a 9 h', 'il y a 8 h', 'il y a 7 h']);
});

test('rule 19 — the bucket of the current hour says « cette heure-ci », and a missing current reading ends on an hourly point', () => {
  const c = curveOf({
    hourly: hourlyOf([17, 17.5, 18], new Date(NOW.getTime() + HOUR)), current: null, setpoint: 20, on: false, number, lang: 'fr', now: NOW, clockAt: '18:42',
  });
  assert.equal(c.readings.length, 3);
  assert.equal(c.readings[2].ago, 'cette heure-ci');
  assert.ok(c.readings.every((r) => !r.at.startsWith('Maintenant')));
});

test('rule 21 — the step is the smallest of 0,5 / 1 / 2 / 5 that gives at most 4 marks', () => {
  assert.deepEqual(labels(draw({ values: [17.2, 18, 18.8] })), ['17,5°', '18°', '18,5°']);
  assert.deepEqual(labels(draw({ values: [16.5, 18, 19.5] })), ['17°', '18°', '19°']);
  assert.deepEqual(labels(draw({ values: [15, 18, 21] })), ['16°', '18°', '20°']);
  assert.deepEqual(labels(draw({ values: [14, 18, 22] })), ['15°', '20°']);
  [[17.2, 18, 18.8], [16.5, 18, 19.5], [15, 18, 21], [14, 18, 22], [-3, 4, 12], [18, 18.1, 18.2], [0, 5, 10, 40]].forEach((values) => {
    const { length } = draw({ values }).ticks;
    assert.ok(length >= 1 && length <= 4, values.join(','));
  });
});

test('rule 21 — marks sit 0,15 °C clear of the drawn range’s edges and are positioned on the 0-1 scale', () => {
  // range drawn 16,9 → 19,1: 17 and 19 are inside it but within 0,15 of an edge
  const c = draw({ values: [17, 18, 19] });
  assert.ok(!labels(c).includes('17°') && !labels(c).includes('19°'));
  c.ticks.forEach((t) => assert.ok(t.y > 0 && t.y < 1));
  const eighteen = c.ticks.find((t) => t.label === '18°');
  assert.equal(eighteen.y, c.points[1]);
});

test('rule 21 — English marks use the decimal point', () => {
  assert.deepEqual(labels(draw({ values: [17.2, 18, 18.8], lang: 'en' })), ['17.5°', '18°', '18.5°']);
});

test('rule 21 — a mark within 0,08 of the setpoint’s position is dropped, and the setpoint is named', () => {
  assert.deepEqual(labels(draw({ values: [15, 18, 21] })), ['16°', '18°', '20°']);
  // 18,5 is 0,5 / 6,6 = 0,076 above the « 18° » mark: too close to keep both
  const near = draw({ values: [15, 18, 21], setpoint: 18.5, on: true });
  assert.deepEqual(labels(near), ['16°', '20°']);
  // 19 is 1 / 6,6 = 0,15 above it: far enough
  const far = draw({ values: [15, 18, 21], setpoint: 19, on: true });
  assert.deepEqual(labels(far), ['16°', '18°', '20°']);
  [near, far].forEach((c) => c.ticks.forEach((t) => assert.ok(Math.abs(t.y - c.setpointY) >= 0.08)));
  assert.equal(near.setpointLabel, 'Consigne 18,5°');
});

test('rule 21 — the setpoint label: whole degrees drop their decimal, English says « Setpoint »', () => {
  assert.equal(draw({ values: [17, 18, 19], setpoint: 20, on: true }).setpointLabel, 'Consigne 20°');
  assert.equal(draw({ values: [17, 18, 19], setpoint: 20.5, on: true, lang: 'en' }).setpointLabel, 'Setpoint 20.5°');
});

test('rule 21 — while the heating is off: no setpoint line, no name, and the setpoint never moves the range', () => {
  const off = draw({ values: [17, 18, 19], setpoint: 22, on: false });
  assert.equal(off.setpointY, null);
  assert.equal(off.setpointLabel, null);
  assert.deepEqual(off.ticks, draw({ values: [17, 18, 19], setpoint: 17, on: false }).ticks);
});

test('rule 16 — the state line says the state only, never the setpoint, in both languages', () => {
  const heating = heatingOf(view());
  assert.deepEqual([heating.state, heating.statusLine, heating.stateLabel], ['heat', 'Chauffe', 'Chauffe']);
  const reached = heatingOf(view({ over: { 'th-nord': { heating: false } } }));
  assert.equal(reached.statusLine, 'À température');
  const frost = heatingOf(view({ over: { 'th-nord': { guestMode: 'frost' } } }));
  assert.equal(frost.statusLine, 'Hors gel');
  assert.equal(heatingOf(view({ lang: 'en' })).statusLine, 'Heating');
  assert.equal(heatingOf(view({ lang: 'en', over: { 'th-nord': { heating: false } } })).statusLine, 'At temperature');
  [heating, reached, frost].forEach((h) => assert.ok(!/\d/.test(h.statusLine)));
});

test('rules 19, 21 — the curve of a view carries readings, ticks and the setpoint’s name; none of it while frost', () => {
  const on = heatingOf(view()).curve;
  assert.equal(on.setpointLabel, 'Consigne 20°');
  assert.ok(on.ticks.length >= 1 && on.ticks.length <= 4);
  const frost = heatingOf(view({ over: { 'th-nord': { guestMode: 'frost' } } })).curve;
  assert.equal(frost.setpointY, null);
  assert.equal(frost.setpointLabel, null);
});
