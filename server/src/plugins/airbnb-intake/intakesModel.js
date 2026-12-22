/**
 * The plugin's table: one row per booking mail read (specs/platforms/airbnb-mail-intake.md §5), built by the SDK base.
 * `parsed` holds the fields of rule 5 as JSON, never the raw mail. Two columns log the host page the userscript
 * read for the row's code (specs/platforms/airbnb-contact-userscript.md §5).
 */

const sdk = require('../sdk');

const table = sdk.mailIntake.intakesTable({ table: 'airbnb_intakes', refColumn: 'confirmationCode' });

// Idempotent: a column already there (a second run, a fresh table) is not an error.
function addContactColumns(db) {
  for (const column of ['contactReadAt', 'contactOutcome']) {
    try {
      db.exec(`ALTER TABLE airbnb_intakes ADD COLUMN ${column} TEXT`);
    } catch (err) {
      if (!/duplicate column name/i.test(err.message)) throw err;
    }
  }
}

const contactMigrations = [{ name: 'airbnb_intakes_contact_v1', up: addContactColumns }];

// Rule 18 — the row the fiche shows for that code: verified first, latest first. A code no mail was read for has none.
function buildContactModel(db) {
  return {
    recordContact(code, outcome, at = new Date().toISOString()) {
      db.prepare(`UPDATE airbnb_intakes SET contactReadAt = ?, contactOutcome = ?
        WHERE id = (SELECT id FROM airbnb_intakes WHERE confirmationCode = ? ORDER BY senderVerified DESC, id DESC LIMIT 1)`).run(at, outcome, String(code));
    },
  };
}

module.exports = {
  table,
  buildModel: table.buildModel,
  buildContactModel,
  contactMigrations,
  addContactColumns,
  TABLE_SQL: table.sql,
  addSenderVerifiedColumn: table.addSenderVerifiedColumn,
  addParserVersionColumn: table.addParserVersionColumn,
};
