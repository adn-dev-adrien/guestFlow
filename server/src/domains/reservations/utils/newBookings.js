/**
 * The bookings made outside any stay (specs/planning/dashboard-ical-new-reservations.md rules 11, 15). A plugin lists them
 * with `ctx.newBookings`; the dashboard's « Nouvelles réservations » card reads them here, from every live plugin, and
 * never requires the booking plugin.
 *
 * Row shape (`NewBookingRow`): { kind: 'session', key: '<pluginId>:<id>', to (in-app path), clientName, propertyName (the resource),
 *   date ('YYYY-MM-DD'), startTime ('HH:MM'), endTime ('HH:MM'), people (number | null), platformLabel, createdAt,
 *   amountLabel? (what it brings in, ready to print), status? ({ tone: 'success'|'info'|'neutral'|'warning', label }) } (rule 20).
 */

const { registry } = require('../../settings/ports/pluginHost');

// A switched-off plugin contributes nothing; a throwing one is logged and skipped, so the stays still show.
function list({ since }, logger = console) {
  const out = [];
  registry.all().forEach((r) => {
    if (!r.newBookings || !registry.isLive(r.id)) return;
    try {
      (r.newBookings({ since }) || []).forEach((row) => { if (row && row.key) out.push(row); });
    } catch (err) {
      logger.error(`[newBookings] ${r.id} threw:`, err && err.message);
    }
  });
  return out;
}

module.exports = { list };
