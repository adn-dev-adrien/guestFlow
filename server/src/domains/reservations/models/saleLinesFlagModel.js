// The `reservations.readsSaleLines` flag (see catalogue/utils/saleLinesReaders.js for what it means).

function columnPresent(database) {
  return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'readsSaleLines');
}

function setFlag(database, id, value) {
  database.prepare('UPDATE reservations SET readsSaleLines = ? WHERE id = ?').run(value ? 1 : 0, Number(id));
}

module.exports = { columnPresent, setFlag };
