// Shared fixture: a stay with a Bain nordique sold by the hour
// (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.4). Used by the scheduling and the
// evening-supplement suites.

const resourceSchedulingModel = require('../schedulingModel');
const { create: createReservationsModel } = require('../../../domains/reservations/models/reservationsModel');
const { testDb, insertRow, property, client } = require('../../../tests/testDb');

// The line-number trigger of a first boot reads `line_id_sequence`, which the bare database leaves empty.
function openDb() {
  const db = testDb({ plugins: ['hourly-resources'] });
  ['reservation_options', 'reservation_resources', 'reservation_custom_options'].forEach((tbl) => insertRow(db, 'line_id_sequence', { tbl, last: 0 }));
  return db;
}

// Stay 11→14 Sept 2026, check-in 16:00. Bain nordique: 30 €/h day, 50 €/h from 20:00,
// 15 min turnover, no warm-up unless a test asks for one.
function seed({ hoursSold = 3, sessions = null, resource = {} } = {}) {
  const db = openDb();
  property(db, { id: 1, name: 'Aventura lodge' });
  const r = {
    name: 'Bain nordique', price: 30, turnoverMinutes: 15, minimumUsageMinutes: 60, slotDuration: 60,
    openTime: '11:00', closeTime: '22:00', hourlyEveningStart: '20:00', hourlyEveningRate: 50,
    heatUpMinutes: 0, heatRetentionMinutes: 0, quantity: 1, ...resource,
  };
  const resourceId = insertRow(db, 'resources', { ...r, priceType: 'per_hour', isComplex: 1, showsPlanningCard: 1 });

  insertRow(db, 'reservations', { id: 500, propertyId: 1, clientId: client(db), startDate: '2026-09-11', endDate: '2026-09-14', checkInTime: '16:00', checkOutTime: '10:00' });
  if (hoursSold > 0) {
    db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, sessions) VALUES (500, ?, ?, 30, ?, ?, ?, ?)')
      .run(resourceId, hoursSold, hoursSold, 'per_hour', hoursSold * 30, sessions ? JSON.stringify(sessions) : null);
  }

  const reservation = { id: 500, propertyId: 1, startDate: '2026-09-11', endDate: '2026-09-14', checkInTime: '16:00', checkOutTime: '10:00' };
  return {
    db, resourceId, reservation,
    scheduling: resourceSchedulingModel.create(db),
    reservations: createReservationsModel(db),
  };
}

module.exports = { openDb, seed };
