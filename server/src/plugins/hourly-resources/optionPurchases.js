/**
 * The option lines of the sessions booked outside a stay (specs/options/option-purchase-reminder.md rules 5, 6), declared through `ctx.optionPurchases`.
 *
 * Whatever sold them (the site, a gift voucher, the booking dialog, the mini SAS), the add-ons of a visit are lines of its sale. A session marked
 * no-show, a cancelled sale or line, and a line marked « non pris » are left out; an offered or prepaid line counts.
 */

function createOptionPurchases(db) {
  return ({ from, to }) => db.prepare(`
    SELECT rb.id AS bookingId, rb.date AS date, l.articleRef AS articleRef, l.quantity AS quantity, res.name AS resourceName,
      TRIM(COALESCE(cli.firstName, '') || ' ' || COALESCE(cli.lastName, '')) AS clientName
    FROM resource_bookings rb
    JOIN standalone_sales s ON s.id = CAST(substr(rb.saleRef, 12) AS INTEGER) AND rb.saleRef LIKE 'standalone:%'
    JOIN standalone_sale_lines l ON l.saleId = s.id
    JOIN read_resources res ON res.id = rb.resourceId
    LEFT JOIN read_clients cli ON cli.id = rb.clientId
    WHERE rb.reservationId IS NULL AND rb.date >= ? AND rb.date <= ? AND rb.noShowAt IS NULL
      AND s.status <> 'cancelled' AND s.cancelledAt IS NULL AND l.cancelledAt IS NULL AND l.articleRef LIKE 'option:%'
      AND NOT EXISTS (SELECT 1 FROM resource_visit_line_marks m
        WHERE m.bookingId = rb.id AND m.mark = 'notTaken' AND m.lineRef = 'line:standalone_sale_lines:' || l.id)
  `).all(from, to).map((row) => ({
    key: row.bookingId,
    optionId: Number(row.articleRef.slice('option:'.length)),
    quantity: Number(row.quantity),
    date: row.date,
    client: row.clientName || `Séance #${row.bookingId}`,
    place: row.resourceName,
    url: `/passages/${row.bookingId}`,
  }));
}

module.exports = { createOptionPurchases };
