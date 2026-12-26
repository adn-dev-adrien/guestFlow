// Reads that the e-mail controllers (readiness, texts, mentions, preferences, reservation picker) and the dashboard run
// on the templates and on rows of neighbouring tables.

function paymentRequestTemplates(database) {
  return database.prepare(
    "SELECT id, stableKey, enabled, subject, body, subjectEn, bodyEn FROM email_templates WHERE stableKey IN ('deposit_request', 'balance_request', 'deposit_reminder', 'balance_reminder')",
  ).all();
}

function enabledTemplates(database) {
  return database.prepare('SELECT * FROM email_templates WHERE enabled = 1').all();
}

function allTemplates(database) {
  return database.prepare('SELECT * FROM email_templates').all();
}

function keyedTemplateNames(database) {
  return database.prepare('SELECT id, stableKey, name FROM email_templates WHERE stableKey IS NOT NULL').all();
}

function optionExists(database, id) {
  return Boolean(database.prepare('SELECT 1 FROM read_options WHERE id = ?').get(Number(id)));
}

function propertyById(database, id) {
  return database.prepare('SELECT * FROM read_properties WHERE id = ?').get(id);
}

function propertiesOrdered(database, orderSql) {
  return database.prepare(`SELECT * FROM read_properties ${orderSql}`).all();
}

function propertyNamesOrdered(database, orderSql) {
  return database.prepare(`SELECT id, name FROM read_properties ${orderSql}`).all();
}

function upcomingStayRows(database, today) {
  return database.prepare(`
      SELECT propertyId, MIN(startDate) AS first
        FROM read_reservations
       WHERE cancelledAt IS NULL AND COALESCE(kind, 'reservation') = 'reservation' AND endDate >= ?
       GROUP BY propertyId
    `).all(today);
}

function hasEmailLanguageColumn(database, table) {
  return database.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === 'emailLanguage');
}

function hasEnglishStayBetween(database, clientLang, from, to) {
  return Boolean(database.prepare(`
      SELECT 1 FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId
       WHERE r.cancelledAt IS NULL AND COALESCE(r.kind, 'reservation') = 'reservation'
         AND r.startDate >= ? AND r.startDate <= ? AND COALESCE(${clientLang} r.emailLanguage, 'fr') = 'en'
       LIMIT 1
    `).get(from, to));
}

function arrivalFacts(database) {
  return database.prepare('SELECT propertyId, address, accessFr, accessCodeEncrypted FROM read_property_arrival_facts').all();
}

function latestLodgingTermsVersion(database) {
  return (database.prepare("SELECT MAX(version) AS v FROM read_terms_versions WHERE activity = 'lodging'").get() || {}).v;
}

function reservationPickerRows(database, whereSearch, params) {
  return database.prepare(`
      SELECT
        r.id AS id,
        TRIM(COALESCE(c.firstName,'') || ' ' || COALESCE(c.lastName,'')) AS clientFullName,
        COALESCE(p.name,'') AS propertyName,
        r.startDate AS startDate,
        r.endDate   AS endDate
      FROM read_reservations r
      LEFT JOIN read_clients    c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE COALESCE(r.kind, 'reservation') = 'reservation'
      ${whereSearch}
      ORDER BY r.startDate DESC
    `).all(...params);
}

function companyName(database) {
  return (database.prepare('SELECT companyName FROM read_app_settings LIMIT 1').get() || {}).companyName;
}

function clientEmailLanguage(database, clientId) {
  return database.prepare('SELECT emailLanguage FROM read_clients WHERE id = ?').get(Number(clientId));
}

function storedKeptColumn(database, reservationId) {
  return database.prepare('SELECT cancellationKeptCents AS kept FROM read_reservations WHERE id = ?').get(Number(reservationId));
}

function hasKeptFromGuestEntry(database, reservationId) {
  return Boolean(database.prepare(`SELECT 1 FROM read_reservation_history WHERE reservationId = ? AND eventType = 'cancel'
      AND changedFields LIKE '%"keptFromGuest"%' LIMIT 1`).get(Number(reservationId)));
}

function lastCancelEntry(database, reservationId) {
  return database.prepare(`
    SELECT changedFields FROM read_reservation_history
     WHERE reservationId = ? AND eventType = 'cancel'
     ORDER BY id DESC LIMIT 1
  `).get(Number(reservationId));
}

function stayLanguages(database, reservationId) {
  return database.prepare('SELECT r.startDate, r.endDate, r.emailLanguage AS reservationLanguage, c.emailLanguage AS clientLanguage FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId WHERE r.id = ?').get(Number(reservationId));
}

function reservationState(database, reservationId) {
  return database.prepare('SELECT COALESCE(kind, \'reservation\') AS kind, cancelledAt FROM read_reservations WHERE id = ?').get(Number(reservationId));
}

function optionLinenRow(db, id) {
  return db.prepare('SELECT id, title, countsAsBathroomLinen, towelLargePerPerson, towelMediumPerPerson, towelSmallPerPerson FROM read_options WHERE id = ?').get(id);
}

function allOptions(database) {
  return database.prepare('SELECT * FROM read_options').all();
}

function allResources(database) {
  return database.prepare('SELECT * FROM read_resources').all();
}

function optionTexts(database) {
  return database.prepare('SELECT id, title, description, category FROM read_options').all();
}

function resourceNames(database) {
  return database.prepare('SELECT id, name FROM read_resources').all();
}

module.exports = {
  storedKeptColumn, hasKeptFromGuestEntry, lastCancelEntry, stayLanguages, reservationState, optionLinenRow, allOptions, allResources, optionTexts,
  resourceNames,
  paymentRequestTemplates, enabledTemplates, allTemplates, keyedTemplateNames, optionExists, propertyById, propertiesOrdered,
  propertyNamesOrdered, upcomingStayRows, hasEmailLanguageColumn, hasEnglishStayBetween, arrivalFacts, latestLodgingTermsVersion,
  reservationPickerRows, companyName, clientEmailLanguage,
};
