// specs/resources/per-person-equipment.md rules 19-21 — whatever writes a stay's sessions (the order of the guest app, the arrival SAS, the fiche), the stay's equipment is ONE
// option line whose quantity is exactly Σ of the sessions' counts, priced and routed by the fiche's own save; a total sold at arrival cannot go below its baseline.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const extraSale = require('../../../domains/reservations/utils/extraSale');
const sessionEquipment = require('../../../domains/reservations/utils/sessionEquipment');
const { mergeOrderLines } = require('../../../domains/reservations/utils/stayOrderLines');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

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

test('rule 19 — a writer of sessions that is not the fiche (the arrival SAS) moves the line through the fiche\'s own save, by what the sessions held before it', () => {
  const id = stay(40);
  extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day(41), start: '18:00', end: '19:00', equipment: 1 }] }], { source: 'shop', orderRef: 'order:2:1' });
  assert.equal(robeLine(id).quantity, 1);
  assert.deepEqual([...sessionEquipment.managedByArticle(db, id)], [[robe, 1]]);
  const row = db.prepare('SELECT lineId, sessions FROM reservation_resources WHERE reservationId = ?').get(id);
  const sessions = JSON.parse(row.sessions).map((s) => ({ ...s, equipment: 4 }));
  db.prepare('UPDATE reservation_resources SET sessions = ? WHERE lineId = ?').run(JSON.stringify(sessions), row.lineId);
  assert.equal(extraSale.restateStay(id, { equipmentBefore: new Map([[robe, 1]]) }).status, 200);
  assert.deepEqual([robeLine(id).quantity, robeLine(id).totalPrice], [4, 32]);
  assert.equal(extraSale.restateStay(id, { equipmentBefore: new Map([[robe, 4]]) }).status, 200);
  assert.equal(robeLine(id).quantity, 4, 'nothing moved: the line stays');
});

test('rule 20 — the managed quantity moves by the sessions\' total; a quantity typed beside it is a standalone sale and is kept (rule 4)', () => {
  const body = { options: [{ optionId: robe, quantity: 9 }], resources: [{ resourceId: bath, sessions: [{ date: day(31), start: '10:00', end: '11:00', equipment: 2 }] }] };
  sessionEquipment.managedLines(db, body, { reservationId: null });
  assert.deepEqual(body.options, [{ optionId: robe, quantity: 11 }]);
  const none = { options: [{ optionId: robe, quantity: 2 }], resources: [{ resourceId: bath, sessions: [{ date: day(31), start: '10:00', end: '11:00' }] }] };
  sessionEquipment.managedLines(db, none, { reservationId: null });
  assert.deepEqual(none.options, [{ optionId: robe, quantity: 2 }], 'a stay with no count yet owes nothing more: the line is a standalone sale');
});

test('rule 20 — the bath line removed from the fiche takes its equipment with it, a standalone sale of the article stays through a fiche save and a session change', () => {
  const id = stay(70);
  extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 2, sessions: [{ date: day(71), start: '18:00', end: '19:00', equipment: 3 }] }], { source: 'shop', orderRef: 'order:5:1' });
  assert.equal(robeLine(id).quantity, 3);
  const standalone = extraSale.sell(id, [{ articleRef: `option:${robe}`, quantity: 2 }], { source: 'shop', orderRef: 'order:5:2' });
  assert.equal(standalone.status, 200, JSON.stringify(standalone.body));
  const units = () => db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, robe).n;
  assert.equal(units(), 5);
  const sessionsBody = (count) => ({ options: db.prepare('SELECT lineId, optionId, quantity FROM reservation_options WHERE reservationId = ?').all(id), resources: [{ resourceId: bath, sessions: [{ date: day(71), start: '18:00', end: '19:00', equipment: count }] }] });
  const raised = sessionsBody(4);
  sessionEquipment.managedLines(db, raised, { reservationId: id });
  assert.equal(raised.options.reduce((n, o) => n + o.quantity, 0), 6, 'one more unit on the sessions, the standalone two kept');
  const removed = { options: sessionsBody(3).options, resources: [] };
  assert.equal(sessionEquipment.managedLines(db, removed, { reservationId: id }).changed, true);
  assert.equal(removed.options.reduce((n, o) => n + o.quantity, 0), 2, 'the bath line left: its three units go, the standalone sale of the article stays');
});

test('rule 20 — a total sold at arrival can be raised, never lowered: the refusal names the sessions\' counts (mid-stay rule 6)', () => {
  const id = stay(50);
  extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day(51), start: '18:00', end: '19:00', equipment: 3 }] }], { source: 'shop', orderRef: 'order:3:1' });
  db.prepare('UPDATE reservations SET arrivalExtrasBaseline = ? WHERE id = ?').run(JSON.stringify({ [`opt:${robe}`]: 24 }), id);
  const lowered = { options: [], resources: [{ resourceId: bath, sessions: [{ date: day(51), start: '18:00', end: '19:00', equipment: 2 }] }] };
  const refused = sessionEquipment.managedLines(db, lowered, { reservationId: id });
  assert.equal(refused.error, 'Déjà vendu à l’arrivée : au moins 3 peignoir sur les séances.');
  const raised = { options: [{ optionId: robe, quantity: 3 }], resources: [{ resourceId: bath, sessions: [{ date: day(51), start: '18:00', end: '19:00', equipment: 5 }] }] };
  assert.equal(sessionEquipment.managedLines(db, raised, { reservationId: id }).error, undefined);
  assert.deepEqual(raised.options, [{ optionId: robe, quantity: 5 }]);
});

test('rule 19 — the SAS « Planifier » commit stores the count of each block (or keeps the stored one when the block sends none) and its after-hook syncs the stay\'s line', () => {
  const { createSasStep } = require('../sasStep');
  const id = stay(60);
  extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 2, sessions: [{ date: day(61), start: '18:00', end: '19:00', equipment: 2 }, { date: day(62), start: '18:00', end: '19:00', equipment: 1 }] }], { source: 'shop', orderRef: 'order:4:1' });
  assert.equal(robeLine(id).quantity, 3);
  const { hook } = createSasStep({ db, scheduling: () => ({}), reservations: {} });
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
