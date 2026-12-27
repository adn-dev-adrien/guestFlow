// Shared fixture of the bed plan suites (specs/guest-app/guest-app-party-and-beds.md). Not a test file: the real core, a lodging with La Granja's plan, a stay that carries a
// bed linen option (unless `linen: false`), opened as a guest session.
const fx = require('./guestArrivalFixtures');

const { db } = fx;

function cotStock(quantity) {
  db.prepare("DELETE FROM resources WHERE name = 'Lit bébé'").run();
  db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', ?, 0, 'free')").run(quantity);
}
let linenId = null;

const PLAN = {
  floors: [
    { id: 'f1', name: '1er étage', rooms: [
      { id: 'marron', name: 'Chambre Marron', cots: 1, beds: [{ id: 'm1', type: 'double', extra: false }] },
      { id: 'verte', name: 'Chambre Verte', cots: 2, beds: [{ id: 'v1', type: 'double', extra: false }, { id: 'v2', type: 'bunk', extra: false }] },
      { id: 'rose', name: 'Chambre Rose', cots: 1, beds: [{ id: 'r1', type: 'double', extra: false }, { id: 'r2', type: 'single', extra: false }] },
    ] },
    { id: 'f2', name: 'Grenier', rooms: [
      { id: 'grenier', name: 'Chambre du grenier', cots: 0, beds: [{ id: 'g1', type: 'double', extra: false }] },
      { id: 'dortoir', name: 'Dortoir', cots: 0, beds: [
        { id: 'd1', type: 'single', extra: false }, { id: 'd2', type: 'single', extra: false }, { id: 'd3', type: 'single', extra: false },
        { id: 'e1', type: 'extra', extra: true }, { id: 'e2', type: 'extra', extra: true },
      ] },
    ] },
  ],
};

function linenOption(propertyId) {
  if (!linenId) {
    linenId = Number(db.prepare("INSERT INTO options (title, priceType, price, countsAsBedLinen) VALUES ('Linge de lit', 'per_person', 0, 1)").run().lastInsertRowid);
  }
  db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, linenId);
  return linenId;
}

/** A guest session on a stay arriving in `daysAhead` days (default 10: the beds are open) holding La Granja's plan. `plan: null`: no plan; `linen: false`: no bed linen option. */
async function openBeds({
  adults = 8, babies = 0, babyBeds = 0, plan = PLAN, linen = true, ...options
} = {}) {
  // The API's clock is today at noon: ten days before the arrival, the beds are open.
  const ctx = await fx.openArrival({ daysAhead: 10, now: fx.wallClockToDate(fx.todayIso(), '12:00'), ...options });
  db.prepare('UPDATE reservations SET babyBeds = 0 WHERE id <> ?').run(ctx.stayId); // the cots the earlier stays of the file still hold
  db.prepare('UPDATE reservations SET adults = ?, babies = ?, babyBeds = ? WHERE id = ?').run(adults, babies, babyBeds, ctx.stayId);
  db.prepare('UPDATE properties SET maxGuests = 14 WHERE id = ?').run(ctx.propertyId);
  if (linen) {
    db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, totalPrice) VALUES (?, ?, 1, 0, 0)').run(ctx.stayId, linenOption(ctx.propertyId));
  }
  require('../models/lodgingsModel')(db).save(ctx.propertyId, { bedPlan: plan });
  return ctx;
}

const SEND = { beds: { m1: 2, v1: 2, v2: 2, r1: 2 }, cots: {}, message: '' };
const getBeds = (ctx) => ctx.call('GET', '/public/v1/guest/beds');
const putBeds = (ctx, body = SEND) => ctx.call('PUT', '/public/v1/guest/beds', body);
const meOf = async (ctx) => (await ctx.call('GET', '/public/v1/guest/me')).body.data;

module.exports = { ...fx, PLAN, SEND, cotStock, getBeds, meOf, openBeds, putBeds };
