/**
 * The views the emails domain publishes for the other domains and the plugins to read (specs/tech/owner-read-views.md): a plain
 * projection of one table each. Created at the end of `bootstrap` by `db/readViews.js`.
 *
 * The log exposes the columns its readers name: the stay and the template of a mail, its status and send day, the occurrence a
 * notice answers, and the key a plugin's own mail carries. The templates expose their id and stable key (the readers look a template
 * up by key); the manual queue its three key columns. The translation tables, the push subscriptions and the push preferences have
 * none: nobody outside the emails domain reads them (the settings drop the push devices of an account through their
 * `foreignTables` port).
 */
const views = [
  {
    name: 'read_email_log',
    sql: `SELECT
      id, templateId, reservationId, sentAt, status, occurrenceKey, mailKey
      FROM email_log`,
  },
  {
    name: 'read_email_templates',
    sql: `SELECT
      id, stableKey
      FROM email_templates`,
  },
  {
    name: 'read_email_manual_queue',
    sql: `SELECT
      templateId, reservationId, occurrenceKey
      FROM email_manual_queue`,
  },
];

module.exports = { views };
