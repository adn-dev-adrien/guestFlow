// specs/linen/bathrobe-stay-option.md §10 « The preview is the save » (H1) — the fiche sends the stay part (`stayCount`) beside the row's quantity; the server adds the sessions' units
// on the quote AND on the save, and a quantity the fiche echoed from a quote is never moved twice. The quote, a repeated quote and the save (with or without a quote) agree.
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
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');

const { db } = fx;
db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled, basePriceIncludedGuests) VALUES (9291, 'Gite', 5, 0, 5)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9291, 'A', 'B')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9291, 'S', 100)").run();
const robe = fx.newOption({ title: 'Peignoir', price: 10, vatClass: 'options' });
db.prepare("UPDATE options SET countsAsBathrobe = 1, autoOptionType = 'bathrobe', priceType = 'per_stay' WHERE id = ?").run(robe);
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, sessionMaxPeople: 12 });
db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 9291)').run(bath);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9291, ?)').run(robe);

let week = 0;
const dayOf = (offset) => new Date(Date.UTC(2097, 0, 1 + offset)).toISOString().slice(0, 10);
function stay({ row = null, follows = 0, eq = 0 }) {
  const first = 7 * week++;
  const startDate = dayOf(first);
  const endDate = dayOf(first + 3);
  const date = dayOf(first + 1);
  const id = Number(db.prepare("INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, platform, totalPrice, finalPrice, kind, checkInTime, checkOutTime) VALUES (9291, 9291, ?, ?, 2, 'direct', 300, 300, 'reservation', '15:00', '10:00')")
    .run(startDate, endDate).lastInsertRowid);
  if (row) {
    db.prepare("INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, countFollowsParty) VALUES (?, ?, ?, 10, ?, 'per_stay', ?, 0, ?)")
      .run(id, robe, row, row, row * 10, follows);
  }
  db.prepare("INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, sessions) VALUES (?, ?, 1, 10, 1, 'per_hour', 10, ?)")
    .run(id, bath, JSON.stringify([{ date, start: '18:00', end: '19:00', equipment: eq }]));
  return { id, date, startDate, endDate };
}
const rowsOf = (id) => db.prepare('SELECT quantity, totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = ?').all(id, robe).map((r) => ({ ...r }));
const sessionsOf = (date, eq) => [{ resourceId: bath, quantity: 1, sessions: [{ date, start: '18:00', end: '19:00', equipment: eq }] }];

// What the fiche sends: the stored line (hydrated), then the quote's echo of it (quantity + stayCount).
const hydrated = (rowQty, follows) => (rowQty ? [{ optionId: robe, quantity: rowQty, countFollowsParty: follows }] : []);
const echoOf = (quote) => quote.optionLines.filter((l) => l.optionId === robe)
  .map((l) => ({ optionId: robe, quantity: l.quantity, countFollowsParty: l.countFollowsParty, stayCount: l.stayCount }));
const quoteOf = (s, options, resources) => calculateReservationQuote({
  db, bookingId: s.id, propertyId: 9291, startDate: s.startDate, endDate: s.endDate, adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: options, selectedResources: resources, platform: 'direct',
});
const quantityOf = (quote) => (quote.optionLines.find((l) => l.optionId === robe) || { quantity: 0 }).quantity;
function save(s, options, resources) {
  const body = { ...toUpdateBody(model.getByIdWithDetails(s.id)), forceTypedCounts: true, unlockPast: true, options, resources };
  const out = controller.performUpdate(String(s.id), body, {});
  assert.equal(out.status, 200, JSON.stringify(out.body || out));
  return rowsOf(s.id).reduce((n, r) => n + r.quantity, 0);
}

