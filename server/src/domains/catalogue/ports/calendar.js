/**
 * Calendar — what the catalogue reads of the platforms, owned by the calendar (above the catalogue): the global colour of every
 * platform and the platform rows, for the calendar legend of the property list. `db/bootstrap.js` (a composition root) wires it.
 *
 *   colorMap(db) / listAll(db)   `calendar/models/platformsModel.js`
 * The reads of the calendar tables the catalogue makes (specs/tech/owner-read-views.md, rule 6), all in `calendar/models/catalogueCalendarReadsModel.js`:
 *   directChannelNames, choreFreeChannelRows, babyBedFreeChannelRows, guestContactRows, taxRowByName, taxRowByIcalSource, listActiveIcalSourceColors, listClosureRangesOfProperty, listIcalSourcesOfProperty, listPlatformIdsAndNames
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
  directChannelNames: (...args) => wired().directChannelNames(...args),
  choreFreeChannelRows: (...args) => wired().choreFreeChannelRows(...args),
  babyBedFreeChannelRows: (...args) => wired().babyBedFreeChannelRows(...args),
  guestContactRows: (...args) => wired().guestContactRows(...args),
  taxRowByName: (...args) => wired().taxRowByName(...args),
  taxRowByIcalSource: (...args) => wired().taxRowByIcalSource(...args),
  listActiveIcalSourceColors: (...args) => wired().listActiveIcalSourceColors(...args),
  listClosureRangesOfProperty: (...args) => wired().listClosureRangesOfProperty(...args),
  listIcalSourcesOfProperty: (...args) => wired().listIcalSourcesOfProperty(...args),
  listPlatformIdsAndNames: (...args) => wired().listPlatformIdsAndNames(...args),
};
