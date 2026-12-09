const { optionalPlugin } = require('../plugins/sdk/testing');
/**
 * Prices `per_hour` lines in a suite as the `hourly-resources` plugin does once live
 * (specs/plugins/plugins-phase-3c-hourly-resources.md rule 11): a live plugin declaring its price-line
 * contributor and its `hourly` family. A non-test module so no suite imports another.
 */

const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { createHourlyContributor } = optionalPlugin(() => require('../plugins/hourly-resources/pricing'));
const { createHourlyFamily } = optionalPlugin(() => require('../plugins/hourly-resources/hourlyFamily'));

function liveHourlyResources() {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  if (createHourlyContributor) {
    const context = createContext('hourly-resources', {});
    const contributor = createHourlyContributor();
    context.priceLineContributor(contributor);
    context.articleFamily('hourly', createHourlyFamily(contributor));
  }
}

function withdrawHourlyResources() {
  registry.reset();
}

/**
 * Registers the `hourly-slot` fulfilment adapter as the plugin's `index.js` does (specs/pricing/pricing-components.md §3 rule 49), over a real scheduler
 * and the plugin's own tables: without it `extraSale.sell` finds no adapter and every session sells, so the placement judgement of a sale
 * (`validateSessions`) is never exercised. Call after `liveHourlyResources()` (which resets the registry) with the suite's `db`.
 */
function registerHourlySlotFulfilment(db) {
  const migrations = optionalPlugin(() => require('../plugins/hourly-resources/migrations'));
  const { createScheduler } = optionalPlugin(() => require('../plugins/hourly-resources/scheduler'));
  const { createSlotAvailability } = optionalPlugin(() => require('../plugins/hourly-resources/slotAvailability'));
  const { createBathFulfilment } = optionalPlugin(() => require('../plugins/hourly-resources/bathFulfilment'));
  migrations.createTables(db);
  ['bookingsV2', 'bookingsV3', 'bookingsV4', 'bookingsV5', 'bookingsV6', 'bookingsV7', 'bookingsFichePricing', 'bookingsBuckets'].forEach((step) => migrations[step](db, () => 0));
  const scheduler = createScheduler(db);
  createContext('hourly-resources', {}).articleFulfilment('hourly-slot', createBathFulfilment({ slotAvailability: createSlotAvailability(() => scheduler) }));
}

module.exports = { liveHourlyResources, withdrawHourlyResources, registerHourlySlotFulfilment };
