// specs/linen/bathrobe-stay-option.md §10 « A stored count nobody changed is kept as stored » (M1) — a repricing (an unrelated edit, the arrival SAS) never clamps, floors or
// raises a stored bathrobe row; only a newly typed count is bounded. And the article switched to « Peignoir » after rows were sold: row and complement agree.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources', 'linen'])) return;

const fx = require('../plugins/hourly-resources/tests/outsideBookingFixture');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const controller = require('../domains/reservations/controllers/reservationsController');
const model = require('../domains/reservations/models/reservationsModel');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');

const { db } = fx;
db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled, basePriceIncludedGuests) VALUES (9292, 'Gite', 5, 0, 5)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9292, 'A', 'B')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9292, 'S', 100)").run();
const robe = fx.newOption({ title: 'Peignoir', price: 10, vatClass: 'options' });
db.prepare("UPDATE options SET countsAsBathrobe = 1, autoOptionType = 'bathrobe', priceType = 'per_stay' WHERE id = ?").run(robe);
const other = fx.newOption({ title: 'Autre', price: 7, vatClass: 'options' });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, sessionMaxPeople: 12 });
db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 9292)').run(bath);
for (const optionId of [robe, other]) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9292, ?)').run(optionId);

let week = 0;
const dayOf = (offset) => new Date(Date.UTC(2097, 0, 1 + offset)).toISOString().slice(0, 10);
function stay({ row, eq = 0, follows = 0, article = robe }) {
  const first = 7 * week++;
  const id = Number(db.prepare("INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, platform, totalPrice, finalPrice, kind, checkInTime, checkOutTime) VALUES (9292, 9292, ?, ?, 2, 'direct', 300, 300, 'reservation', '15:00', '10:00')")
    .run(dayOf(first), dayOf(first + 3)).lastInsertRowid);
  db.prepare("INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, countFollowsParty) VALUES (?, ?, ?, 10, ?, 'per_stay', ?, 0, ?)")
    .run(id, article, row, row, row * 10, follows);
  db.prepare("INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, sessions) VALUES (?, ?, 1, 10, 1, 'per_hour', 10, ?)")
    .run(id, bath, JSON.stringify([{ date: dayOf(first + 1), start: '18:00', end: '19:00', equipment: eq }]));
  return id;
}
const rowsOf = (id) => db.prepare('SELECT optionId, quantity, totalPrice FROM reservation_options WHERE reservationId = ? ORDER BY optionId').all(id).map((r) => ({ ...r }));
const robeOf = (id) => rowsOf(id).find((r) => r.optionId === robe);
const moneyOf = (id) => db.prepare('SELECT totalPrice, finalPrice FROM reservations WHERE id = ?').get(id);

// The operator adds an unrelated option; the bathrobe line goes back as hydrated, with no change of its own.
function addUnrelated(id, over = {}) {
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceTypedCounts: true, unlockPast: true, ...over };
  body.options = [...body.options, { optionId: other, quantity: 1 }];
  const out = controller.performUpdate(String(id), body, {});
  assert.equal(out.status, 200, JSON.stringify(out.body || out));
}

for (const c of [
  { name: '8 units on a capacity of 5', row: 8, eq: 0, want: 8 },
  { name: '1 unit under 3 units of the sessions', row: 1, eq: 3, want: 1 },
  { name: '4 units, inside the bounds (control)', row: 4, eq: 0, want: 4 },
  { name: '1.5 units, a decimal stored before the count was whole', row: 1.5, eq: 0, want: 1.5 },
  { name: '7 units = 3 of the sessions + a stay part of 4', row: 7, eq: 3, want: 7 },
]) {
  test(`an unrelated edit keeps the stored row as stored — ${c.name}`, () => {
    const id = stay(c);
    addUnrelated(id);
    assert.equal(robeOf(id).quantity, c.want);
    assert.equal(robeOf(id).totalPrice, c.want * 10);
    const { finalPrice } = moneyOf(id);
    const sum = rowsOf(id).reduce((n, r) => n + r.totalPrice, 0) + db.prepare('SELECT COALESCE(SUM(totalPrice), 0) AS sum FROM reservation_resources WHERE reservationId = ?').get(id).sum;
    assert.equal(finalPrice, 300 + sum, 'the row and the stay total agree');
  });
}

