// The sample guest of the e-mail draft preview (emails/utils/emailDraftPreview.js); it lives only in a rolled-back transaction.

function insertSample(database) {
  return database.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Camille', 'Exemple', 'camille@example.com')")
    .run().lastInsertRowid;
}

function setEmailLanguage(database, id, lang) {
  database.prepare('UPDATE clients SET emailLanguage = ? WHERE id = ?').run(lang, id);
}

module.exports = { insertSample, setEmailLanguage };
