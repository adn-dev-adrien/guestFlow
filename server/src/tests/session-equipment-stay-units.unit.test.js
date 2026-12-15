// specs/linen/bathrobe-stay-option.md §10 « one article, two kinds of units » + specs/resources/per-person-equipment.md rules 18-20 — a SAS-origin row of the equipment article may hold
// STAY bathrobes (the `bathrobe` upsell) and SESSION units (the « Planifier » step's sale): the row says how many of its units belong to sessions (`sasSessionUnits`), and every
// floor, delta and laundry figure reads the two kinds apart.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources', 'linen'])) return;

const fx = require('../plugins/hourly-resources/tests/outsideBookingFixture');
const extraSale = require('../domains/reservations/utils/extraSale');
const sasCommitHooks = require('../domains/reservations/utils/sasCommitHooks');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const sessionEquipment = require('../domains/reservations/utils/sessionEquipment');
const { createBathrobeUnits } = require('../plugins/linen/bathrobeUnits');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const { db } = fx;
db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9281, 'Bain', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9281, 'Camille', 'Bain')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9281, 'Standard', 100)").run();
const robe = fx.newOption({ title: 'Peignoir', price: 8, vatClass: 'options' });
db.prepare("UPDATE options SET countsAsBathrobe = 1, autoOptionType = 'bathrobe', priceType = 'per_stay' WHERE id = ?").run(robe);
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, sessionMaxPeople: 6 });
db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 9281)').run(bath);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9281, ?)').run(robe);

