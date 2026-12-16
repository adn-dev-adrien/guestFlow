/**
 * What the settings read of the calendar tables (specs/tech/owner-read-views.md, rule 6): the platforms and the closures are above the
 * settings, so the summary counts them through the `foreignTables` port, wired by `db/bootstrap.js`. Same statement text as before the move;
 * a missing table throws, the caller keeps the row's name alone.
 */
const count = (db, sql, ...args) => db.prepare(sql).get(...args).n;

function countPlatforms(db) {
  return count(db, 'SELECT COUNT(*) AS n FROM platforms');
}

function countClosuresFrom(db, today) {
  return count(db, 'SELECT COUNT(*) AS n FROM establishment_closures WHERE endDate >= ?', today);
}

module.exports = { countPlatforms, countClosuresFrom };
