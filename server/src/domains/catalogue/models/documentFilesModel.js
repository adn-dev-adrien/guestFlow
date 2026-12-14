// The stored file path of property documents (utils/propertyDocumentFiles.js moves legacy uploads to the private tree).

function listLegacyPublic(db) {
  return db.prepare("SELECT id, filePath FROM documents WHERE filePath LIKE '/uploads/%'").all();
}

function setFilePath(db, filePath, id) {
  db.prepare('UPDATE documents SET filePath = ? WHERE id = ?').run(filePath, id);
}

module.exports = { listLegacyPublic, setFilePath };
