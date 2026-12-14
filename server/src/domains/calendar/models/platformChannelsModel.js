// Reads of the `platforms` registry that feed the in-memory channel sets of utils/platformNameFormat.js.

function directNames(database) {
  return database.prepare('SELECT name FROM platforms WHERE countsAsDirect = 1').all().map((r) => r.name);
}

function choreFreeRows(database) {
  return database.prepare('SELECT name FROM platforms WHERE forbidsGuestChores = 1').all();
}

function guestContactRows(database) {
  return database.prepare('SELECT name, relaysGuestEmail, reviewWhereFr, reviewWhereEn FROM platforms').all();
}

module.exports = { directNames, choreFreeRows, guestContactRows };
