/**
 * The views the finance domain publishes for the other domains and the plugins to read (specs/tech/owner-read-views.md): a plain
 * projection of one table each. Created at the end of `bootstrap` by `db/readViews.js`.
 *
 * Only `receipt_line_splits` has one: the accounting export reads the lines each payment day was frozen with. The refund register, the
 * refund obligations, the platform penalties and the VAT periods are read above or beside no one but the finance: the lower domains that
 * read them (clients, pricing, payments, reservations) ask the finance models through their `finance` ports.
 */
const views = [
  {
    name: 'read_receipt_line_splits',
    sql: `SELECT
      reservationId, paidDate, linesJson
      FROM receipt_line_splits`,
  },
];

module.exports = { views };
