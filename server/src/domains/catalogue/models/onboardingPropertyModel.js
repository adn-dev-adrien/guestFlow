/**
 * The properties and pricing rule the start assistant reads and writes (specs/plugins/plugins-phase-p-productisation.md §3.D
 * rules 28-30). Every function takes the database handle first, as the assistant's controller is built over an injected one.
 */
const { PROPERTY_ORDER_SQL } = require('../../../shared/propertyOrderSql');
const { FLAG_FACTS } = require('../utils/propertyFacts');

const FLAG_FIELDS = new Set(FLAG_FACTS.map(([field]) => field));

function listOrdered(database) {
  return database.prepare(`SELECT * FROM properties ${PROPERTY_ORDER_SQL}`).all();
}

function listIds(database) {
  return database.prepare('SELECT id FROM properties').all().map((p) => p.id);
}

function count(database) {
  return database.prepare('SELECT COUNT(*) AS n FROM properties').get().n;
}

function findById(database, id) {
  return database.prepare('SELECT * FROM properties WHERE id = ?').get(Number(id)) || null;
}

/** The first pricing rule of the property: the one the assistant created with it. */
function findFirstRule(database, propertyId) {
  return database.prepare('SELECT id, pricePerNight FROM pricing_rules WHERE propertyId = ? ORDER BY id LIMIT 1').get(propertyId) || null;
}

function setNameArticleConfirmed(database, id, nameArticle) {
  database.prepare('UPDATE properties SET nameArticle = ?, nameArticleConfirmed = 1 WHERE id = ?').run(nameArticle, id);
}

function setCaution(database, id, amount) {
  database.prepare('UPDATE properties SET defaultCautionAmount = ? WHERE id = ?').run(amount, id);
}

function setFlagFact(database, id, field, value) {
  if (!FLAG_FIELDS.has(field)) throw new Error(`ONBOARDING_UNKNOWN_FLAG_FACT: ${field}`);
  database.prepare(`UPDATE properties SET ${field} = ? WHERE id = ?`).run(value, id);
}

function findPendingFacts(database, id) {
  return database.prepare('SELECT pendingFacts FROM properties WHERE id = ?').get(id);
}

function setPendingFacts(database, id, pendingFacts) {
  database.prepare('UPDATE properties SET pendingFacts = ? WHERE id = ?').run(pendingFacts, id);
}

function updateAssistantProperty(database, id, v) {
  database.prepare(`UPDATE properties SET name = ?, doubleBeds = ?, singleBeds = ?, maxGuests = ?, defaultCheckIn = ?, defaultCheckOut = ?,
        updatedAt = datetime('now') WHERE id = ?`).run(v.name, v.doubleBeds, v.singleBeds, v.maxGuests, v.defaultCheckIn, v.defaultCheckOut, id);
}

function setRulePrice(database, ruleId, price) {
  database.prepare('UPDATE pricing_rules SET pricePerNight = ? WHERE id = ?').run(price, ruleId);
}

function setArticleState(database, id, confirmed, pendingFacts) {
  database.prepare('UPDATE properties SET nameArticleConfirmed = ?, pendingFacts = ? WHERE id = ?').run(confirmed, pendingFacts, id);
}

function findNameArticleConfirmed(database, id) {
  return database.prepare('SELECT nameArticleConfirmed FROM properties WHERE id = ?').get(id);
}

function setArticle(database, id, article, confirmed) {
  database.prepare('UPDATE properties SET nameArticle = ?, nameArticleConfirmed = ? WHERE id = ?').run(article, confirmed, id);
}

module.exports = {
  listOrdered, listIds, count, findById, findFirstRule, setNameArticleConfirmed, setCaution, setFlagFact,
  findPendingFacts, setPendingFacts, updateAssistantProperty, setRulePrice, setArticleState, findNameArticleConfirmed, setArticle,
};
