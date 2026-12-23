// Shared fixture of the guest-arrival-time suites (specs/guest-app/guest-app-arrival-time.md): a lodging that arrives at 16:00, latest 20:00, earliest early arrival 10:00 (the threshold: the whole early range is offered), latest departure 13:00, its early option
// (proportional, full night from 10:00) and a stay in the future. Call after setting `process.env.DB_PATH = ':memory:'`.
const db = require('../database');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

// `extraLodgings`: more lodgings with the same settings (ids 9702…), for the suites that need the same day twice.
function seed({ extraLodgings = 3 } = {}) {
  // The general « Acompte » switch is ON: the logements' own switches decide (quote-full-or-installments rule 1).
  db.prepare('UPDATE app_settings SET directDepositEnabled = 1 WHERE id = 1').run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9701, 'Claire', 'Morel')").run();
  const earlyId = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold)
    VALUES ('Arrivée anticipée', 'per_stay', 0, 'early_check_in', 1, 'proportional', '10:00')`).run().lastInsertRowid);
  for (let id = 9701; id <= 9701 + extraLodgings; id += 1) {
    db.prepare(`INSERT INTO properties (id, name, maxGuests, depositEnabled, defaultCheckIn, defaultCheckOut, latestCheckIn, earliestCheckIn, latestCheckOut, cleaningHours)
      VALUES (?, ?, 8, 0, '16:00', '10:00', '20:00', '10:00', '13:00', 3)`).run(id, `Lodge ${id}`);
    db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 120)").run(id);
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, earlyId);
  }
  return { earlyId, propertyId: 9701, clientId: 9701 };
}

let counter = 0;
// A saved stay of the future (`daysAhead` days from today, 3 nights) priced and written by the fiche's own create path.
function stay({ propertyId = 9701, clientId = 9701, daysAhead = 20, checkInTime = '16:00', platform = 'direct', nights = 3, startDate = null, depositDisabled = 1 } = {}) {
  counter += 1;
  const start = startDate || addDaysToIsoDate(todayIso(), daysAhead + counter * 5);
  const controller = require('../domains/reservations/controllers/reservationsController');
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  controller.create({
    body: {
      propertyId, clientId, startDate: start, endDate: addDaysToIsoDate(start, nights), checkInTime, checkOutTime: '10:00', platform,
      adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0, depositDisabled, options: [],
    },
    user: { role: 'admin' },
  }, res);
  if (res.statusCode !== 200) throw new Error(`stay not created: ${JSON.stringify(res.body)}`);
  return res.body.id;
}

const row = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const earlyLine = (id, earlyId) => db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, earlyId);

// A moment inside the non-refundable window (J-1 noon, Paris): specs/guest-app/guest-app-early-late-booking.md rule 16 — from J-2 a surcharge collected stays due.
const nearArrival = (id) => new Date(`${addDaysToIsoDate(row(id).startDate, -1)}T12:00:00+01:00`);

module.exports = { db, seed, stay, row, earlyLine, nearArrival };
