const test = require('node:test');
const assert = require('node:assert/strict');

// specs/linen/bathrobe-stay-option.md rules 14-15 — the bathrobe is edited in place on the laundry card, like every other type, once its stock is tracked.
const { buildController } = require('../planningController');
const dropOffController = require('../dropOffController');
const { fakeScheduleModel } = require('./laundry-schedule-fixtures');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

const TRIP = addDaysToIsoDate(todayIso(), -30);
const ZEROS = {
  singleBeds: 0, doubleBeds: 0, babyBeds: 0, largeTowels: 0, mediumTowels: 0, smallTowels: 0, bathMats: 0, bathrobes: 0,
};
const schedule = () => fakeScheduleModel(new Date(`${TRIP}T12:00:00Z`).getUTCDay());
const laundryModel = (robes) => ({
  dropOffForWindow: () => ({ singleBeds: 0, doubleBeds: 0, babyBeds: 0 }),
  dropOffBathroomForWindow: () => ({ largeTowels: 0, mediumTowels: 0, smallTowels: 0 }),
  dropOffBathMatForWindow: () => ({ bathMats: 0 }),
  dropOffBathrobeForWindow: (s, e) => ({ bathrobes: TRIP > s && TRIP <= e ? robes : 0 }),
});
const response = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

function cards(stock) {
  const controller = buildController({
    laundryModel: laundryModel(3),
    settingsModel: { read: () => ({ towelStockBathrobe: stock }) },
    linenInventoryModel: { simulate: () => null },
    laundryScheduleModel: schedule(),
    laundryTripSkipsModel: { listAll: () => [] },
    laundryExtraTripsModel: { listAll: () => [] },
    laundryManualAdditionsModel: { listAll: () => ({}), sumForWindow: () => ZEROS },
    today: () => todayIso(),
  });
  const res = response();
  controller.laundryDays({ query: { from: TRIP, to: TRIP } }, res);
  return res.body.days;
}

test('a tracked bathrobe draws the card and is editable; an untracked one does neither', () => {
  assert.equal(cards(5)[TRIP].editableTypes.at(-1), 'bathrobes');
  assert.equal(cards(5)[TRIP].dropOff.bathrobes, 3);
  assert.deepEqual(cards(0), {});
});

test('typing the number of bathrobes to bring stores the signed difference', () => {
  let line = { ...ZEROS };
  const controller = dropOffController.create({
    manualAdditionsModel: {
      get: () => line,
      sumForWindow: (s, e) => (TRIP > s && TRIP <= e ? line : ZEROS),
      merge: (_date, changes) => { line = { ...line, ...changes }; return line; },
    },
    scheduleModel: schedule(),
    extraTripsModel: { listAll: () => [] },
    skipsModel: { listAll: () => [] },
    laundryModel: laundryModel(3),
  });
  const res = response();
  controller.set({ params: { date: TRIP }, body: { counts: { bathrobes: 5 } } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(line.bathrobes, 2);
  assert.equal(res.body.dropOff.bathrobes, 5);
  assert.equal(res.body.dropOffComputed.bathrobes, 3);
});
