/**
 * The `platforms` reads behind the channel lookups of `utils/platformNameFormat.js` and `utils/platformTaxMode.js`: which
 * platforms count as direct, forbid guest chores, bill no baby bed, relay the guest's e-mail, and the tourist-tax mode a platform name resolves to.
 * The platforms are above the catalogue (specs/tech/owner-read-views.md, rule 6): the calendar answers through the `calendar` port.
 * Every function takes the handle first and lets a missing table throw: the callers answer their own defaults.
 */
const calendarPort = require('../ports/calendar');

const directChannelNames = (database) => calendarPort.directChannelNames(database);
const choreFreeChannelRows = (database) => calendarPort.choreFreeChannelRows(database);
const babyBedFreeChannelRows = (database) => calendarPort.babyBedFreeChannelRows(database);
const guestContactRows = (database) => calendarPort.guestContactRows(database);
const taxRowByName = (db, needle) => calendarPort.taxRowByName(db, needle);
const taxRowByIcalSource = (db, needle) => calendarPort.taxRowByIcalSource(db, needle);

module.exports = { directChannelNames, choreFreeChannelRows, babyBedFreeChannelRows, guestContactRows, taxRowByName, taxRowByIcalSource };