test('a changed party does not touch a typed stored row either (it is only flagged)', () => {
  const id = stay({ row: 8, eq: 0 });
  addUnrelated(id, { adults: 3 });
  assert.equal(robeOf(id).quantity, 8);
});

test('only a newly typed count is bounded: 8 stored on a capacity of 5, the operator types 9 -> 5', () => {
  const id = stay({ row: 8, eq: 0 });
  const quote = calculateReservationQuote({
    db, bookingId: id, propertyId: 9292, startDate: dayOf(0), endDate: dayOf(3), adults: 2, children: 0, teens: 0, babies: 0, platform: 'direct',
    selectedOptions: [{ optionId: robe, quantity: 9, countFollowsParty: 0 }], selectedResources: [],
  });
  assert.equal(quote.optionLines.find((l) => l.optionId === robe).quantity, 5);
});

test('the arrival SAS with nothing answered leaves a stored row and the complement as they are', () => {
  for (const [row, eq] of [[8, 0], [1, 3], [3, 3]]) {
    const id = stay({ row, eq });
    db.prepare('UPDATE reservation_options SET inComplement = 1 WHERE reservationId = ?').run(id);
    db.prepare('UPDATE reservations SET complementAmount = ? WHERE id = ?').run(row * 10, id);
    const before = rowsOf(id);
    const plan = model.planArrivalSas(id, {});
    assert.equal(plan.engineAfter, row * 10, `the plan keeps the complement (${row} units, ${eq} of the sessions)`);
    model.commitArrivalSas(id, { complementItems: [] });
    assert.deepEqual(rowsOf(id), before, 'the row is as it was');
    assert.equal(db.prepare('SELECT complementAmount FROM reservations WHERE id = ?').get(id).complementAmount, row * 10);
  }
});

test('an article switched to « Peignoir » after rows were sold: an unrelated option later, row and complement agree', () => {
  const late = fx.newOption({ title: 'Peignoir tardif', price: 10, vatClass: 'options' });
  db.prepare("UPDATE options SET priceType = 'per_stay' WHERE id = ?").run(late);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9292, ?)').run(late);
  const id = stay({ row: 8, eq: 0, article: late });
  db.prepare('UPDATE reservation_options SET inComplement = 1 WHERE reservationId = ?').run(id);
  db.prepare("UPDATE options SET countsAsBathrobe = 1, autoOptionType = 'bathrobe' WHERE id = ?").run(late);
  db.prepare("UPDATE options SET countsAsBathrobe = 0, autoOptionType = NULL WHERE id = ?").run(robe);
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceTypedCounts: true, unlockPast: true };
  body.options = [...body.options, { optionId: other, quantity: 1 }];
  const out = controller.performUpdate(String(id), body, {});
  assert.equal(out.status, 200, JSON.stringify(out.body || out));
  const row = rowsOf(id).find((r) => r.optionId === late);
  assert.equal(row.quantity, 8, 'the stored count stays');
  const stayRow = db.prepare('SELECT complementAmount, finalPrice, totalPrice FROM reservations WHERE id = ?').get(id);
  const inComplement = db.prepare('SELECT COALESCE(SUM(totalPrice), 0) AS sum FROM reservation_options WHERE reservationId = ? AND inComplement = 1').get(id).sum;
  assert.equal(stayRow.complementAmount, inComplement, 'the complement is the sum of the rows routed to it');
  assert.equal(row.totalPrice, 80);
  db.prepare("UPDATE options SET countsAsBathrobe = 1, autoOptionType = 'bathrobe' WHERE id = ?").run(robe);
  db.prepare("UPDATE options SET countsAsBathrobe = 0, autoOptionType = NULL WHERE id = ?").run(late);
});
