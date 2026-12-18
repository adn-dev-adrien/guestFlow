// specs/options/non-card-option-served-persons.md rule 6 (audit R21-S5) — the stock projection counts the people typed on a
// bath-linen option: the reduce over the option's rows, and the model reading the column it needs.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildContractsByReservationId } = require('../linenInventory');
const linenInventoryModel = require('../linenInventoryModel');
const laundryTripSkipsModel = require('../skipsModel');
const laundryExtraTripsModel = require('../extraTripsModel');
const { fakeScheduleModel } = require('./laundry-schedule-fixtures');
const { testDb, settings, property, option, reservation } = require('../../../tests/testDb');

const TOWEL = { id: 920, countsAsBathroomLinen: 1, countsAsBedLinen: 0, countsAsBathMat: 0, displayToClient: 1, towelLargePerPerson: 1, towelMediumPerPerson: 0, towelSmallPerPerson: 0 };

function contract(rows) {
  const reservation = { id: 1, kind: 'reservation', propertyId: 1, adults: 4, teens: 0, children: 1 };
  return buildContractsByReservationId({
    reservations: [reservation], options: [TOWEL], reservationOptions: rows, propertyDefaults: [],
  }).get(1);
}

test('rule 6 — the contract sums the people typed on the rows, and the whole party where nobody typed', () => {
  assert.equal(contract([{ reservationId: 1, optionId: 920, quantity: 1, cardPersons: 3 }]).large, 3);
  assert.equal(contract([{ reservationId: 1, optionId: 920, quantity: 1, cardPersons: null }]).large, 5);
  assert.equal(contract([{ reservationId: 1, optionId: 920, quantity: 2, cardPersons: 3 }]).large, 6);
});

test('rule 6 — the projection reads the typed count from the stored line', () => {
  const db = testDb({ plugins: ['linen'] });
  settings(db, { towelStockLarge: 10 });
  option(db, { id: 920, countsAsBathroomLinen: 1, towelLargePerPerson: 1, towelMediumPerPerson: 0, towelSmallPerPerson: 0 });
  reservation(db, { id: 9901, propertyId: property(db, { id: 900 }), startDate: '2099-06-02', endDate: '2099-06-04', adults: 5 }); // date-literal-ok: a far-future window, never today
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, cardPersons) VALUES (9901, 920, 1, 3)').run();

  const model = linenInventoryModel.buildModel(db, {
    settingsModel: { read: () => db.prepare('SELECT * FROM app_settings WHERE id = 1').get() },
    laundryScheduleModel: fakeScheduleModel(2),
    laundryTripSkipsModel: laundryTripSkipsModel.create(db),
    laundryExtraTripsModel: laundryExtraTripsModel.create(db),
  });
  const { days } = model.simulate({ today: '2099-06-01' });
  assert.equal(days.find((d) => d.date === '2099-06-02').inCirculation.large, 3);
});
