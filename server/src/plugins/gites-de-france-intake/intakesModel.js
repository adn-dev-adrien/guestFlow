/**
 * The plugin's table: one row per booking mail read (specs/platforms/gites-de-france-mail-intake.md §5), built by
 * the SDK base. `parsed` holds the fields of rule 4 as JSON, never the raw mail. A fiche waiting for the operator
 * to choose the rent (`needs_rent`) counts as handled for a second mail of the dossier and shows on the dashboard
 * (rule 14, amended 2026-10-18: the banner alone was easy to miss).
 */

const sdk = require('../sdk');

const table = sdk.mailIntake.intakesTable({ table: 'gdf_intakes', refColumn: 'dossierNumber', waitingStatuses: ['needs_rent'] });

module.exports = { table, buildModel: table.buildModel, TABLE_SQL: table.sql, addSenderVerifiedColumn: table.addSenderVerifiedColumn, addParserVersionColumn: table.addParserVersionColumn };
