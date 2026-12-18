// specs/sas/arrival-departure-sas.md rule 34 (2026-11-12, verification of the manual trial of 4.0.0) — reopening a check-in whose
// complement it collected and walking through with the same answers must not bill the sale a second time: only what a sale
// bills BEYOND what the collected complement holds for its key rides the end-of-stay complement.
const test = require('node:test');
const assert = require('node:assert/strict');
const { create: createReservationsModel } = require('../domains/reservations/models/reservationsModel');
const { testDb, insertRow, property, option, reservation: seedReservation } = require('./testDb');

function makeDb() {
  const db = testDb();
  property(db, { id: 7, defaultCautionAmount: 500, maxGuests: 6 });
  // date-literal-ok: stay days of the fixture, nothing compares them with today
  const STAY_DAYS = ['2026-08-18', '2026-08-21'];
  seedReservation(db, { id: 1, propertyId: 7, startDate: STAY_DAYS[0], endDate: STAY_DAYS[1], checkInTime: '15:00', checkOutTime: '10:00', adults: 2, teens: 1, babies: 1, complementAmount: 30 });
  // date-literal-ok: stay days of the fixture, nothing compares them with today
  for (const date of ['2026-08-18', '2026-08-19', '2026-08-20']) {
    insertRow(db, 'reservation_nights', { reservationId: 1, date });
  }
  const insertOption = (id, title, description, autoOptionType, price, priceType, category, showsPlanningCard, cardRepeat, planningCardTimes) => option(db, {
    id, title, description, autoOptionType, price, priceType, category, showsPlanningCard, cardRepeat, planningCardTimes,
  });
  insertOption(6, 'Petit déjeuner', '', 'breakfast', 8, 'per_person_per_night', 'Restauration', 1, 'once_per_day', '["09:00"]');
  insertOption(16, 'Le repas des trappeurs', 'Repas', null, 25, 'per_person_per_night', 'Restauration', 1, 'multiple_per_day', '["12:00","19:30"]');
  insertOption(27, 'Planche S', 'Apéro', null, 17, 'per_stay', 'Restauration', 0, 'once', '[]');
  for (const optionId of [6, 16, 27]) insertRow(db, 'property_options', { propertyId: 7, optionId });
  return db;
}


// date-literal-ok: stay days of the fixture, nothing compares them with today
const MORNINGS = (n) => ['2026-08-19', '2026-08-20', '2026-08-21'].slice(0, n).map((date) => ({ date, time: '09:00' }));
const sale = (n) => ({ soldOptions: [{ optionId: 6, occurrences: MORNINGS(n) }] });
const eos = (db) => db.prepare('SELECT endOfStayComplementAmount AS a, endOfStayComplementDetail AS d, complementAmount AS c, arrivalExtrasBaseline AS b FROM reservations WHERE id = 1').get();

// The check-in sells 2 mornings (48 €) while its complement is open, then collects it (complement 78 €).
function collectedSale() {
  const db = makeDb();
  const model = createReservationsModel(db);
  model.commitArrivalSas(1, sale(2));
  db.prepare('UPDATE reservations SET complementPaid = 1 WHERE id = 1').run();
  return { db, model };
}

test('the same sale sent again on a reopened check-in bills nothing more, and the recap announces no supplement', () => {
  const { db, model } = collectedSale();
  assert.equal(model.planArrivalSas(1, sale(2), { withExistingLines: false }).supplementOutsideComplement, 0);
  model.commitArrivalSas(1, sale(2));
  const r = eos(db);
  assert.equal(r.a, 0);
  assert.equal(r.c, 78, 'the collected complement is untouched');
  assert.ok(JSON.parse(r.b)['opt:6'] !== undefined, 'a covered key stays in the arrival baseline');
});

test('a quantity raised on the re-run bills only the difference', () => {
  const { db, model } = collectedSale();
  assert.equal(model.planArrivalSas(1, sale(3), { withExistingLines: false }).supplementOutsideComplement, 24);
  model.commitArrivalSas(1, sale(3));
  assert.equal(eos(db).a, 24);
  model.commitArrivalSas(1, sale(3));
  assert.equal(eos(db).a, 24, 'a third pass with the same answers moves nothing');
});

test('a quantity lowered on the re-run writes nothing negative: the collected money stays collected', () => {
  const { db, model } = collectedSale();
  model.commitArrivalSas(1, sale(1));
  const r = eos(db);
  assert.equal(r.a, 0);
  assert.equal(r.c, 78);
  assert.equal(model.planArrivalSas(1, sale(1), { withExistingLines: false }).supplementOutsideComplement, 0);
});

test('a new key on the re-run is billed in full, beside the covered one', () => {
  const { db, model } = collectedSale();
  const both = { soldOptions: [{ optionId: 6, occurrences: MORNINGS(2) }, { optionId: 27, units: 1 }] };
  model.commitArrivalSas(1, both);
  const r = eos(db);
  assert.equal(r.a, 17);
  assert.deepEqual(JSON.parse(r.d).map((l) => l.label), ['Planche S']);
});

