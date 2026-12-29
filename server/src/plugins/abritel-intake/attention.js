/** The Abritel mails to check, as a subject of the home (specs/platforms/abritel-mail-intake.md rule 1). */
const sdk = require('../sdk');

module.exports = { summarize: sdk.mailIntake.summarizeMails('Abritel') };
