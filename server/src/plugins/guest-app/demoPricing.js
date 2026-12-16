/**
 * Prices a demo session's cart with the core's own sale service (specs/guest-app/guest-app-demo-mode.md rules 9, 10). The fictitious stay
 * has no reservation, and the sale service plays its quote on a stored one: so the stay is written inside a transaction that is always
 * rolled back, the quote (or the collection moment) is asked of it there, and nothing is left behind. `sell` is deliberately absent:
 * a demo order is never committed.
 *
 * Invariant this rests on: `extraSale.quote` and `collectionOf` have no effect outside SQLite — they publish no event and confirm or release no
 * fulfilment hold. The rollback only undoes the database; guest-app-demo-mode.unit.test.js spies on the event bus and the fulfilment
 * adapters during a demo quote, order and read, and fails the day the core's quote starts to reach outside.
 */

const sdk = require('../sdk');
const { parisDate } = require('./currentStay');

const ROLLBACK = Symbol('demo-pricing-rollback');

function buildDemoPricing({ db, sale }) {
  /** Runs `fn(reservationId)` on a transient copy of the demo stay; whatever it wrote is rolled back. */
  function onTransientStay(stay, at, fn) {
    let result;
    try {
      db().transaction(() => {
        const clientId = sdk.core.clients.insertDemoClient(db(), { firstName: stay.clientFirstName, lastName: stay.clientLastName, email: 'demo@example.invalid' });
        // The lodging's own night rate, so a surcharge proportional to it (an early arrival) is shown as it would cost; 0 where the lodging has no tariff.
        const rate = db().prepare('SELECT pricePerNight FROM read_pricing_rules WHERE propertyId = ? ORDER BY id LIMIT 1').get(stay.propertyId);
        const reservationId = sdk.core.reservations.insertDemoStay(db(), {
          propertyId: stay.propertyId,
          clientId,
          startDate: stay.startDate,
          endDate: stay.endDate,
          adults: stay.adults,
          platform: stay.platform,
          started: stay.startDate <= parisDate(at),
          checkInTime: stay.checkInTime || '15:00',
          checkOutTime: stay.checkOutTime || '11:00',
          reservationNumber: `DEMO-${Date.now()}`,
          nightRate: rate ? Number(rate.pricePerNight) || 0 : 0,
        });
        result = fn(reservationId);
        throw ROLLBACK;
      })();
    } catch (err) {
      if (err !== ROLLBACK) throw err;
    }
    return result;
  }

  return {
    /** The sale service's quote for the demo stay: `{ status: 200, lines, totalCents, … }` or `{ status, body }`. */
    quote: (stay, requests, options) => onTransientStay(stay, options.now, (id) => sale().quote(id, requests, options)),
    /** Where a sale taken now is collected for the demo stay: `arrival` | `departure` | `closed`. */
    collectionOf: (stay, at) => onTransientStay(stay, at, (id) => sale().collectionOf(id, at)),
    /** Arrival-time rule 31 — any read or quote of the core on the transient copy of the demo stay (`run(reservationId)`), rolled back. */
    onStay: (stay, at, run) => onTransientStay(stay, at, run),
  };
}

module.exports = { buildDemoPricing };
