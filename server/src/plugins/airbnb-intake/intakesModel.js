/**
 * The plugin's table: one row per booking mail read (specs/platforms/airbnb-mail-intake.md §5), built by the SDK base.
 * `parsed` holds the fields of rule 5 as JSON, never the raw mail.
 */

const sdk = require('../sdk');

const table = sdk.mailIntake.intakesTable({ table: 'airbnb_intakes', refColumn: 'confirmationCode' });

module.exports = { table, buildModel: table.buildModel, TABLE_SQL: table.sql, addSenderVerifiedColumn: table.addSenderVerifiedColumn, addParserVersionColumn: table.addParserVersionColumn };
