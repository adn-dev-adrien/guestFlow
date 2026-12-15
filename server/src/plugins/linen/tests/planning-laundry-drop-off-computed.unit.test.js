const test = require('node:test');
const assert = require('node:assert/strict');

// specs/linen/laundry-inline-quantities.md §3 rules 1, 3, 9 and §4.3 — each laundry card carries `dropOffComputed`
// (the drop-off without its own manual line) and `editableTypes`; a card with a manual line stays drawn.
const { buildController } = require('../planningController');
const { fakeScheduleModel } = require('./laundry-schedule-fixtures');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

const TRIP = addDaysToIsoDate(todayIso(), -30);
const WEEKDAY = new Date(`${TRIP}T12:00:00Z`).getUTCDay();
const ZEROS = { singleBeds: 0, doubleBeds: 0, babyBeds: 0, largeTowels: 0, mediumTowels: 0, smallTowels: 0, bathMats: 0, bathrobes: 0 };

function cards({ stay = 0, line = null, matsStock = 0, skipped = [] }) {
  const manualLines = line ? { [TRIP]: { ...ZEROS, ...line } } : {};
  const c = buildController({
    laundryModel: {
      dropOffForWindow: (s, e) => ({ singleBeds: 0, doubleBeds: TRIP > s && TRIP <= e ? stay : 0, babyBeds: 0 }),
      dropOffBathroomForWindow: () => ({ largeTowels: 0, mediumTowels: 0, smallTowels: 0 }),
      dropOffBathMatForWindow: () => ({ bathMats: 0 }),
      dropOffBathrobeForWindow: () => ({ bathrobes: 0 }),
    },
    settingsModel: { read: () => ({ towelStockBathMat: matsStock }) },
    linenInventoryModel: { simulate: () => null },
    laundryScheduleModel: fakeScheduleModel(WEEKDAY),
    laundryTripSkipsModel: { listAll: () => skipped },
    laundryExtraTripsModel: { listAll: () => [] },
    laundryManualAdditionsModel: {
      listAll: () => manualLines,
      sumForWindow: (s, e) => (manualLines[TRIP] && TRIP > s && TRIP <= e ? manualLines[TRIP] : ZEROS),
    },
    today: () => todayIso(),
  });
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(b) { this.body = b; return this; } };
  c.laundryDays({ query: { from: TRIP, to: TRIP } }, res);
  return res.body.days;
}

test('dropOffComputed is the drop-off without the card\'s own line, floored; the card shows the line folded in', () => {
  const card = cards({ stay: 3, line: { doubleBeds: 2 } })[TRIP];
  assert.equal(card.dropOff.doubleBeds, 5);
  assert.equal(card.dropOffComputed.doubleBeds, 3);
  assert.equal(cards({ stay: 3, line: { doubleBeds: -5 } })[TRIP].dropOffComputed.doubleBeds, 3);
});

test('editableTypes: the six types, plus the bath mats only when they are tracked', () => {
  const untracked = cards({ stay: 1 })[TRIP].editableTypes;
  assert.deepEqual(untracked, ['singleBeds', 'doubleBeds', 'babyBeds', 'largeTowels', 'mediumTowels', 'smallTowels']);
  assert.equal(cards({ stay: 1, matsStock: 4 })[TRIP].editableTypes.at(-1), 'bathMats');
});

test('rule 9: a card whose own line is non-zero stays drawn with both blocks at 0', () => {
  const days = cards({ stay: 2, line: { doubleBeds: -2 } });
  assert.equal(days[TRIP].dropOff.doubleBeds, 0);
  assert.equal(days[TRIP].dropOffComputed.doubleBeds, 2);
});

test('rule 9: no line and nothing on either side is still not drawn; an untracked mats-only line does not draw it', () => {
  assert.deepEqual(cards({}), {});
  assert.deepEqual(cards({ line: { bathMats: 2 } }), {});
  assert.ok(cards({ line: { bathMats: 2 }, matsStock: 3 })[TRIP]);
});

test('a skipped trip carries no computed quantity', () => {
  const card = cards({ stay: 1, skipped: [TRIP] })[TRIP];
  assert.equal(card.isSkipped, true);
  assert.equal(card.dropOffComputed, null);
});
