/**
 * The tables that still name a client (specs/clients/client-purchases-and-merge.md rule 14): a merge moves the rows of every table it knows, then asks this which table still holds the
 * merged client. A table nobody declared (a plugin that added a `clientId` column) aborts the merge instead of losing or orphaning its rows. `client_history` is moved by the merge itself.
 *
 *   tablesStillNaming(db, clientId) → ['table.column', …]
 */
const NAMING_COLUMNS = ['clientId', 'createdClientId'];

function tablesStillNaming(db, clientId) {
  const found = [];
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'client_history'").all().forEach(({ name }) => {
    db.prepare(`PRAGMA table_info("${name}")`).all().map((column) => column.name).filter((column) => NAMING_COLUMNS.includes(column)).forEach((column) => {
      if (db.prepare(`SELECT 1 FROM "${name}" WHERE "${column}" = ? LIMIT 1`).get(Number(clientId))) found.push(`${name}.${column}`);
    });
  });
  return found;
}

module.exports = { tablesStillNaming };
