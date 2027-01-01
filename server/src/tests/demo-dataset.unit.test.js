// specs/hosting/public-demo-mode.md rules 14-16 and 19 — the plan of the demo data.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDemoDataset, addDays, tooFewStays } = require('../shared/demoDataset');

const TODAY = '2030-06-15'; // date-literal-ok: the plan only knows the day it is given
const plan = buildDemoDataset({ today: TODAY });

test('rule 14: the same seed and day give the same plan, dated from 12 months back to 6 ahead', () => {
  assert.deepEqual(buildDemoDataset({ today: TODAY }), plan);
  assert.notDeepEqual(buildDemoDataset({ today: TODAY, seed: 2 }).stays, plan.stays);
  const starts = plan.stays.map((s) => s.startDate).sort();
  assert.ok(starts[0] >= addDays(TODAY, -366) && starts[0] < addDays(TODAY, -350));
  assert.ok(plan.stays.every((s) => s.endDate <= addDays(TODAY, 183)));
  assert.ok(plan.stays.some((s) => s.startDate > TODAY));
});

test('rule 15: four lodgings, about 140 stays on five channels, and everything visibly fictional', () => {
  assert.equal(plan.establishment.name, 'Le Hameau des Sources');
  assert.equal(plan.properties.length, 4);
  assert.ok(plan.stays.length >= 120 && plan.stays.length <= 200, String(plan.stays.length));
  assert.equal(new Set(plan.stays.map((s) => s.platform)).size, 5);
  assert.ok(plan.stays.some((s) => s.cancelled) && plan.stays.some((s) => s.bath) && plan.devis.length);
  for (const who of [plan.establishment, ...plan.clients]) {
    assert.match(who.email, /@example\.com$/);
    assert.match(who.phone, /^01 99 00 \d\d \d\d$/);
  }
});

test('rule 16: two stays never overlap on a lodging', () => {
  for (const { key } of plan.properties) {
    const stays = plan.stays.filter((s) => s.propertyKey === key);
    stays.slice(1).forEach((s, i) => assert.ok(s.startDate > stays[i].endDate, s.key));
  }
});

test('rule 19: under 90 % of the planned stays is a failure', () => {
  assert.equal(tooFewStays(89, 100), true);
  assert.equal(tooFewStays(90, 100), false);
});

test('rule 14: whatever the day, one stay leaves, one arrives and one is under way', () => {
  for (let i = 0; i < 60; i += 1) {
    const today = addDays(TODAY, i);
    const live = buildDemoDataset({ today }).stays.filter((s) => !s.cancelled);
    assert.ok(live.some((s) => s.endDate === today), `departure on ${today}`);
    assert.ok(live.some((s) => s.startDate === today), `arrival on ${today}`);
    assert.ok(live.some((s) => s.startDate < today && s.endDate > today), `stay under way on ${today}`);
  }
});

test('rule 15: the bath never holds two stays at once', () => {
  const taken = plan.stays.filter((s) => s.bath).map(({ bath }) => `${bath.date} ${bath.start}`);
  assert.ok(taken.length > 5);
  assert.equal(new Set(taken).size, taken.length);
});
