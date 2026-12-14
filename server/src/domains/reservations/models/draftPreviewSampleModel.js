// The sample stay of the e-mail draft preview (emails/utils/emailDraftPreview.js); it lives only in a rolled-back transaction.

function insertSample(database, { propertyId, clientId, startDate, endDate, price }) {
  return database.prepare(`
      INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, children, doubleBeds, singleBeds, finalPrice, totalPrice, createdAt)
      VALUES (?, ?, ?, ?, 2, 0, 1, 0, ?, ?, datetime('now'))
    `).run(propertyId, clientId, startDate, endDate, price, price).lastInsertRowid;
}

function columnNames(database) {
  return new Set(database.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name));
}

function setCheckInTime(database, id, time) {
  database.prepare('UPDATE reservations SET checkInTime = ? WHERE id = ?').run(time, id);
}

function setCheckOutTime(database, id, time) {
  database.prepare('UPDATE reservations SET checkOutTime = ? WHERE id = ?').run(time, id);
}

function setEmailLanguage(database, id, lang) {
  database.prepare('UPDATE reservations SET emailLanguage = ? WHERE id = ?').run(lang, id);
}

function propertyIdOf(database, id) {
  return (database.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(id) || {}).propertyId;
}

module.exports = { insertSample, columnNames, setCheckInTime, setCheckOutTime, setEmailLanguage, propertyIdOf };
