// specs/options/non-card-option-served-persons.md rule 29 + specs/settings/google-calendar-oauth-rework.md rule 31 — the
// event description prints the count the fiche shows, not `quantity`, which stays 1 on a typed line.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildEventDescription, optionDisplayCount } = require('../events');
const { buildModel } = require('../model');
const { displayCountOf } = require('../../../domains/reservations/utils/typedCounts');
const { testDb, property, client, reservation, option, insertRow } = require('../../../tests/testDb');

function seededDb(start, end) {
  const db = testDb();
  const propertyId = property(db, { id: 1, name: 'Gîte' });
  const clientId = client(db, { id: 1, firstName: 'Test', lastName: 'Client' });
  reservation(db, {
    id: 1, propertyId, clientId, kind: 'reservation', startDate: start, endDate: end, checkInTime: '15:00', checkOutTime: '10:00',
    adults: 4, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0,
  });
  [[1, 'Bois', 0, 0], [2, 'Linge de bain', 0, 0], [3, 'Repas', 0, 0], [4, 'Ménage', 0, 0], [5, 'Dîner', 1, 0], [6, 'Assurance', 0, 1]]
    .forEach(([id, title, showsPlanningCard, isCancellationInsurance]) => option(db, { id, title, showsPlanningCard, isCancellationInsurance }));
  [[1, 1, 2, 'per_night'], [2, 1, 3, 'per_person'], [3, 1, 10, 'per_person_per_night'], [4, 2, 2, 'per_stay'], [5, 3, 9, 'per_person'], [6, 1, 5, 'per_night']]
    .forEach(([optionId, quantity, billedUnits, priceType]) => insertRow(db, 'reservation_options', { reservationId: 1, optionId, quantity, billedUnits, priceType }));
  return db;
}

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const EXPECTED = ['- Assurance x1', '- Bois x2', '- Dîner x3', '- Linge de bain x3', '- Ménage x2', '- Repas x2'];
const optionLinesOf = (reservation) => buildEventDescription(reservation, reservation.options)
  .split('\n').filter((l) => l.startsWith('- '));

test('rule 29 — a targeted push prints the typed people and nights', () => {
  const reservation = buildModel(seededDb(day(10), day(15))).getReservationForSync(1);
  assert.deepEqual(optionLinesOf(reservation), EXPECTED);
});

test('rule 29 — a full reconcile prints the same figures', () => {
  const [reservation] = buildModel(seededDb(day(10), day(15))).listReservationsForSync();
  assert.deepEqual(optionLinesOf(reservation), EXPECTED);
});

test('rule 29 — the plugin reads a line exactly as the core does', () => {
  const stay = { startDate: day(10), endDate: day(15) };
  const rows = [
    { priceType: 'per_person', quantity: 1, billedUnits: 3 },
    { priceType: 'per_night', quantity: 1, billedUnits: 2 },
    { priceType: 'per_person_per_night', quantity: 1, billedUnits: 10 },
    { priceType: 'per_person', quantity: 1.1, billedUnits: 12.1 },
    { priceType: 'per_stay', quantity: 2, billedUnits: 2 },
    { priceType: 'per_person', quantity: 2, billedUnits: null },
  ];
  for (const row of rows) {
    assert.equal(optionDisplayCount({ ...row, ...stay }), displayCountOf(row, stay), JSON.stringify(row));
  }
  assert.equal(optionDisplayCount({ priceType: 'per_person', quantity: 3, billedUnits: 9, isCard: 1, ...stay }), 3);
  assert.equal(optionDisplayCount({ priceType: 'per_night', quantity: 1, billedUnits: 5, isInsurance: 1, ...stay }), 1);
});

test('rule 29 — a figure that does not divide evenly reads 1.67 in the plugin and the core alike', () => {
  const stay = { startDate: day(10), endDate: day(13) };
  const row = { priceType: 'per_person_per_night', quantity: 1, billedUnits: 5 };
  assert.equal(displayCountOf(row, stay), 1.67);
  assert.equal(optionDisplayCount({ ...row, ...stay }), 1.67);
  const description = buildEventDescription({ ...stay, adults: 4 }, [{ title: 'Repas', displayCount: optionDisplayCount({ ...row, ...stay }) }]);
  assert.ok(description.includes('- Repas x1.67'), description);
});
