// The external-sale columns of options and resources (`table` is one of the two, chosen by utils/externalArticleFields.js).

function setSellableExternally(database, table, id, value) {
  database.prepare(`UPDATE ${table} SET sellableExternally = ? WHERE id = ?`).run(value, Number(id));
}

function setVatClass(database, table, id, vatClass) {
  database.prepare(`UPDATE ${table} SET vatClass = ? WHERE id = ?`).run(vatClass, Number(id));
}

function storedVatClass(database, table, id) {
  return database.prepare(`SELECT vatClass FROM ${table} WHERE id = ?`).get(Number(id));
}

module.exports = { setSellableExternally, setVatClass, storedVatClass };
