/**
 * The views the settings domain publishes for the other domains and the plugins to read (specs/tech/owner-read-views.md): a plain
 * projection of one table each, the columns the readers use. Created at the end of `bootstrap` by `db/readViews.js`.
 */

const views = [
  {
    name: 'read_app_settings',
    sql: `SELECT
      id, companyName, quoteValidityDays, vatRate, directDepositEnabled, bookedConfirmationOrder, revenueGoals,
      fiscalYearEndMonth, vatFranchiseThreshold, vatFranchiseThresholdSetAt
      FROM app_settings`,
  },
  { name: 'read_users', sql: 'SELECT id, email, firstName, lastName, isActive, isSupportAccount FROM users' },
  { name: 'read_user_roles', sql: 'SELECT userId, role FROM user_roles' },
  { name: 'read_terms_versions', sql: 'SELECT id, activity, version, contentHash, publishedAt FROM terms_versions' },
  { name: 'read_terms_acceptances', sql: 'SELECT id, reservationId, termsVersionId, acceptedAt, ip, userAgent, pluginVersion, activity, subjectType, subjectRef, channel FROM terms_acceptances' },
];

module.exports = { views };
