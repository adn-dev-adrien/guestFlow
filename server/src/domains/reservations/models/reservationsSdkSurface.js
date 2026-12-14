/**
 * The `reservationsModel` the plugin SDK hands out (specs/tech/architecture-boundaries.md rule 9): exactly the names
 * listed under `reservationsModel` in `server/src/plugins/sdk/coreModules.json`, each read live from the core
 * model it narrows, so a plugin sees the same model (and the same test doubles) as the core. The core façade
 * keeps the extra names only the core uses.
 */
const contract = require('../../../plugins/sdk/coreModules.json').reservationsModel;

const surfaces = new WeakMap();

function surfaceOf(model) {
  if (!model || (typeof model !== 'object' && typeof model !== 'function')) return model;
  if (!surfaces.has(model)) {
    const surface = {};
    for (const name of contract) {
      Object.defineProperty(surface, name, { enumerable: true, get: () => model[name], set: (value) => { model[name] = value; } });
    }
    surfaces.set(model, surface);
  }
  return surfaces.get(model);
}

module.exports = { surfaceOf };