// Rule 35 — what the recap announces is exactly what the commit adds to the end-of-stay complement, for sales, ménage / linge
// de toilette and custom items alike.
const supplement = (model, input) => model.planArrivalSas(1, input, { withExistingLines: false }).supplementOutsideComplement;

test('rule 35 — a raised sale is announced once: the unchanged run after it announces nothing', () => {
  const { db, model } = collectedSale();
  assert.equal(supplement(model, sale(3)), 24);
  model.commitArrivalSas(1, sale(3));
  assert.equal(supplement(model, sale(3)), 0, 'already routed to the end-of-stay complement');
  model.commitArrivalSas(1, sale(3));
  assert.equal(eos(db).a, 24);
});

test('rule 35 — a custom item collected with the complement and sent again is announced as nothing and billed as nothing', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const input = { ...sale(2), complementItems: [{ label: 'Taie d\'oreiller', amount: 12 }] };
  model.commitArrivalSas(1, input);
  db.prepare('UPDATE reservations SET complementPaid = 1 WHERE id = 1').run();
  assert.equal(supplement(model, input), 0);
  model.commitArrivalSas(1, input);
  assert.equal(eos(db).a, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_custom_options WHERE reservationId = 1').get().n, 1);
});

test('rule 35 — a custom item added on a collected complement is written and billed at check-out: announced = recorded', () => {
  const { db, model } = collectedSale();
  const input = { ...sale(2), complementItems: [{ label: 'Taie d\'oreiller', amount: 12 }] };
  assert.equal(supplement(model, input), 12);
  model.commitArrivalSas(1, input);
  assert.equal(eos(db).a, 12);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_custom_options WHERE reservationId = 1').get().n, 1);
  assert.equal(supplement(model, input), 0, 'sent again: nothing more');
  model.commitArrivalSas(1, { ...sale(2), complementItems: [] });
  assert.equal(eos(db).a, 0, 'dropped on a re-run: its money goes back out');
});

test('rule 35 — a custom item raised on the re-run bills only the difference', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  model.commitArrivalSas(1, { ...sale(2), complementItems: [{ label: 'Taie', amount: 12 }] });
  db.prepare('UPDATE reservations SET complementPaid = 1 WHERE id = 1').run();
  const raised = { ...sale(2), complementItems: [{ label: 'Taie', amount: 20 }] };
  assert.equal(supplement(model, raised), 8);
  model.commitArrivalSas(1, raised);
  assert.equal(eos(db).a, 8);
  assert.equal(supplement(model, raised), 0);
});

// Rule 34-35, verification of e9ff3569 — the hold is what the collected complement's entry says it holds, not the row as a re-run left
// it: a sale lowered (or dropped) then put back is never billed a second time.
function collectedSaleWithEntry() {
  const { db, model } = collectedSale();
  const c = Math.round(eos(db).c * 100);
  db.prepare('UPDATE reservations SET complementPaidSplit = ? WHERE id = 1').run(JSON.stringify({
    taxCents: 0, accommodationCents: 0, optionsCents: c, resourcesCents: 0,
    lines: [{ key: 'opt:6', label: 'Petit déjeuner', bucket: 'options', cents: 4800 }],
  }));
  return { db, model };
}

test('rule 34 — a sale lowered then put back on a collected complement bills nothing: the entry still holds it', () => {
  const { db, model } = collectedSaleWithEntry();
  model.commitArrivalSas(1, sale(1));
  assert.equal(eos(db).a, 0);
  assert.equal(model.planArrivalSas(1, sale(2), { withExistingLines: false }).supplementOutsideComplement, 0);
  model.commitArrivalSas(1, sale(2));
  assert.equal(eos(db).a, 0, 'the 2 mornings were collected with the complement');
});

test('rule 34 — a sale dropped then put back raised bills only beyond what the entry holds', () => {
  const { db, model } = collectedSaleWithEntry();
  model.commitArrivalSas(1, { soldOptions: [] });
  model.commitArrivalSas(1, sale(3));
  assert.equal(eos(db).a, 24);
});

// Rule 36, verification of 4f93c0e8 — an end-of-stay complement collected BY THE DEPARTURE SAS is frozen too: a reopened check-in
// may neither route new money into it (billed nowhere) nor take a routed line out of it (finalPrice below what was collected).
test('rule 36 — an end of stay collected at the departure SAS refuses growth and shrink from a reopened check-in', () => {
  const { db, model } = collectedSale();
  model.commitArrivalSas(1, sale(3));
  db.prepare('UPDATE reservations SET endOfStayComplementPaid = 1, endOfStayComplementPaidAtDeparture = 1 WHERE id = 1').run();
  const grow = model.planArrivalSas(1, { soldOptions: [{ optionId: 6, occurrences: MORNINGS(3) }, { optionId: 27, units: 1 }] }, { withExistingLines: false });
  assert.equal(grow.saleRaisesCollectedEndOfStay, true);
  assert.equal(model.planArrivalSas(1, sale(2), { withExistingLines: false }).removesFromCollectedEndOfStay, true);
  assert.equal(model.planArrivalSas(1, sale(3), { withExistingLines: false }).removesFromCollectedEndOfStay, false, 'the same answers pass');
});
