/**
 * Sets `module.exports` of a model file: the model bound to the default database, carrying `buildModel` (and any
 * `statics`) as properties. When the database cannot be loaded yet (boot order, seed) the export falls back to the
 * statics alone and tests call `buildModel` themselves. `loadDatabase` is a thunk so `shared` stays free of the
 * database module.
 */
function exportDefaultModel(mod, buildModel, loadDatabase, statics = {}) {
  const exported = { buildModel, ...statics };
  let model = null;
  try { model = buildModel(loadDatabase()); } catch { /* database not wired yet */ }
  mod.exports = model ? Object.assign(model, exported) : exported;
}

module.exports = { exportDefaultModel };
