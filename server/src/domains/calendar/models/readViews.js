/**
 * The views the calendar domain publishes for the plugins to read (specs/tech/owner-read-views.md): a plain projection of one table each.
 * Created at the end of `bootstrap` by `db/readViews.js`.
 *
 * Every core reader of the calendar's tables sits below it and asks through a port the calendar answers (rule 6); only the plugins and the
 * plugin host read views. The iCal feeds expose what the intake plugins look at (the property, the address, the platform key and whether
 * the feed is live), the platforms their name and commission settings (the accounting export, the reconciliation, the tariff recipes),
 * the closures their span. The notes, the dates-taken notices, the cancellation and drift alerts, the import events, the export ranges and
 * tombstones, the superseded events, the iCal tokens and the booking-pace ledger have none: nobody outside the calendar domain reads them.
 */
const views = [
  {
    name: 'read_ical_sources',
    sql: `SELECT
      id, propertyId, url, platformKey, isActive, disabled, listingId
      FROM ical_sources`,
  },
  {
    name: 'read_platforms',
    sql: `SELECT
      name, commissionPercent, commissionAccountNumber, hasVatOnCommission, commissionVatRegime
      FROM platforms`,
  },
  {
    name: 'read_establishment_closures',
    sql: `SELECT
      id, propertyId, label, startDate, endDate
      FROM establishment_closures`,
  },
];

module.exports = { views };
