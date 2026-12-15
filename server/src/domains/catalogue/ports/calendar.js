/**
 * Calendar — what the catalogue reads of the platforms, owned by the calendar (above the catalogue): the global colour of every
 * platform and the platform rows, for the calendar legend of the property list. `db/bootstrap.js` (a composition root) wires it.
 *
 *   colorMap(db) / listAll(db)   `calendar/models/platformsModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CATALOGUE_CALENDAR_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  colorMap: (db) => wired().colorMap(db),
  listAll: (db) => wired().listAll(db),
};
