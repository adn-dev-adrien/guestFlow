// What the e-mail draft preview reads and writes on properties, pricing rules and resources, always inside its rolled-back
// transaction (emails/utils/emailDraftPreview.js).

function firstPropertyId(database) {
  return (database.prepare('SELECT id FROM properties ORDER BY id LIMIT 1').get() || {}).id;
}

function insertDefaultProperty(database) {
  return database.prepare("INSERT INTO properties (name) VALUES ('Le logement')").run().lastInsertRowid;
}

function cheapestNightlyPrice(database, propertyId) {
  return (database.prepare('SELECT MIN(pricePerNight) AS p FROM pricing_rules WHERE propertyId = ? AND pricePerNight > 0').get(propertyId) || {}).p || 0;
}

function defaultTimes(database, propertyId) {
  return database.prepare('SELECT defaultCheckIn, defaultCheckOut FROM properties WHERE id = ?').get(propertyId) || {};
}

function setNameArticle(database, propertyId, nameArticle) {
  database.prepare('UPDATE properties SET nameArticle = ? WHERE id = ?').run(nameArticle, Number(propertyId));
}

function setDefaultCaution(database, propertyId, amount) {
  database.prepare('UPDATE properties SET defaultCautionAmount = ? WHERE id = ?').run(amount, Number(propertyId));
}

function setFactFlag(database, field, propertyId, flag) {
  database.prepare(`UPDATE properties SET ${field} = ? WHERE id = ?`).run(flag, Number(propertyId));
}

function pendingFactsOf(database, propertyId) {
  return database.prepare('SELECT pendingFacts FROM properties WHERE id = ?').get(Number(propertyId));
}

function setPendingFacts(database, propertyId, pendingFacts) {
  database.prepare('UPDATE properties SET pendingFacts = ? WHERE id = ?').run(pendingFacts, Number(propertyId));
}

function setEmailHook(database, propertyId, fr, en) {
  database.prepare('UPDATE properties SET emailHook = ?, emailHookEn = ? WHERE id = ?').run(fr, en, Number(propertyId));
}

function setResourceBookedText(database, resourceId, fr, en) {
  database.prepare('UPDATE resources SET emailBookedText = ?, emailBookedTextEn = ? WHERE id = ?').run(fr, en, Number(resourceId));
}

module.exports = {
  firstPropertyId, insertDefaultProperty, cheapestNightlyPrice, defaultTimes, setNameArticle, setDefaultCaution, setFactFlag,
  pendingFactsOf, setPendingFacts, setEmailHook, setResourceBookedText,
};
