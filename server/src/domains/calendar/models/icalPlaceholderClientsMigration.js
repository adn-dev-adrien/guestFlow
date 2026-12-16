/**
 * The iCal placeholder clients an import leaves behind (specs/platforms/ical-import-hardening.md rule 1): the orphans are removed at every sync.
 * The split of the shared ones runs at boot (`server/src/migrations/steps/icalPlaceholderClientSplit.js`).
 */

const icalClientsModel = require('../../clients/models/icalClientsModel');

const CONTACT_COLUMNS = ['email', 'phone', 'notes', 'address', 'street', 'streetNumber', 'postalCode', 'city'];

/**
 * Rule 14 — a placeholder the stay no longer uses (an intake moved the stay onto the guest's own client)
 * is deleted: named « Ical … », no coordinates, no reservation or quote, no resource booking (rule 34). Runs at every sync.
 *
 * @param {import('better-sqlite3').Database} db
 * @returns {number} deleted clients
 */
function removeOrphanIcalPlaceholders(db) {
  const clientCols = new Set(db.prepare('PRAGMA table_info(clients)').all().map((c) => c.name));
  if (!clientCols.has('firstName')) return 0;
  const empty = CONTACT_COLUMNS.filter((c) => clientCols.has(c)).map((c) => `trim(ifnull(${c}, '')) = ''`);
  return icalClientsModel.deleteOrphanPlaceholders(db, empty);
}

/**
 * The clients an iCal import created (notes `iCal {…}`) once no reservation or quote names them, at every sync. A client
 * a resource booking names is kept (specs/resources/resource-booking-pricing-and-invoicing.md rule 34, R36-RES-L1).
 *
 * @param {import('better-sqlite3').Database} db
 * @returns {number} deleted clients
 */
function removeOrphanIcalImportClients(db) {
  return icalClientsModel.deleteOrphanImportClients(db);
}

module.exports = { CONTACT_COLUMNS, removeOrphanIcalPlaceholders, removeOrphanIcalImportClients };
