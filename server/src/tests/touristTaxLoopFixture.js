// Fixture of the tourist-tax round-3 suites (loop 2): the money ledger fixture plus a percentage property
// (5 % + 10 % department, 300 € a night, 2 guests included, 20 € per extra guest and night), the same stays the
// auditor probed. Requires `process.env.DB_PATH = ':memory:'` to be set by the test file BEFORE requiring this module.

const money = require('./moneyLedgerFixture');

const { db, controller, respond, ADMIN } = money;
const PCT = 9;

db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPercentage, touristTaxDepartmentPercentage,
    touristTaxPerDayPerPerson, depositEnabled, depositPercent, defaultCautionAmount, balanceDaysBefore, basePriceIncludedGuests,
    extraGuestPrice, extraGuestPriceUnit)
  VALUES (?, 'Pct', 10, 'percentage_accommodation', 5, 10, 0, 0, 30, 0, 7, 2, 20, 'per_night')`).run(PCT);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 300)").run(PCT);

/** The live quote of a stored stay, with the body the fiche would send. */
async function preview(stay, over = {}) {
  const res = respond();
  await controller.calculatePrice({ body: { ...stay.body, ...over, reservationId: stay.id }, user: ADMIN }, res);
  return res.body;
}

function ficheOf(id) {
  const res = respond();
  controller.getById({ params: { id }, user: ADMIN }, res);
  return res.body;
}

/** What the monthly report says of one stay a year after its last night: our rows and the platform's. */
function reportOf(id) {
  const { mock } = require('node:test');
  const report = require('../domains/pricing/models/touristTaxReportModel');
  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const last = new Date(new Date(`${row.endDate}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  const month = last.slice(0, 7);
  mock.timers.enable({ apis: ['Date'], now: new Date(`${Number(month.slice(0, 4)) + 1}-${month.slice(5)}-15T12:00:00`).getTime() });
  try {
    const rep = report.getReport({ period: 'month', month });
    const mine = rep.data.stays.filter((stay) => stay.reservationId === id);
    const sum = (by) => r2(mine.filter((stay) => stay.remittedBy === by).reduce((total, stay) => total + stay.taxAmount, 0));
    return { us: sum('us'), platform: sum('platform') };
  } finally { mock.timers.reset(); }
}

const r2 = (value) => Math.round(Number(value || 0) * 100) / 100;

module.exports = { ...money, PCT, preview, ficheOf, reportOf, r2 };
