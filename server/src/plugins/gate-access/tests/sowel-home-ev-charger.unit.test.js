// specs/guest-app/guest-app-ev-charging.md rules 1-2 — the garage socket leaves the house like any shared sensor: the catalogue accepts the type `ev_charger`,
// and the three readings the guest app asks for (`energy`, `power`, `vehicle`) are stored, the others dropped.
const test = require('node:test');
const assert = require('node:assert/strict');

const { startHome } = require('./homeFixtures');
const { parseCatalog } = require('../homePayloads');

const SOCKET = Object.freeze({
  id: 'prise-garage',
  name: 'Prise VE garage',
  zonePath: 'Garage',
  type: 'ev_charger',
  readings: [
    { alias: 'energy', category: 'energy', unit: 'kWh' },
    { alias: 'power', category: 'power', unit: 'W' },
    { alias: 'vehicle', category: 'ev_vehicle', unit: null },
    { alias: 'current', category: 'current', unit: 'A' },
  ],
});
const SELECTION = ['energy', 'power', 'vehicle'].map((alias) => ({ equipmentId: 'prise-garage', alias }));

test('rule 1 — the catalogue accepts an `ev_charger` and its readings', () => {
  const parsed = parseCatalog({ equipments: [SOCKET] });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value[0].type, 'ev_charger');
  assert.equal(parsed.value[0].guestSwitchable, false, 'the socket is never entrusted to a guest');
});

test('rule 1 — nothing but a light may be switched by a guest, the socket included', () => {
  const parsed = parseCatalog({ equipments: [{ ...SOCKET, guestSwitchable: true }] });
  assert.equal(parsed.ok, false);
  assert.equal(parsed.field, 'equipments.0.guestSwitchable');
});

test('rule 2 — the socket’s three selected readings are stored (the index, the power, the state), a fourth is dropped', async (t) => {
  const home = await startHome({ selection: () => SELECTION });
  t.after(home.close);
  const catalog = await home.call('PUT', '/public/v1/home/catalog', { equipments: [SOCKET] });
  assert.deepEqual(catalog.body, { selection: SELECTION });
  const at = new Date().toISOString();
  const res = await home.call('POST', '/public/v1/home/readings', {
    readings: [
      { equipmentId: 'prise-garage', alias: 'energy', value: 12480.3, unit: 'kWh', measuredAt: at },
      { equipmentId: 'prise-garage', alias: 'power', value: 7200, unit: 'W', measuredAt: at },
      { equipmentId: 'prise-garage', alias: 'vehicle', value: 'charging', unit: null, measuredAt: at },
      { equipmentId: 'prise-garage', alias: 'current', value: 32, unit: 'A', measuredAt: at },
    ],
  });
  assert.deepEqual(res.body, { stored: 3, dropped: 1 });
  const read = home.model.readings(SELECTION);
  assert.deepEqual(read.map((r) => [r.alias, r.value]).sort(), [['energy', 12480.3], ['power', 7200], ['vehicle', 'charging']]);
});
