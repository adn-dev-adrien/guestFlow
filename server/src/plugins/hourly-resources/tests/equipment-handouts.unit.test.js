// specs/linen/bathrobe-stay-option.md rules 17-19 — the bathrobes the live sessions hand out, declared to the laundry through ctx.equipmentHandouts.
// specs/plugins/plugins-phase-1-sdk.md rule 65 — the SDK hook and the core module that reads it.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const registry = require('../../sdk/registry');
const handouts = require('../../../domains/reservations/utils/equipmentHandouts');
const { createEquipmentHandouts } = require('../equipmentHandouts');

const robe = fx.newOption({ title: 'Peignoir', price: 5, sellableExternally: 0 });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 2, sessionMaxPeople: 8 });
const sauna = fx.newResource({ name: 'Sauna', sessionMaxPeople: 8 });
fx.db.prepare("INSERT INTO properties (id, name, maxGuests) VALUES (7702, 'Gite', 6)").run();
fx.db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (7702, 'Test', 'Bain')").run();
const stay = Number(fx.db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, kind) VALUES (7702, 7702, '2098-03-01', '2098-03-05', 2, 'reservation')`).run().lastInsertRowid);
const quote = Number(fx.db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, kind) VALUES (7702, 7702, '2098-04-01', '2098-04-05', 2, 'devis')`).run().lastInsertRowid);
const session = (date, equipment) => ({ date, start: '10:00', end: '11:00', ...(equipment === undefined ? {} : { equipment }) });
const hold = (reservationId, resourceId, sessions) => fx.db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (?, ?, 1, ?)').run(reservationId, resourceId, JSON.stringify(sessions));
hold(stay, bath, [session('2098-03-02', 3), session('2098-03-03', 0), session('2098-03-04')]);
hold(stay, sauna, [session('2098-03-02', 5)]);
hold(quote, bath, [session('2098-04-02', 4)]);
fx.db.prepare("INSERT INTO resource_bookings (resourceId, date, startTime, endTime, people) VALUES (?, '2098-03-02', '14:00', '15:00', 4)").run(bath);
fx.db.prepare("INSERT INTO resource_bookings (resourceId, date, startTime, endTime, people) VALUES (?, '2098-03-02', '16:00', '17:00', 3)").run(sauna);

const list = (from = '2098-01-01', to = '2098-12-31') => createEquipmentHandouts(fx.db).list({ from, to });

test('hosted: the count typed on each session, with its stay; outside: the people; a count of 0 hands out nothing', () => {
  const rows = list().sort((a, b) => a.date.localeCompare(b.date) || a.units - b.units);
  assert.deepEqual(rows, [
    { date: '2098-03-02', units: 3, optionId: robe, reservationId: stay },
    { date: '2098-03-02', units: 4, optionId: robe, reservationId: null },
  ]);
});

test('a resource with no equipment, a quote (devis) and a day outside the window hand out nothing', () => {
  assert.equal(list().some((row) => row.date.startsWith('2098-04')), false);
  assert.deepEqual(list('2098-03-03', '2098-03-31'), []);
});

test('a visit marked absent hands nothing out', () => {
  fx.db.prepare("INSERT INTO resource_bookings (resourceId, date, startTime, endTime, people, noShowAt) VALUES (?, '2098-03-06', '10:00', '11:00', 6, datetime('now'))").run(bath);
  assert.equal(list('2098-03-06', '2098-03-06').length, 0);
});

test('the plugin declares the hook and the core reads it from live plugins only', () => {
  assert.equal(typeof registry.get('hourly-resources').equipmentHandouts, 'function');
  const rows = handouts.list({ from: '2098-03-01', to: '2098-03-31' });
  assert.ok(rows.every((row) => row.optionId === robe && Number(row.units) > 0));
});
