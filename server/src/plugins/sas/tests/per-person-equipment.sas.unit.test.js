// specs/resources/per-person-equipment.md rules 19-20 — the equipment counts raised at the arrival SAS « Planifier » step are SOLD at arrival: an ordinary SAS-origin option row of the article,
// in the arrival recap and the arrival complement, beside the managed row the sessions move by delta; a later fiche save never bills them twice; the counts go down to the arrival floor only.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('../../hourly-resources/tests/outsideBookingFixture');
const extraSale = require('../../../domains/reservations/utils/extraSale');
const sasCommitHooks = require('../../../domains/reservations/utils/sasCommitHooks');
const reservationsModel = require('../../../domains/reservations/models/reservationsModel');
const sessionEquipment = require('../../../domains/reservations/utils/sessionEquipment');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

const { db } = fx;
db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9271, 'Bain', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9271, 'Camille', 'Bain')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9271, 'Standard', 100)").run();
const robe = fx.newOption({ title: 'Peignoir', price: 8, vatClass: 'options' });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, sessionMaxPeople: 6 });
db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 9271)').run(bath);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9271, ?)').run(robe);

const day = (n) => addDaysToIsoDate(todayIso(), n);
let next = 30;
// A stay of the bath with one session and `count` bathrobes on it, sold by the guest-app shop (the managed row follows).
function stayWithSession(count) {
  const startDate = day(next);
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime)
    VALUES (9271, 9271, ?, ?, 'direct', 2, 300, 300, 'reservation', '15:00')`).run(startDate, addDaysToIsoDate(startDate, 3)).lastInsertRowid);
  const sold = extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day(next + 1), start: '18:00', end: '19:00', equipment: count }] }], { source: 'shop', orderRef: `order:${next}:1` });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  next += 5;
  return { id, date: day(next - 4) };
}
const rows = (id) => db.prepare('SELECT quantity, totalPrice, inComplement, sasArrivalOrigin FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY lineId').all(id, robe);
const payloadOf = (date, equipment) => ({ blocks: [{ resourceId: bath, date, start: '18:00', end: '19:00', equipment }], resourceIds: [bath] });

// What the SAS controller does around the commit, in the same order (normaliseArrivalDraft → planArrivalSas → commitArrivalSas → after).
function commit(id, payload) {
  const reservation = reservationsModel.getByIdWithDetails(id);
  const prepared = sasCommitHooks.prepare({ reservation, pluginSteps: { resourceScheduling: payload } });
  assert.equal(prepared.refusal, undefined, JSON.stringify(prepared.refusal));
  const input = { complementItems: prepared.items, soldOptions: prepared.soldOptions };
  const plan = reservationsModel.planArrivalSas(id, input);
  reservationsModel.commitArrivalSas(id, { ...input, pluginWrites: prepared.writes });
  return { plan, refusal: sasCommitHooks.after(reservation) };
}

test('rule 20 — a count raised at the SAS from 0 to 2 is a SAS sale: « Peignoir » × 2 in the arrival recap and complement, the managed row untouched', () => {
  const { id, date } = stayWithSession(0);
  assert.deepEqual(rows(id), []);
  const { plan, refusal } = commit(id, payloadOf(date, 2));
  assert.equal(refusal, null);
  const line = plan.lines.find((l) => l.optionId === robe);
  assert.deepEqual([line.label, line.qty, line.billed], ['Peignoir', 2, 16], 'the recap line, with its price');
  assert.deepEqual(rows(id), [{ quantity: 2, totalPrice: 16, inComplement: 1, sasArrivalOrigin: 1 }], 'one SAS-origin row, routed to the arrival complement');
  assert.equal(sessionEquipment.storedTotal(db, id, robe), 2);
  assert.equal(sessionEquipment.managedByArticle(db, id).get(robe), 0);
});

test('rule 20 — a fiche save after the SAS does not bill the SAS units twice, and a session change then moves only the managed row', () => {
  const { id, date } = stayWithSession(1);
  commit(id, payloadOf(date, 3));
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin]), [[1, 0], [2, 1]], 'the managed unit and the two sold at arrival');
  assert.equal(extraSale.restateStay(id).status, 200);
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin]), [[1, 0], [2, 1]], 'a fiche save moves nothing: the SAS row keeps its marker, the managed row its unit');
  const row = db.prepare('SELECT lineId, sessions FROM reservation_resources WHERE reservationId = ?').get(id);
  db.prepare('UPDATE reservation_resources SET sessions = ? WHERE lineId = ?').run(JSON.stringify(JSON.parse(row.sessions).map((s) => ({ ...s, equipment: 4 }))), row.lineId);
  assert.equal(extraSale.restateStay(id, { equipmentBefore: new Map([[robe, 1]]) }).status, 200);
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin]), [[2, 0], [2, 1]], 'one more unit on the sessions: the managed row, never the SAS one');
});

test('rule 20 — lowering the counts at the SAS takes the sold units first, then the managed ones; below the arrival floor it is refused with the sentence of the sessions', () => {
  const { id, date } = stayWithSession(1);
  commit(id, payloadOf(date, 3));
  const lower = commit(id, payloadOf(date, 1));
  assert.equal(lower.refusal, null);
  assert.deepEqual(rows(id).map((r) => [r.quantity, r.sasArrivalOrigin]), [[1, 0]], 'the SAS row went, the managed unit stays');
  db.prepare('UPDATE reservations SET arrivalExtrasBaseline = ? WHERE id = ?').run(JSON.stringify({ [`opt:${robe}`]: 8 }), id);
  const hook = sasCommitHooks.liveHooks().find((h) => h.hook.step === 'resourceScheduling').hook;
  const verdict = hook.validate(reservationsModel.getByIdWithDetails(id), payloadOf(date, 0));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.body.error, 'Déjà vendu à l’arrivée : au moins 1 peignoir sur les séances.');
  assert.equal(hook.validate(reservationsModel.getByIdWithDetails(id), payloadOf(date, 2)).ok, true);
});