const day = (n) => addDaysToIsoDate(todayIso(), n);
let next = 40;
// A stay of the bath with one session and `count` bathrobes on it (the managed row follows).
function stay(count = 0) {
  const startDate = day(next);
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime)
    VALUES (9281, 9281, ?, ?, 'direct', 2, 300, 300, 'reservation', '15:00')`).run(startDate, addDaysToIsoDate(startDate, 3)).lastInsertRowid);
  const sold = extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day(next + 1), start: '18:00', end: '19:00', equipment: count }] }], { source: 'shop', orderRef: `order:${next}:1` });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  next += 5;
  return { id, date: day(next - 4), endDate: day(next - 2) };
}
const rows = (id) => db.prepare('SELECT quantity, totalPrice, offered, sasArrivalOrigin, sasSessionUnits FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY lineId').all(id, robe);
const total = (id) => rows(id).reduce((n, r) => n + r.quantity, 0);
const payloadOf = (date, equipment) => ({ blocks: [{ resourceId: bath, date, start: '18:00', end: '19:00', equipment }], resourceIds: [bath] });

function commit(id, payload, extra = {}) {
  const reservation = reservationsModel.getByIdWithDetails(id);
  const prepared = payload === undefined ? { items: [], writes: [], soldOptions: undefined } : sasCommitHooks.prepare({ reservation, pluginSteps: { resourceScheduling: payload } });
  assert.equal(prepared.refusal, undefined, JSON.stringify(prepared.refusal));
  const input = { complementItems: prepared.items, soldOptions: prepared.soldOptions, ...extra };
  reservationsModel.commitArrivalSas(id, { ...input, pluginWrites: prepared.writes });
  return sasCommitHooks.after(reservation);
}
const setSessions = (id, equipment) => {
  const row = db.prepare('SELECT lineId, sessions FROM reservation_resources WHERE reservationId = ?').get(id);
  db.prepare('UPDATE reservation_resources SET sessions = ? WHERE lineId = ?').run(JSON.stringify(JSON.parse(row.sessions).map((s) => ({ ...s, equipment }))), row.lineId);
};

test('a — 3 stay bathrobes sold at the SAS, then a session of 2: the 2 are billed (the managed row, not max(0, 2 - 3))', () => {
  const { id } = stay(0);
  commit(id, undefined, { bathrobeAdded: true, bathrobeCount: 3 });
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin]), [[3, 1]]);
  assert.equal(sessionEquipment.sasSoldUnits(db, id, robe), 0, 'none of the SAS units belongs to sessions');
  setSessions(id, 2);
  assert.equal(extraSale.restateStay(id, { equipmentBefore: new Map([[robe, 0]]) }).status, 200);
  assert.equal(total(id), 5, '3 stay + 2 session units');
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin]), [[3, 1], [2, 0]]);
});

test('b — 4 stay bathrobes at arrival and a bath with 0 on its sessions: a save carrying the resources is not refused by the arrival floor', () => {
  const { id, date } = stay(0);
  commit(id, undefined, { bathrobeAdded: true, bathrobeCount: 4 });
  db.prepare('UPDATE reservations SET arrivalExtrasBaseline = ? WHERE id = ?').run(JSON.stringify({ [`opt:${robe}`]: 20 }), id);
  assert.equal(sessionEquipment.arrivalFloorUnits(db, id, robe), null, 'no session unit was sold at arrival: no floor on the sessions');
  const hook = sasCommitHooks.liveHooks().find((h) => h.hook.step === 'resourceScheduling').hook;
  assert.equal(hook.validate(reservationsModel.getByIdWithDetails(id), payloadOf(date, 0)).ok, true);
  const body = { resources: [{ resourceId: bath, sessions: [{ date, start: '18:00', end: '19:00', equipment: 0 }] }], options: [] };
  assert.equal(sessionEquipment.managedLines(db, body, { reservationId: id }).error, undefined);
});

test('c — one SAS run sells stay AND session bathrobes: both are billed once; removing one on reopen leaves the other', () => {
  const { id, date } = stay(0);
  assert.equal(commit(id, payloadOf(date, 2), { bathrobeAdded: true, bathrobeCount: 3 }), null);
  assert.equal(total(id), 5);
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasSessionUnits, r.totalPrice]), [[3, 0, 24], [2, 2, 16]], 'one row of the stay bathrobes (marker 0), one of the sessions\' units');
  assert.equal(sessionEquipment.sasSoldUnits(db, id, robe), 2, 'only the 2 session units');
  // the same run replayed does not bill twice
  commit(id, payloadOf(date, 2), { bathrobeAdded: true, bathrobeCount: 3 });
  assert.equal(total(id), 5);
  // the sessions go to 0: the stay bathrobes stay
  commit(id, payloadOf(date, 0), { bathrobeAdded: true, bathrobeCount: 3 });
  assert.deepEqual(rows(id).map((r) => r.quantity), [3]);
  // the stay bathrobes go: the sessions' units stay
  commit(id, payloadOf(date, 2), { bathrobeAdded: true, bathrobeCount: 3 });
  commit(id, payloadOf(date, 2), { bathrobeAdded: false });
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasSessionUnits]), [[2, 2]]);
  commit(id, payloadOf(date, 2), { bathrobeAdded: true, bathrobeCount: 1 });
  assert.equal(total(id), 3);
});

test('d — floors apply to the stay part and the sessions part separately', () => {
  const { id, date } = stay(0);
  commit(id, payloadOf(date, 2), { bathrobeAdded: true, bathrobeCount: 3 });
  db.prepare('UPDATE reservations SET arrivalExtrasBaseline = ? WHERE id = ?').run(JSON.stringify({ [`opt:${robe}`]: 40 }), id);
  const floor = sessionEquipment.arrivalFloorUnits(db, id, robe);
  assert.equal(floor && floor.units, 2, 'the sessions cannot go under the 2 sold at arrival, whatever the stay holds');
  const hook = sasCommitHooks.liveHooks().find((h) => h.hook.step === 'resourceScheduling').hook;
  assert.equal(hook.validate(reservationsModel.getByIdWithDetails(id), payloadOf(date, 1)).ok, false);
  assert.equal(hook.validate(reservationsModel.getByIdWithDetails(id), payloadOf(date, 3)).ok, true);
  // a session unit added after arrival is deletable, the stay's are not touched by it
  setSessions(id, 3);
  assert.equal(extraSale.restateStay(id, { equipmentBefore: new Map([[robe, 0]]) }).status, 200);
  assert.equal(total(id), 6);
  setSessions(id, 2);
  assert.equal(extraSale.restateStay(id, { equipmentBefore: new Map([[robe, 1]]) }).status, 200);
  assert.equal(total(id), 5, 'the unit sold after arrival goes, the 3 stay + 2 session units stay');
});

test('e — laundry: every bathrobe counts once, the stay\'s at departure, the sessions\' on their date', () => {
  const { id, date, endDate } = stay(0);
  commit(id, payloadOf(date, 2), { bathrobeAdded: true, bathrobeCount: 3 });
  const units = createBathrobeUnits(db);
  assert.deepEqual(units.stayUnits().get(id), { endDate, units: 3 });
  assert.equal(units.handouts().filter((h) => h.reservationId === id).reduce((n, h) => n + h.units, 0), 2);
});

test('e — with the hourly-resources hook silent, the sessions\' units of a row are still not the stay\'s', () => {
  const { id, endDate } = stay(0);
  commit(id, undefined, { bathrobeAdded: true, bathrobeCount: 3 });
  setSessions(id, 2);
  assert.equal(extraSale.restateStay(id, { equipmentBefore: new Map([[robe, 0]]) }).status, 200);
  const silent = createBathrobeUnits(db);
  assert.deepEqual(silent.stayUnits([]).get(id), { endDate, units: 3 });
});

test('a fiche save keeps the markers: each SAS row stays the SAS\'s with its own session units, and the units are billed once', () => {
  const { id, date } = stay(0);
  commit(id, payloadOf(date, 2), { bathrobeAdded: true, bathrobeCount: 3 });
  const before = rows(id);
  assert.equal(extraSale.restateStay(id).status, 200);
  assert.deepEqual(rows(id), before);
  assert.equal(extraSale.restateStay(id).status, 200);
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin, r.sasSessionUnits]), [[3, 1, 0], [2, 1, 2]]);
});

test('a SAS row written before the column (no marker) reads as entirely session units, and the sessions\' sale still replaces it', () => {
  const { id, date } = stay(0);
  commit(id, payloadOf(date, 2));
  db.prepare('UPDATE reservation_options SET sasSessionUnits = NULL WHERE reservationId = ?').run(id);
  assert.equal(sessionEquipment.sasSoldUnits(db, id, robe), 2);
  assert.equal(sessionEquipment.managedByArticle(db, id).get(robe), 0);
  commit(id, payloadOf(date, 3));
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasSessionUnits]), [[3, 3]]);
});
