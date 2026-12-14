/**
 * The `reservationsModel` the plugin SDK hands out (specs/tech/architecture-boundaries.md rule 9): exactly the names
 * listed under `reservationsModel` in `server/src/plugins/sdk/coreModules.json`, each read live from the core
 * façade so a plugin sees the same model (and the same test doubles) as the core. The façade keeps the extra
 * names only the core uses.
 */
const model = require('./reservationsModel');
const contract = require('../../../plugins/sdk/coreModules.json').reservationsModel;

const surface = {};
for (const name of contract) {
  Object.defineProperty(surface, name, { enumerable: true, get: () => model[name], set: (value) => { model[name] = value; } });
}

module.exports = surface;
