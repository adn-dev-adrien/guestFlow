/**
 * The views the clients domain publishes for the other domains and the plugins to read (specs/tech/owner-read-views.md): a plain
 * projection of one table each. Created at the end of `bootstrap` by `db/readViews.js`.
 */

/** `read_clients` exposes every column: the quote fiche returns the whole client row to the screen, and the e-mail graphs pass it whole to the templates. */
const views = [
  {
    name: 'read_clients',
    sql: `SELECT
      id, lastName, firstName, streetNumber, street, postalCode, city, address, phone, email, notes, createdAt, updatedAt,
      emailLanguage, postStayEmailsDisabled, marketingUnsubscribedAt, emailPreferencesToken, isPassage, qontoClientId
      FROM clients`,
  },
];

module.exports = { views };