const cases = [
  { name: 'session-only row, session 2 -> 3', row: 2, eq: 2, next: 3, want: 3 },
  { name: 'session-only row, session 3 -> 1 (lowered)', row: 3, eq: 3, next: 1, want: 1 },
  { name: 'typed stay 4, no session, a session of 3 added', row: 4, eq: 0, next: 3, want: 7 },
  { name: 'typed stay 2 + session 2, session 2 -> 3', row: 4, eq: 2, next: 3, want: 5 },
  { name: 'no row, a session of 3 added', row: 0, eq: 0, next: 3, want: 3 },
  { name: 'typed stay 2 + session 3, the session removed (count 0)', row: 5, eq: 3, next: 0, want: 2 },
  { name: 'typed stay 2 + session 3, the resource removed', row: 5, eq: 3, next: null, want: 2 },
  { name: 'session-only row, the resource removed', row: 3, eq: 3, next: null, want: 0 },
  { name: 'followed stay (2 adults), a session of 3 added', row: 2, follows: 1, eq: 0, next: 3, want: 5 },
  { name: 'followed stay + session 2, session 2 -> 3', row: 4, follows: 1, eq: 2, next: 3, want: 5 },
  { name: 'followed stay + session 3, session lowered to 1', row: 5, follows: 1, eq: 3, next: 1, want: 3 },
];

for (const c of cases) {
  test(`quote = repeated quote = save with or without a quote — ${c.name}`, () => {
    const follows = c.follows || 0;
    const resourcesOf = (s) => (c.next === null ? [] : sessionsOf(s.date, c.next));

    const withQuote = stay({ row: c.row, follows, eq: c.eq });
    const first = quoteOf(withQuote, hydrated(c.row, follows), resourcesOf(withQuote));
    assert.equal(quantityOf(first), c.want, 'the first quote');
    const second = quoteOf(withQuote, echoOf(first), resourcesOf(withQuote));
    assert.equal(quantityOf(second), c.want, 'a second quote on the echo');
    const third = quoteOf(withQuote, echoOf(second), resourcesOf(withQuote));
    assert.equal(quantityOf(third), c.want, 'a third quote on the echo');
    assert.equal(save(withQuote, echoOf(third), resourcesOf(withQuote)), c.want, 'the save made on the echo');

    const withoutQuote = stay({ row: c.row, follows, eq: c.eq });
    assert.equal(save(withoutQuote, hydrated(c.row, follows), resourcesOf(withoutQuote)), c.want, 'the save made without a quote');
  });
}

test('a new reservation: the typed stay part and the session units are added once, by the quote and by the save', () => {
  const day = (n) => addDaysToIsoDate(todayIso(), 180 + n);
  const dates = { startDate: day(0), endDate: day(3) };
  const resources = sessionsOf(day(1), 3);
  const line = { optionId: robe, quantity: 2, countFollowsParty: 0, stayCount: 2 };
  const quote = calculateReservationQuote({ db, propertyId: 9291, ...dates, adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [line], selectedResources: resources, platform: 'direct' });
  assert.equal(quantityOf(quote), 5, 'a devis or a new fiche: 2 typed + 3 of the sessions');
  const again = calculateReservationQuote({ db, propertyId: 9291, ...dates, adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: echoOf(quote), selectedResources: resources, platform: 'direct' });
  assert.equal(quantityOf(again), 5, 'repeated quote');

  const created = (options, shift) => {
    const stayDates = { startDate: day(shift), endDate: day(3 + shift) };
    const stayResources = sessionsOf(day(1 + shift), 3);
    let out = null;
    const res = { status(code) { this.code = code; return this; }, json(body) { out = { code: this.code || 200, body }; return this; } };
    controller.create({ body: { propertyId: 9291, clientId: 9291, ...stayDates, adults: 2, children: 0, teens: 0, babies: 0, checkInTime: '15:00', checkOutTime: '10:00', singleBeds: 0, doubleBeds: 0, babyBeds: 0, platform: 'direct', forceTypedCounts: true, options, resources: stayResources }, user: {} }, res);
    assert.ok(out && out.code < 300, JSON.stringify(out));
    return rowsOf(out.body.id).reduce((n, r) => n + r.quantity, 0);
  };
  assert.equal(created(echoOf(quote), 0), 5, 'created from the quote echo');
  assert.equal(created([{ optionId: robe, quantity: 2, countFollowsParty: 0 }], 3), 5, 'created without a quote');
});
