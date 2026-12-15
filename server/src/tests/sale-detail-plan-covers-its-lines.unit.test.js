// specs/pricing/pricing-components.md rule 126 (loop r3 prod-data-r3-3) — « Complément d’arrivée » lists only what the arrival bucket collects
// beyond the lines it is made of AND beyond the plan lines the plan bucket does not cover: a plan bucket short of its lines (an earlier
// decimal correction) means the difference is collected at the arrival, so the detail never lists more than the stay costs.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const extraSale = require('../domains/reservations/utils/extraSale');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9411, 'Plan', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9411, 'Camille', 'Plan')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9411, 'Standard', 100)").run();

function stay({ finalPrice, balance, complement }) {
  const startDate = addDaysToIsoDate(todayIso(), 30);
  const endDate = addDaysToIsoDate(startDate, 4);
  return Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, balanceAmount, complementAmount, kind, checkInTime, balanceDueDate)
    VALUES (9411, 9411, ?, ?, 'direct', 2, ?, ?, ?, ?, 'reservation', '15:00', ?)`).run(startDate, endDate, finalPrice, finalPrice, balance, complement, startDate).lastInsertRowid);
}

test('prod-data-r3-3: a plan bucket short of its lines moves the difference to the arrival, no extra line', () => {
  const id = stay({ finalPrice: 1792.6, balance: 1732.2, complement: 60.4 });
  const detail = extraSale.saleDetailOf(id);
  assert.equal(detail.lines.some((line) => line.key === 'arrivalAdjustment'), false);
  assert.equal(detail.lines.reduce((sum, line) => sum + line.totalCents, 0), 179260);
});

test('prod-data-r3-3: an arrival complement above its lines on a covered plan still lists the adjustment', () => {
  const id = stay({ finalPrice: 400, balance: 400, complement: 60 });
  const detail = extraSale.saleDetailOf(id);
  const adjustment = detail.lines.find((line) => line.key === 'arrivalAdjustment');
  assert.equal(adjustment && adjustment.totalCents, 6000);
});
