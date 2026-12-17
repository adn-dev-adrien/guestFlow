/**
 * The views the pricing domain publishes for the other domains and the plugins to read (specs/tech/owner-read-views.md): a plain
 * projection of one table each, the columns the readers use. Created at the end of `bootstrap` by `db/readViews.js`.
 * `tariff_change_events` has no view: nobody outside pricing reads it.
 */
const views = [
  {
    name: 'read_reservation_stay_lines',
    sql: `SELECT
      id, reservationId, kind
      FROM reservation_stay_lines`,
  },
  {
    name: 'read_tourist_tax_fall_entries',
    sql: `SELECT
      id, reservationId, entryDate, amountCents
      FROM tourist_tax_fall_entries`,
  },
];

module.exports = { views };
