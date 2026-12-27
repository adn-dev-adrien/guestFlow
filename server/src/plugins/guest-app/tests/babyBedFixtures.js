// Shared fixture of the baby-cot offer suites (specs/guest-app/guest-app-baby-bed-offer.md). Not a test file: the real core, a lodging that sells cots
// (the « Lit bébé » auto option at 5 €, `cots` of them in stock) and a stay of the future that counts `babies` babies, opened as a guest session.
const fx = require('./guestArrivalFixtures');

const { db } = fx;
// « Lit bébé gratuit » is a platform setting (babyBedFree), ticked for Booking by the boot step; the fixture db holds no platform row, so the set is given.
require('../../../domains/catalogue/utils/platformNameFormat').setBabyBedFreeChannels(['Booking']);
let optionId = null;

function cotStock(quantity) {
  db.prepare("DELETE FROM resources WHERE name = 'Lit bébé'").run();
  db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', ?, 0, 'free')").run(quantity);
}

function sellCots(propertyId, { price = 5 } = {}) {
  if (!optionId) {
    optionId = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled)
      VALUES ('Lit bébé', 'per_stay', ?, 'baby_bed', 1)`).run(price).lastInsertRowid);
  }
  db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, optionId);
}

/** A session on a stay arriving in `daysAhead` days with `babies` babies and `babyBeds` cots; `cots` in stock; the lodging sells cots unless `sells: false`. */
async function openBaby({
  babies = 1, babyBeds = 0, cots = 2, sells = true, ...options
} = {}) {
  db.prepare('UPDATE reservations SET babyBeds = 0').run(); // the cots the earlier stays of the file still hold
  cotStock(cots);
  const ctx = await fx.openArrival(options);
  if (sells) sellCots(ctx.propertyId);
  db.prepare('UPDATE reservations SET babies = ?, babyBeds = ? WHERE id = ?').run(babies, babyBeds, ctx.stayId);
  return ctx;
}

const meOf = async (ctx) => (await ctx.call('GET', '/public/v1/guest/me')).body.data;
const book = (ctx, count) => ctx.call('POST', '/public/v1/guest/baby-bed', { count });

module.exports = { ...fx, book, cotStock, meOf, openBaby, sellCots };
