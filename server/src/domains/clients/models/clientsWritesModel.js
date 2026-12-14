/**
 * Client writes that plugins ask of the core (specs/tech/architecture-boundaries.md rules 5 and 7), bound to the caller's handle.
 */

function create(database) {
  return {
    /** The fictitious guest of the guest-app demo stay (rolled back by its caller). → the client id. */
    insertDemoClient({ firstName, lastName, email }) {
      return Number(database.prepare('INSERT INTO clients (firstName, lastName, email) VALUES (?, ?, ?)').run(firstName, lastName, email).lastInsertRowid);
    },
  };
}

module.exports = { create };
