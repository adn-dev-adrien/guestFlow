// specs/guest-app/guest-app-heating-control.md §4.1, §4.3, §5 — the house's half of heating: a second command kind, its
// payload, the migration that keeps existing light commands, `guestHeatable` in the
// catalogue and a winter temperature in a series.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { startHome, freshHome, CATALOG } = require('./homeFixtures');
const { createHomeModel, migrateHeating, HOME_TABLES_SQL } = require('../homeModel');
const { parseCatalog } = require('../homePayloads');

// date-literal-ok: an injected clock — the model reads no « today »
const at = (s) => new Date(Date.UTC(2026, 11, 5, 20, 0, s));
const HEATING = { id: 'th-nord', name: 'Thermostat voyageur Chambre Nord', zonePath: 'Étage', type: 'sensor', guestHeatable: true, readings: [
  { alias: 'guestMode', category: 'text', unit: null },
  { alias: 'preheated', category: 'boolean', unit: null },
] };
const ORDER = { stayId: 7, propertyId: 1, equipmentId: 'th-nord', kind: 'heating', payload: { mode: 'comfort', setpoint: 20.5 } };

test('§5 migration — a database holding light commands keeps them as lights; running it twice changes nothing', () => {
  const db = new Database(':memory:');
  db.exec(HOME_TABLES_SQL);
  db.prepare(`INSERT INTO home_commands (stayId, propertyId, equipmentId, lightId, value, issuedAt) VALUES (7, 1, 'l-chene', 'light-1', 'on', ?)`)
    .run(at(0).toISOString());
  migrateHeating(db);
  migrateHeating(db);
  const row = db.prepare('SELECT kind, payloadJson FROM home_commands').get();
  assert.deepEqual({ ...row }, { kind: 'light', payloadJson: null });
  assert.equal(createHomeModel(db).command(1, at(1)).kind, 'light');
});

test('rule 4.3 — a catalogue entry may be guestHeatable only as a sensor, and the flag is stored', () => {
  const ok = parseCatalog({ equipments: [HEATING] });
  assert.equal(ok.ok, true);
  assert.equal(ok.value[0].guestHeatable, true);
  const bad = parseCatalog({ equipments: [{ ...HEATING, type: 'light_onoff' }] });
  assert.equal(bad.ok, false);
  assert.equal(bad.field, 'equipments.0.guestHeatable');
  const { model } = freshHome();
  model.replaceCatalog(ok.value, at(0));
  assert.equal(model.catalog()[0].guestHeatable, true);
});

test('rule 8 — a heating order keeps its payload, is one command for the same order within 2 s, another for a different one', () => {
  const { model } = freshHome();
  const first = model.queueCommand(ORDER, at(0));
  assert.equal(first.kind, 'heating');
  assert.deepEqual(first.payload, { mode: 'comfort', setpoint: 20.5 });
  assert.equal(model.queueCommand(ORDER, at(1)).deduped, true);
  assert.notEqual(model.queueCommand({ ...ORDER, payload: { mode: 'comfort', setpoint: 21 } }, at(1)).id, first.id);
  assert.notEqual(model.queueCommand({ ...ORDER, payload: { mode: 'frost', setpoint: null } }, at(1)).id, first.id);
  assert.notEqual(model.queueCommand(ORDER, at(4)).id, first.id);
});

test('a heating order never reads as a light the house confirmed', () => {
  const { model } = freshHome();
  const queued = model.queueCommand(ORDER, at(0));
  model.collect(at(1));
  model.storeResults([{ id: queued.id, ok: true }], at(2));
  assert.deepEqual(model.confirmed(['th-nord']), []);
});

test('§4.3 — GET /commands carries kind, and payload for a heating; a light keeps value', async (t) => {
  const home = await startHome();
  t.after(home.close);
  const provider = home.controller.provider();
  provider.queueCommand({ stayId: 7, propertyId: 1, equipmentId: 'l-chene', lightId: 'light-1', value: 'on' });
  provider.queueCommand(ORDER);
  const res = await home.call('GET', '/public/v1/home/commands');
  const [light, heating] = res.body.commands;
  assert.deepEqual([light.kind, light.value, light.payload], ['light', 'on', undefined]);
  assert.deepEqual([heating.kind, heating.payload, heating.value], ['heating', { mode: 'comfort', setpoint: 20.5 }, undefined]);
});

test('§4.1 — a series of a temperature may go below zero; any other series still refuses a negative bucket', async (t) => {
  const home = await startHome({ selection: () => [{ equipmentId: 't-sejour', alias: 'temperature' }, { equipmentId: 'wx', alias: 'rain_1h' }] });
  t.after(home.close);
  await home.call('PUT', '/public/v1/home/catalog', { equipments: CATALOG });
  // date-literal-ok: a bucket's own time; nothing compares it with today
  const bucket = (value) => [{ time: new Date(Date.UTC(2026, 11, 5, 10)).toISOString(), value }];
  const cold = await home.call('POST', '/public/v1/home/series', { series: [{ equipmentId: 't-sejour', alias: 'temperature', buckets: bucket(-3.5) }] });
  assert.deepEqual(cold.body, { stored: 1, dropped: 0 });
  assert.equal(home.model.series([{ equipmentId: 't-sejour', alias: 'temperature' }])[0].buckets[0].value, -3.5);
  const rain = await home.call('POST', '/public/v1/home/series', { series: [{ equipmentId: 'wx', alias: 'rain_1h', buckets: bucket(-1) }] });
  assert.equal(rain.status, 400);
});

test('heating rule 11 — confirmedHeating: the last done order of this stay and equipment, with its mode and setpoint; pending, refused, other stays and lights do not count', () => {
  const { model } = freshHome();
  const answer = (order, ok, s) => {
    const queued = model.queueCommand(order, at(s));
    model.collect(at(s + 1));
    model.storeResults([{ id: queued.id, ok }], at(s + 2));
    return queued;
  };
  answer(ORDER, true, 0);
  answer({ ...ORDER, payload: { mode: 'frost', setpoint: null } }, false, 10);
  answer({ ...ORDER, stayId: 8, payload: { mode: 'comfort', setpoint: 22 } }, true, 20);
  model.queueCommand({ ...ORDER, payload: { mode: 'frost', setpoint: null } }, at(30));
  assert.deepEqual(model.confirmedHeating(['th-nord'], 7), [{ equipmentId: 'th-nord', mode: 'comfort', setpoint: 20.5, answeredAt: at(2).toISOString() }]);
  assert.equal(model.confirmedHeating(['th-nord'], 8)[0].setpoint, 22);
  answer({ ...ORDER, payload: { mode: 'frost', setpoint: null } }, true, 40);
  assert.deepEqual(model.confirmedHeating(['th-nord'], 7).map((c) => [c.mode, c.setpoint]), [['frost', null]]);
  assert.deepEqual(model.confirmedHeating([], 7), []);
});
