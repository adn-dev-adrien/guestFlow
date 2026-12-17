/**
 * For a database built by hand from minimal tables: every published `read_<table>` view over its whole table, whatever
 * columns the test gave it (specs/tech/owner-read-views.md). A database built from `schema.sql` calls `refreshReadViews` instead.
 */
const { publishedViews } = require('../db/readViews');

function shimReadViews(db) {
  for (const { name, sql } of publishedViews()) {
    const table = sql.replace(/\s+/g, ' ').match(/ FROM (\w+)$/)[1];
    db.exec(`CREATE VIEW IF NOT EXISTS ${name} AS SELECT * FROM ${table}`);
  }
}

module.exports = { shimReadViews };
