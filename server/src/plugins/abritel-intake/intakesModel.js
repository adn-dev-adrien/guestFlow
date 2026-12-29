/**
 * The plugin's table: one row per booking mail read (specs/platforms/abritel-mail-intake.md §5), built by the SDK base.
 * `parsed` holds the fields of the mail as JSON, never the raw mail.
 */

const sdk = require('../sdk');

const table = sdk.mailIntake.intakesTable({ table: 'abritel_intakes', refColumn: 'bookingNumber' });

module.exports = { table, buildModel: table.buildModel, TABLE_SQL: table.sql };
