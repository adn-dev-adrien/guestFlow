// Shared fixture of the arrival-time suites of the guest app (specs/guest-app/guest-app-arrival-time.md). Not a test file. Lodgings 9701… arrive at 16:00 and
// accept an arrival until 20:00 (the core's `guestArrivalTimeFixture`), the app is on for them, and a stay of the future is opened as a guest session.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const core = require('../../../tests/guestArrivalTimeFixture');
const fx = require('./guestOrderFixtures');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const { wallClockToDate } = require('../../../domains/reservations/utils/stayWindow');

const { db } = fx;
// The shop module shows where the app sells something: one article on every lodging of the suites (`addOption` links lodgings 1 and 2; the arrival ones are linked below).
const SHOP_ARTICLE = fx.addOption({ id: 9901, title: 'Cidre', price: 6 });
fx.sell('option', SHOP_ARTICLE);
const seeded = core.seed({ extraLodgings: 19 });
let lodging = 9700;

/** Opens a stay session on a stay arriving `daysAhead` days from today (default tomorrow), on a lodging of its own. `now`: the API's clock. */
async function openArrival({
  daysAhead = 1, card = null, now = null, checkInTime = '16:00', platform = 'direct', ...options
} = {}) {
  lodging += 1;
  db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)').run(lodging, SHOP_ARTICLE);
  const startDate = addDaysToIsoDate(todayIso(), daysAhead);
  const stayId = core.stay({
    propertyId: lodging, startDate, checkInTime, platform,
  });
  const at = now || wallClockToDate(addDaysToIsoDate(startDate, -1), '12:00');
  const ctx = await fx.openOrdering(stayId, {
    propertyId: lodging, card, now: at, ...options,
  });
  return {
    ...ctx, stayId, propertyId: lodging, startDate, at,
  };
}

const row = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const orderRows = (id) => db.prepare('SELECT * FROM guest_orders WHERE reservationId = ? ORDER BY id').all(id);
const earlyLine = (id) => core.earlyLine(id, seeded.earlyId);
const flush = () => new Promise((resolve) => { setImmediate(resolve); });

module.exports = {
  ...fx, core, db, earlyLine, flush, openArrival, orderRows, row, seeded, todayIso, addDaysToIsoDate, wallClockToDate,
};
