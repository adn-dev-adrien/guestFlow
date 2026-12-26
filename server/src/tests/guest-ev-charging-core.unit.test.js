// specs/guest-app/guest-app-ev-charging.md rules 4, 15 — the EV charge against the real core: the stays the socket can bill (not over), and the state of a charge's own line
// (due, paid, offered, deleted), read from the core's sale detail, never from a label.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const extraSale = require('../domains/reservations/utils/extraSale');
const createStaysModel = require('../plugins/guest-app/models/staysModel');
const createEvChargesModel = require('../plugins/guest-app/models/evChargesModel');
const { coreLineStates } = require('../plugins/guest-app');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9611, 'Recharge', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9611, 'Jean', 'Martin')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9611, 'Standard', 100)").run();

const stay = (fromDay, toDay) => {
  const startDate = addDaysToIsoDate(todayIso(), fromDay);
  const endDate = addDaysToIsoDate(todayIso(), toDay);
  return Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime, balanceDueDate, arrivalSasDoneAt)
    VALUES (9611, 9611, ?, ?, 'direct', 2, 400, 400, 'reservation', '15:00', ?, datetime('now'))`).run(startDate, endDate, startDate).lastInsertRowid);
};

const chargeLine = (id, n) => {
  extraSale.sell(id, [{
    articleRef: 'custom', label: `Recharge véhicule électrique · ${n} kWh × 0,35 €`, amount: 8.19, quantity: 1, fulfilmentRef: `ev-charge:${n}`,
  }], { source: 'shop' });
  return db.prepare('SELECT lineId FROM read_reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ?').get(id, `ev-charge:${n}`).lineId;
};

test('rule 4 — a stay already over (endDate before today) is no longer a candidate, a stay ending today or later is', () => {
  const over = stay(-6, -1);
  const lastDay = stay(-3, 0);
  const ongoing = stay(-1, 3);
  const notBegun = stay(1, 4);
  const ids = createStaysModel(db).inResidence(todayIso()).map((s) => s.id);
  assert.ok(!ids.includes(over), 'gone without a departure SAS');
  assert.ok(!ids.includes(notBegun));
  assert.ok(ids.includes(lastDay) && ids.includes(ongoing));
});

test('rule 15 — the state of a charge’s line is the line’s own: due, then paid, offered, and gone when deleted', () => {
  const id = stay(-1, 3);
  const lineId = chargeLine(id, 21);
  const other = chargeLine(id, 22);
  const states = () => coreLineStates(id);
  assert.equal(states().get(lineId), 'due');
  const offer = extraSale.changeLine(id, `custom:${other}`, { offered: true });
  assert.equal(offer.status, 200);
  assert.equal(states().get(other), 'offered');
  assert.equal(states().get(lineId), 'due', 'a sibling line does not move it');
  db.prepare('UPDATE reservations SET endOfStayComplementPaid = 1 WHERE id = ?').run(id);
  assert.equal(states().get(lineId), 'paid');
});

test('rule 15 — a deleted line is absent from the states', () => {
  const id = stay(-1, 3);
  const lineId = chargeLine(id, 31);
  const removed = extraSale.removeLine(id, `custom:${lineId}`);
  assert.equal(removed.status, 200);
  assert.equal(coreLineStates(id).has(lineId), false);
});

test('a charge’s line is found again by the newest row of its seller’s key', () => {
  const id = stay(-1, 3);
  const first = chargeLine(id, 41);
  const model = createEvChargesModel(db);
  assert.equal(model.lineOf(id, 41).lineId, first);
  db.prepare("INSERT INTO reservation_custom_options (reservationId, description, amount, fulfilmentRef) VALUES (?, 'Recharge doublon', 1, 'ev-charge:41')").run(id);
  const newest = db.prepare('SELECT lineId FROM read_reservation_custom_options WHERE reservationId = ? ORDER BY id DESC LIMIT 1').get(id).lineId;
  assert.equal(model.lineOf(id, 41).lineId, newest);
});
