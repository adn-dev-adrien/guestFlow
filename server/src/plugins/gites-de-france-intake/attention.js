/** The Gîtes de France mails to check, as a subject of the home (specs/planning/shell-and-home-day-first.md rules 6, 9; mail cap: rule 32). */
const sdk = require('../sdk');

module.exports = { summarize: sdk.mailIntake.summarizeMails('Gîtes de France') };
