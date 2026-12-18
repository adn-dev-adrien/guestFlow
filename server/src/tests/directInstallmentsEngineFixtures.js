// An in-memory database holding just what the pricing engine reads, with a plan of installments on stay 42 (shared by the plan-in-the-engine suites).
const { testDb, insertRow, settings, property, reservation } = require('./testDb');

function engineDb(rows) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // balanceDaysBefore 7 and maxGuests null: the hand-built lodging's defaults; the real columns default to 30 and 2.
  property(db, { id: 1, name: 'Maison', depositPercent: 30, balanceDaysBefore: 7, maxGuests: null });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  reservation(db, { id: 42, propertyId: 1 });
  rows.forEach(([amountCents, paid, pinned], i) => insertRow(db, 'reservation_installments', {
    reservationId: 42, number: i + 1, dueDate: `2026-1${i}-27`, amountCents, paid: paid ? 1 : 0, amountEdited: pinned ? 1 : 0,
  }));
  return db;
}

const STAY = {
  propertyId: 1, startDate: '2027-07-10', endDate: '2027-07-13', checkInTime: '15:00', checkOutTime: '10:00', // date-literal-ok: engine input: the quote takes its dates as arguments
  adults: 2, children: 0, teens: 0, selectedOptions: [], customOptions: [], selectedResources: [],
  depositPaid: false, balancePaid: false, discountPercent: 0, customPrice: '', bookingDate: '2026-10-01', bookingId: 42, // date-literal-ok: engine input: bookingDate is injected
};

module.exports = { engineDb, STAY };
