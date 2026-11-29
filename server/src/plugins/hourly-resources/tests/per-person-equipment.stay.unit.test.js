// specs/resources/per-person-equipment.md rules 19-21 — whatever writes a stay's sessions (the order of the guest app, the arrival SAS, the fiche), the stay's equipment is ONE
// option line whose quantity is exactly Σ of the sessions' counts, priced and routed by the fiche's own save; a total sold at arrival cannot go below its baseline.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const extraSale = require('../../../utils/extraSale');
const sessionEquipment = require('../../../utils/sessionEquipment');
const { mergeOrderLines } = require('../../../utils/stayOrderLines');
const { todayIso } = require('../../../utils/localDate');
const { addDaysToIsoDate } = require('../../../utils/devisHelpers');

const { db } = fx;
db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9261, 'Bain', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9261, 'Camille', 'Bain')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9261, 'Standard', 100)").run();
const robe = fx.newOption({ title: 'Peignoir', price: 8, vatClass: 'options' });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, sessionMaxPeople: 6 });
db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 9261)').run(bath);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9261, ?)').run(robe);

const stay = (daysAhead = 30) => {
  const startDate = addDaysToIsoDate(todayIso(), daysAhead);
  return Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime)
    VALUES (9261, 9261, ?, ?, 'direct', 2, 300, 300, 'reservation', '15:00')`).run(startDate, addDaysToIsoDate(startDate, 3)).lastInsertRowid);
};
const day = (n) => addDaysToIsoDate(todayIso(), n);
const robeLine = (id) => db.prepare('SELECT quantity, totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, robe);

test('rule 21 — an order of the guest app keeps each session\'s count and the stay\'s equipment line is exactly their sum, priced by the sale', () => {
  const merged = mergeOrderLines({ options: [], resources: [] }, [{ kind: 'resource', id: bath, sessions: [{ date: day(31), start: '18:00', end: '19:00', equipment: 2 }] }]);
  assert.equal(merged.resources[0].sessions[0].equipment, 2);
  const id = stay();
  const sold = extraSale.sell(id, [{
    articleRef: `resource:${bath}`, quantity: 2, sessions: [{ date: day(31), start: '18:00', end: '19:00', equipment: 2 }, { date: day(32), start: '18:00', end: '19:00', equipment: 1 }],
  }], { source: 'shop', orderRef: 'order:1:1' });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  assert.deepEqual([robeLine(id).quantity, robeLine(id).totalPrice], [3, 24]);
  const stored = JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions);
  assert.deepEqual(stored.map((s) => s.equipment), [2, 1]);
});

test('rule 19 — a writer of sessions that is not the fiche (the arrival SAS) re-syncs the line through the fiche\'s own save, only when it is stale', () => {
  const id = stay(40);
  extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day(41), start: '18:00', end: '19:00', equipment: 1 }] }], { source: 'shop', orderRef: 'order:2:1' });
  assert.equal(robeLine(id).quantity, 1);
  assert.equal(sessionEquipment.needsSync(db, id), false);
  const row = db.prepare('SELECT lineId, sessions FROM reservation_resources WHERE reservationId = ?').get(id);
  const sessions = JSON.parse(row.sessions).map((s) => ({ ...s, equipment: 4 }));
  db.prepare('UPDATE reservation_resources SET sessions = ? WHERE lineId = ?').run(JSON.stringify(sessions), row.lineId);
  assert.equal(sessionEquipment.needsSync(db, id), true);
  assert.equal(extraSale.restateStay(id, { ifEquipmentStale: true }).status, 200);
  assert.deepEqual([robeLine(id).quantity, robeLine(id).totalPrice], [4, 32]);
  assert.equal(extraSale.restateStay(id, { ifEquipmentStale: true }).unchanged, true);
});

test('rule 20 — the managed quantity is exactly the sessions\' total: a typed quantity is replaced, nothing is kept apart', () => {
  const body = { options: [{ optionId: robe, quantity: 9 }], resources: [{ resourceId: bath, sessions: [{ date: day(31), start: '10:00', end: '11:00', equipment: 2 }] }] };
  sessionEquipment.managedLines(db, body, { reservationId: null });
  assert.deepEqual(body.options, [{ optionId: robe, quantity: 2 }]);
  const emptied = { options: [{ optionId: robe, quantity: 2 }], resources: [{ resourceId: bath, sessions: [{ date: day(31), start: '10:00', end: '11:00' }] }] };
  sessionEquipment.managedLines(db, emptied, { reservationId: null });
  assert.deepEqual(emptied.options, []);
});

test('rule 20 — a total sold at arrival can be raised, never lowered: the refusal names the sessions\' counts (mid-stay rule 6)', () => {
  const id = stay(50);
  extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day(51), start: '18:00', end: '19:00', equipment: 3 }] }], { source: 'shop', orderRef: 'order:3:1' });
  db.prepare('UPDATE reservations SET arrivalExtrasBaseline = ? WHERE id = ?').run(JSON.stringify({ [`opt:${robe}`]: 24 }), id);
  const lowered = { options: [], resources: [{ resourceId: bath, sessions: [{ date: day(51), start: '18:00', end: '19:00', equipment: 2 }] }] };
  const refused = sessionEquipment.managedLines(db, lowered, { reservationId: id });
  assert.equal(refused.error, 'Déjà vendu à l’arrivée : au moins 3 peignoir sur les séances.');
  const raised = { options: [], resources: [{ resourceId: bath, sessions: [{ date: day(51), start: '18:00', end: '19:00', equipment: 5 }] }] };
  assert.equal(sessionEquipment.managedLines(db, raised, { reservationId: id }).error, undefined);
  assert.deepEqual(raised.options, [{ optionId: robe, quantity: 5 }]);
});

test('rule 19 — the SAS « Planifier » commit stores the count of each block (or keeps the stored one when the block sends none) and its after-hook syncs the stay\'s line', () => {
  const { createSasStep } = require('../sasStep');
  const id = stay(60);
  extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 2, sessions: [{ date: day(61), start: '18:00', end: '19:00', equipment: 2 }, { date: day(62), start: '18:00', end: '19:00', equipment: 1 }] }], { source: 'shop', orderRef: 'order:4:1' });
  assert.equal(robeLine(id).quantity, 3);
  const { hook } = createSasStep({ scheduling: () => ({}), reservations: {} });
  hook.write(db, { id }, {
    blocks: [
      { resourceId: bath, date: day(61), start: '18:00', end: '19:00', equipment: 4 },
      { resourceId: bath, date: day(62), start: '18:00', end: '19:00' },
    ],
    resourceIds: [bath],
  });
  const stored = JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions);
  assert.deepEqual(stored.map((s) => s.equipment), [4, 1]);
  hook.after({ id });
  assert.deepEqual([robeLine(id).quantity, robeLine(id).totalPrice], [5, 40]);
});
