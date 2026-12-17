// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rules 22, 39 and specs/resources/hourly-extra-hour-rates.md rules 3, 8, 10 (loop r2 R2-2) — the evening supplement the arrival SAS
// and the guest app owe adds up with the engine's price of the same hours: whatever the following-hours rates and the free minutes, line + supplement = the sessions priced on the fiche,
// the line carrying its own evening is never billed again, and the offered minutes' evening is owed once (specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 37).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { DDL } = require('./hourlySchedulingFixture');
const { createScheduler } = require('../scheduler');
const { createHourlyContributor } = require('../pricing');
const { priceSessions } = require('../hourlyPricing');
const schedulingModel = require('../schedulingModel');
const { rateGridOf } = require('../bookingPricing');
const { shimReadViews } = require('../../../tests/readViewsFixture');

const DAY = '2099-07-13';
const PRICES = { price: 30, next: 20, evening: 50, nextEvening: 40 };

function seed(free) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(DDL);
  db.exec('ALTER TABLE resources ADD COLUMN hourlyNextDayRate REAL; ALTER TABLE resources ADD COLUMN hourlyNextEveningRate REAL;');
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'La Granja')").run();
  db.prepare(`INSERT INTO resources (id, name, price, turnoverMinutes, minimumUsageMinutes, slotDuration, openTime, closeTime, hourlyEveningStart,
    hourlyEveningRate, hourlyNextDayRate, hourlyNextEveningRate, heatUpMinutes, heatRetentionMinutes, quantity, priceType, showsPlanningCard)
    VALUES (1, 'Bain nordique', ?, 0, 60, 60, '11:00', '22:00', '20:00', ?, ?, ?, 0, 0, 1, 'per_hour', 1)`).run(PRICES.price, PRICES.evening, PRICES.next, PRICES.nextEvening);
  db.prepare('INSERT INTO property_resource_prices (propertyId, resourceId, price, freeMinutes) VALUES (1, 1, ?, ?)').run(PRICES.price, free);
  db.prepare(`INSERT INTO reservations (id, propertyId, startDate, endDate, checkInTime, checkOutTime) VALUES (500, 1, '${DAY}', '2099-07-15', '16:00', '10:00')`).run();
  return db;
}

const resourceOf = (free) => ({
  priceType: 'per_hour', showsPlanningCard: 1, price: PRICES.price, hourlyNextDayRate: PRICES.next, hourlyEveningRate: PRICES.evening, hourlyNextEveningRate: PRICES.nextEvening,
  hourlyEveningStart: '20:00', slotDuration: 60, openTime: '11:00', closeTime: '22:00', minimumUsageMinutes: 60, freeMinutes: free,
});
const clock = (hour) => `${String(hour).padStart(2, '0')}:00`;

// The same hours priced on the fiche: the engine's full price of the sessions, the offered minutes' evening included.
const fullPrice = (resource, sessions, free) => priceSessions(sessions, {
  ...rateGridOf(resource, { external: false }), eveningStart: resource.hourlyEveningStart, slotMinutes: 60, openTime: '11:00', closeTime: '22:00', minMinutes: 60,
}, free).totalPrice;

function storeLine(db, line, sessions) {
  db.prepare(`INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, sessions)
    VALUES (500, 1, ?, ?, ?, 'per_hour', ?, 0, ?)`).run(line.quantity, line.unitPrice, line.billedUnits, line.totalPrice, sessions.length ? JSON.stringify(sessions) : null);
}
const owedBy = (db) => schedulingModel.create(db).storedSupplements({ id: 500, propertyId: 1 }).reduce((sum, s) => sum + s.amount, 0);

const CASES = [];
[17, 18, 19, 20, 21].forEach((start) => [1, 2, 3].forEach((hours) => { if (start + hours <= 22) [0, 60].forEach((free) => CASES.push({ start, hours, free })); }));

for (const { start, hours, free } of CASES) {
  const label = `${clock(start)}-${clock(start + hours)}, free ${free} min`;
  const sessions = [{ date: DAY, start: clock(start), end: clock(start + hours) }];

  test(`R2-2 — placed on the fiche: line + SAS supplement = the sessions priced once (${label})`, () => {
    const resource = resourceOf(free);
    const line = createHourlyContributor().priceLine({ resource, selected: { sessions }, sold: false });
    const db = seed(free);
    storeLine(db, line, sessions);
    assert.equal(Math.round((line.totalPrice + owedBy(db)) * 100) / 100, fullPrice(resource, sessions, free));
  });

  test(`R2-2 — sold unplaced, then placed in the SAS: line + supplement = the same sessions priced on the fiche (${label})`, () => {
    const resource = resourceOf(free);
    const line = createHourlyContributor().priceLine({ resource, selected: { quantity: hours }, sold: false });
    const db = seed(free);
    storeLine(db, line, sessions);
    assert.equal(Math.round((line.totalPrice + owedBy(db)) * 100) / 100, fullPrice(resource, sessions, free));
  });
}

test('R2-2 — an app order whose line is priced from its sessions owes no evening again', () => {
  const scheduler = createScheduler(seed(0));
  const resource = resourceOf(0);
  [[19, 2], [19, 3], [20, 2], [18, 4]].forEach(([start, hours]) => {
    const sessions = [{ date: DAY, start: clock(start), end: clock(start + hours) }];
    const amount = createHourlyContributor().priceLine({ resource, selected: { sessions }, sold: false }).totalPrice;
    const owed = scheduler.orderSupplement({ resourceId: 1, propertyId: 1, sessions, lineGain: { amount, hours } });
    assert.equal(owed, 0, `${clock(start)}-${clock(start + hours)}`);
    assert.equal(scheduler.orderSupplement({
      resourceId: 1, propertyId: 1, sessions, lineGain: { amount, hours }, split: { placed: [], rest: sessions, rankAfterMinutes: 0, freeLeftMinutes: 0, freeUsedMinutes: 0 },
    }), 0);
  });
});

test('R2-2 — an order owes the evening of the offered hour placed in the evening, and of the held hours, but not of its own line', () => {
  const scheduler = createScheduler(seed(60));
  const evening = [{ date: DAY, start: '20:00', end: '21:00' }];
  assert.equal(scheduler.orderSupplement({
    resourceId: 1, propertyId: 1, sessions: evening, lineGain: {}, split: { placed: [], rest: evening, rankAfterMinutes: 0, freeLeftMinutes: 60, freeUsedMinutes: 0 },
  }), 20, 'the offered hour in the evening: 50 − 30');
  const held = [{ date: DAY, start: '20:00', end: '21:00' }];
  assert.equal(scheduler.orderSupplement({
    resourceId: 1, propertyId: 1, sessions: held, lineGain: {}, split: { placed: held, rest: [], rankAfterMinutes: 0, freeLeftMinutes: 0, freeUsedMinutes: 0 },
  }), 20, 'an hour the stay holds, placed in the evening');
});
