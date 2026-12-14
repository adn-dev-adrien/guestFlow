// The e-mail templates and mentions the draft preview reads and writes inside its rolled-back transaction
// (emails/utils/emailDraftPreview.js).

function templateByStableKey(database, stableKey) {
  return database.prepare('SELECT * FROM email_templates WHERE stableKey = ?').get(String(stableKey));
}

function templateById(database, id) {
  return database.prepare('SELECT * FROM email_templates WHERE id = ?').get(id);
}

function setTemplateField(database, field, value, id) {
  database.prepare(`UPDATE email_templates SET ${field} = ? WHERE id = ?`).run(String(value), id);
}

function setMention(database, prefix, fr, en, id) {
  database.prepare(`UPDATE email_mentions SET ${prefix}Fr = ?, ${prefix}En = ? WHERE id = ?`).run(fr, en, Number(id));
}

function setArrivalAccess(database, propertyId, fr, en) {
  database.prepare('UPDATE property_arrival_facts SET accessFr = ?, accessEn = ? WHERE propertyId = ?').run(fr, en, Number(propertyId));
}

function candidateRows(database, where, order, params) {
  return database.prepare(`
        SELECT r.id, r.startDate, c.firstName, c.lastName, p.name AS propertyName
          FROM reservations r
          LEFT JOIN clients c ON c.id = r.clientId
          LEFT JOIN properties p ON p.id = r.propertyId
         WHERE ${where}
         ORDER BY ${order}
         LIMIT 20
      `).all(params);
}

function hasEmailLanguageColumn(database, table) {
  return database.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === 'emailLanguage');
}

module.exports = { templateByStableKey, templateById, setTemplateField, setMention, setArrivalAccess, candidateRows, hasEmailLanguageColumn };
