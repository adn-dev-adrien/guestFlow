// The manual display order of the properties (`properties.sortOrder`); the ordering clause itself comes from utils/propertyOrder.js.

function listIds(db) {
  return db.prepare('SELECT id FROM properties').all().map((r) => r.id);
}

function writeRanks(db, ids) {
  const write = db.prepare('UPDATE properties SET sortOrder = ? WHERE id = ?');
  db.transaction(() => ids.forEach((id, rank) => write.run(rank, id)))();
}

function listOrdered(db, orderSql) {
  return db.prepare(`SELECT * FROM properties ${orderSql}`).all();
}

function seedFromAlphabeticalOrder(db) {
  db.exec(`
    UPDATE properties SET sortOrder = (
      SELECT COUNT(*) FROM properties q
       WHERE q.name COLLATE NOCASE < properties.name COLLATE NOCASE
          OR (q.name COLLATE NOCASE = properties.name COLLATE NOCASE AND q.id < properties.id)
    )
  `);
}

module.exports = { listIds, writeRanks, listOrdered, seedFromAlphabeticalOrder };
