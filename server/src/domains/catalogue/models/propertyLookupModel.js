// Property lookups for callers outside the catalogue that only need to know a logement exists or how it is called.

function exists(database, id) {
  return Boolean(database.prepare('SELECT id FROM properties WHERE id = ?').get(id));
}

function nameRow(database, id) {
  return database.prepare('SELECT name FROM properties WHERE id = ?').get(Number(id));
}

module.exports = { exists, nameRow };
