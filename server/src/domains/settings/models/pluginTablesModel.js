// A plugin's own tables, dropped when the plugin is purged (controllers/pluginsController.js).

function dropTables(db, tables) {
  tables.forEach((table) => db.exec(`DROP TABLE IF EXISTS "${table.replace(/"/g, '')}"`));
}

module.exports = { dropTables };
