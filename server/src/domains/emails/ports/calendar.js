/**
 * Calendar — what the emails read of the iCal sources, owned by the calendar (above the emails): the reservation row of a notification, with
 * the name of the feed it came from. `db/bootstrap.js` (a composition root) wires it (specs/tech/owner-read-views.md, rule 6).
 *
 *   reservationRow(db, reservationId)   `calendar/models/emailCalendarReadsModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('EMAILS_CALENDAR_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  reservationRow: (...args) => wired().reservationRow(...args),
};
